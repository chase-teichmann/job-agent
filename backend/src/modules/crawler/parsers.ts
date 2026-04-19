import * as cheerio from 'cheerio';
import { fetchJson, fetchWithRetry, assertSafeUrl } from './fetcher';

export interface ParsedJob {
  title: string;
  url: string;
  location: string;
  description: string;
}

// ─── ATS response shapes ──────────────────────────────────────────────────────
// Lightweight interfaces documenting the fields we actually read.
// Third-party APIs return more fields but we only care about these.

interface GreenhouseJob {
  title?: string;
  absolute_url?: string;
  id?: number;
  location?: { name?: string };
  content?: string;
}

interface LeverJob {
  text?: string;
  hostedUrl?: string;
  categories?: { location?: string };
  descriptionPlain?: string;
  additionalPlain?: string;
}

// ─── Greenhouse ──────────────────────────────────────────────────────────────
export async function parseGreenhouse(companySlug: string): Promise<ParsedJob[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${companySlug}/jobs?content=true`;
  const data = await fetchJson<{ jobs: GreenhouseJob[] }>(url);

  return (data.jobs ?? []).map((job) => ({
    title: job.title ?? '',
    url: job.absolute_url ?? `https://boards.greenhouse.io/${companySlug}/jobs/${job.id}`,
    location: normalizeLocation(job.location?.name),
    description: stripHtml(job.content ?? ''),
  }));
}

// ─── Lever ───────────────────────────────────────────────────────────────────
export async function parseLever(companySlug: string): Promise<ParsedJob[]> {
  const url = `https://api.lever.co/v0/postings/${companySlug}?mode=json`;
  const data = await fetchJson<LeverJob[]>(url);

  return (data ?? []).map((job) => ({
    title: job.text ?? '',
    url: job.hostedUrl ?? '',
    location: normalizeLocation(job.categories?.location),
    description: stripHtml(
      [job.descriptionPlain, job.additionalPlain].filter(Boolean).join('\n\n'),
    ),
  }));
}

// ─── Ashby ───────────────────────────────────────────────────────────────────
export { parseAshby } from './parsers.ashby';

// ─── Generic HTML: listing page → job links ──────────────────────────────────
export async function parseGenericHtml(html: string, baseUrl: string): Promise<ParsedJob[]> {
  const $ = cheerio.load(html);
  const jobs: ParsedJob[] = [];

  $('a').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const text = $(el).text().trim();

    if (!text || text.length < 5 || text.length > 150) return;
    if (!/job|engineer|developer|role|position|opening/i.test(href + text)) return;

    let fullUrl: string;
    try {
      fullUrl = href.startsWith('http') ? href : new URL(href, baseUrl).toString();
    } catch {
      return; // skip malformed URLs
    }

    jobs.push({ title: text, url: fullUrl, location: 'See listing', description: '' });
  });

  const seen = new Set<string>();
  return jobs.filter((j) => {
    if (seen.has(j.url)) return false;
    seen.add(j.url);
    return true;
  });
}

/**
 * Fetches the individual job page and extracts description text.
 * Called by the crawler for HTML-strategy jobs that pass a title pre-screen.
 * Returns the best text block found, or empty string on failure.
 */
export async function fetchJobDescription(url: string): Promise<string> {
  try {
    assertSafeUrl(url); // block SSRF via malicious job hrefs
    // maxRedirects:0 — individual job pages should not redirect cross-host.
    // Disabling redirects here closes the bypass where a safe-looking URL
    // redirects to an internal address after passing assertSafeUrl.
    const html = await fetchWithRetry(url, 2, { maxRedirects: 0 });
    const $ = cheerio.load(html);

    // Remove nav, header, footer, scripts — keep content
    $('nav, header, footer, script, style, noscript, iframe').remove();

    // Try common job description container selectors first
    const SELECTORS = [
      '[class*="job-description"]',
      '[class*="jobDescription"]',
      '[class*="description"]',
      '[class*="job-detail"]',
      '[class*="posting-content"]',
      '[id*="job-description"]',
      '[id*="description"]',
      'article',
      'main',
    ];

    for (const sel of SELECTORS) {
      const el = $(sel).first();
      if (el.length) {
        const text = el.text().replace(/\s+/g, ' ').trim();
        if (text.length > 100) return text.slice(0, 4000);
      }
    }

    // Fallback: largest text block on the page
    let best = '';
    $('div, section').each((_, el) => {
      const text = $(el).clone().children('div,section').remove().end().text().replace(/\s+/g, ' ').trim();
      if (text.length > best.length) best = text;
    });

    return best.slice(0, 4000);
  } catch {
    return '';
  }
}

// ─── Util ────────────────────────────────────────────────────────────────────
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalises raw ATS location strings to consistent values.
 * Collapses the many ways companies express remote/hybrid into canonical forms.
 */
export function normalizeLocation(raw: string | null | undefined): string {
  if (!raw) return 'Unknown';
  const s = raw.toLowerCase().trim();

  if (/\b(remote|anywhere|distributed|work from home|wfh|fully remote|remote-first|remote only|location independent)\b/.test(s)) {
    return 'Remote';
  }
  if (/\bhybrid\b/.test(s)) return 'Hybrid';
  if (!s || s === 'see listing' || s === 'unknown') return 'Unknown';

  // Strip common suffixes that add noise without info: ", US", "(Remote OK)", etc.
  return raw
    .replace(/\s*\(remote( ok|ly| optional|ly optional)?\)/gi, '')
    .replace(/,?\s*(united states|usa|us)$/i, '')
    .trim() || 'Unknown';
}
