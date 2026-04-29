/**
 * Hacker News "Ask HN: Who is Hiring?" discovery source.
 *
 * Monthly threads on HN are a dense, curated list of actively hiring companies
 * — skewing heavily toward seed-to-Series-C startups with remote roles.
 *
 * Flow:
 *  1. Find the latest "Who is Hiring" thread via Algolia HN search API
 *  2. Fetch its full comment tree via the Algolia items endpoint (one request)
 *  3. Parse top-level comments: remote check → signal match → ATS URL extraction
 *  4. Return as CompanySuggestion[] filtered against already-monitored companies
 *
 * Results are cached for the calendar day so repeated UI calls don't re-fetch.
 */

import axios from 'axios';
import type { CompanySuggestion } from './company-discovery.service';
import type { ScorerConfigService } from '../scorer/scorer-config.service';
import type { CompaniesService } from './companies.service';

interface AlgoliaSearchHit {
  objectID: string;
  title: string;
  created_at: string;
}

interface AlgoliaItem {
  id: number;
  text: string | null;
  children?: AlgoliaItem[];
}

const ALGOLIA_SEARCH = 'https://hn.algolia.com/api/v1/search';
const ALGOLIA_ITEMS  = 'https://hn.algolia.com/api/v1/items';

// Module-level day cache — avoids hammering Algolia on every UI click
let _cachedDay: string | null = null;
let _cachedResults: CompanySuggestion[] = [];

export class HnDiscoveryService {
  constructor(
    private readonly companiesService: CompaniesService,
    private readonly scorerConfig: ScorerConfigService,
  ) {}

  async fetch(): Promise<{ suggestions: CompanySuggestion[]; threadTitle: string; threadId: number }> {
    const today = new Date().toISOString().slice(0, 10);

    const existing     = await this.companiesService.findAll();
    const existingKeys = new Set(existing.map(c => c.name.toLowerCase()));

    // Return cached parse for today, re-filtered against current DB
    if (_cachedDay === today && _cachedResults.length) {
      const fresh = _cachedResults.filter(s => !existingKeys.has(s.name.toLowerCase()));
      console.log(`[HN] Returning cached ${fresh.length} suggestions`);
      return { suggestions: fresh, threadTitle: '(cached)', threadId: 0 };
    }

    const config   = this.scorerConfig.load();
    const signals  = config.signals.filter(s => s.enabled).map(s => new RegExp(s.pattern, 'i'));
    const disquals = config.disqualifiers.filter(d => d.enabled).map(d => new RegExp(d.pattern, 'i'));

    // Step 1: find latest thread
    const { id: threadId, title: threadTitle } = await this.findLatestThread();
    console.log(`[HN] Fetching thread ${threadId}: "${threadTitle}"...`);

    // Step 2: fetch full comment tree (one HTTP call via Algolia items endpoint)
    const { data: tree } = await axios.get<AlgoliaItem>(`${ALGOLIA_ITEMS}/${threadId}`, {
      timeout: 20_000,
    });

    const comments = tree.children ?? [];
    console.log(`[HN] ${comments.length} top-level comments to parse`);

    // Step 3: parse comments
    const seen    = new Set<string>();
    const results: CompanySuggestion[] = [];

    for (const comment of comments) {
      if (!comment.text) continue;
      const suggestion = this.parseComment(comment.text, signals, disquals);
      if (!suggestion) continue;

      const key = suggestion.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(suggestion);
    }

    console.log(`[HN] Parsed ${results.length} remote companies matching profile`);

    // Cache for today
    _cachedDay     = today;
    _cachedResults = results;

    const fresh = results.filter(s => !existingKeys.has(s.name.toLowerCase()));
    return { suggestions: fresh, threadTitle, threadId };
  }

  private async findLatestThread(): Promise<{ id: number; title: string }> {
    const { data } = await axios.get<{ hits: AlgoliaSearchHit[] }>(ALGOLIA_SEARCH, {
      params: { query: 'Ask HN: Who is Hiring?', tags: 'story,ask_hn', hitsPerPage: 5 },
      timeout: 10_000,
    });

    const hits = data.hits
      .filter(h => /who is hiring/i.test(h.title))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    if (!hits.length) throw new Error('Could not find HN "Who is Hiring" thread');
    return { id: parseInt(hits[0].objectID), title: hits[0].title };
  }

  private parseComment(html: string, signals: RegExp[], disquals: RegExp[]): CompanySuggestion | null {
    const text = stripHtml(html);

    // Must mention remote
    if (!/\bremote\b/i.test(text)) return null;

    // Must not hit any disqualifier (hybrid, on-site, etc.)
    if (disquals.some(d => d.test(text))) return null;

    // Must match at least one positive signal
    if (!signals.some(s => s.test(text))) return null;

    // Detect ATS from raw HTML — links are more reliable than stripped text
    let careersUrl  = '';
    let crawlStrategy: CompanySuggestion['crawlStrategy'] = 'html';
    let apiEndpoint: string | null = null;

    const ghMatch = html.match(/boards\.greenhouse\.io\/([a-zA-Z0-9_-]+)/i);
    const lvMatch = html.match(/jobs\.lever\.co\/([a-zA-Z0-9_-]+)/i);
    const abMatch = html.match(/jobs\.ashbyhq\.com\/([a-zA-Z0-9_-]+)/i);

    if (ghMatch) {
      careersUrl   = `https://boards.greenhouse.io/${ghMatch[1]}`;
      crawlStrategy = 'greenhouse';
      apiEndpoint  = ghMatch[1];
    } else if (lvMatch) {
      careersUrl   = `https://jobs.lever.co/${lvMatch[1]}`;
      crawlStrategy = 'lever';
      apiEndpoint  = lvMatch[1];
    } else if (abMatch) {
      careersUrl   = `https://jobs.ashbyhq.com/${abMatch[1]}`;
      crawlStrategy = 'ashby';
      apiEndpoint  = abMatch[1];
    } else {
      // Fallback: look for any URL that looks like a careers/jobs page
      const urlMatch = text.match(/https?:\/\/[^\s]{8,}(?:career|job|work|hire)[^\s]*/i)
                    ?? text.match(/https?:\/\/(?:jobs|careers|work)\.[^\s]+/i);
      if (urlMatch) {
        careersUrl = urlMatch[0].replace(/[.,;)>"']+$/, '');
      } else {
        return null; // No trackable URL → skip
      }
    }

    // Company name from first non-empty line
    const firstLine = text.split('\n').find(l => l.trim().length > 0) ?? '';
    const name = extractCompanyName(firstLine);
    if (!name || name.length < 2 || name.length > 80) return null;

    return {
      name,
      careersUrl,
      crawlStrategy,
      apiEndpoint,
      industry: inferIndustry(text),
      reason: `Actively hiring remotely — found in HN "Who is Hiring"`,
      via: 'HN',
    };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function extractCompanyName(firstLine: string): string {
  // Remove common lead-in patterns
  let line = firstLine
    .replace(/^\[(?:HIRING|WE'?RE? HIRING|JOB)\]\s*/i, '')
    .replace(/^(?:hiring|we'?re? hiring)[:\s]+/i, '');

  // Split on pipe / dash separators, take first segment
  const name = line.split(/\s*\|\s*|\s+[-–—]\s+/)[0].trim();

  // Strip noise suffixes
  return name
    .replace(/\(YC\s+[SW]\d{2,4}\)/gi, '')
    .replace(/\(Series\s+[A-D]\+?\)/gi, '')
    .replace(/\(Remote\)/gi, '')
    .replace(/[.,;:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lightweight keyword-based industry label — good enough for a first pass. */
function inferIndustry(text: string): string | null {
  const t = text.toLowerCase();
  if (/\b(payment|fintech|banking|lending|finance|billing|invoice)\b/.test(t)) return 'Fintech';
  if (/\b(devtool|developer tool|platform engineering|observ|ci[\/ -]cd|devops|infra)\b/.test(t)) return 'Developer tooling';
  if (/\b(e-?commerce|ecommerce|shopify|merchant|retail|fulfilment|fulfillment)\b/.test(t)) return 'E-commerce';
  if (/\b(llm|ai.?native|generative ai|openai|gpt|large language)\b/.test(t)) return 'AI / ML';
  if (/\b(health|medical|clinical|patient|pharma|biotech|ehr)\b/.test(t)) return 'Health tech';
  if (/\b(security|cyber|auth|identity|compliance|soc 2)\b/.test(t)) return 'Cybersecurity';
  if (/\b(edtech|education|learning|e-?learning|upskill|tutoring)\b/.test(t)) return 'EdTech';
  if (/\b(marketplace|two-?sided|gig economy|on-?demand)\b/.test(t)) return 'Marketplace';
  if (/\b(saas|b2b|crm|erp|workflow|productivity|project management)\b/.test(t)) return 'SaaS / B2B';
  return null;
}

/** Convert HN HTML comment text to plain text while preserving line breaks. */
function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<p>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#x2F;/g, '/')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map(l => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
