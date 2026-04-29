import * as cheerio from 'cheerio';
import { fetchJson, fetchWithRetry, assertSafeUrl } from './fetcher';

export interface ParsedJob {
  title: string;
  url: string;
  location: string;
  description: string;
  salary?: string | null;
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

  return (data.jobs ?? []).map((job) => {
    const description = stripHtml(job.content ?? '');
    return {
      title: job.title ?? '',
      url: job.absolute_url ?? `https://boards.greenhouse.io/${companySlug}/jobs/${job.id}`,
      location: normalizeLocation(job.location?.name),
      description,
      salary: extractSalary(description),
    };
  });
}

// ─── Lever ───────────────────────────────────────────────────────────────────

interface LeverSalaryRange {
  min?: number;
  max?: number;
  currency?: string;
  interval?: string;
}

export async function parseLever(companySlug: string): Promise<ParsedJob[]> {
  const url = `https://api.lever.co/v0/postings/${companySlug}?mode=json`;
  const data = await fetchJson<(LeverJob & { salaryRange?: LeverSalaryRange })[]>(url);

  return (data ?? []).map((job) => {
    const description = stripHtml(
      [job.descriptionPlain, job.additionalPlain].filter(Boolean).join('\n\n'),
    );
    // Lever sometimes returns structured salaryRange — prefer that over regex extraction
    const structuredSalary = formatLeverSalary(job.salaryRange);
    return {
      title: job.text ?? '',
      url: job.hostedUrl ?? '',
      location: normalizeLocation(job.categories?.location),
      description,
      salary: structuredSalary ?? extractSalary(description),
    };
  });
}

function formatLeverSalary(range?: LeverSalaryRange): string | null {
  if (!range?.min && !range?.max) return null;
  const cur = range.currency ?? 'USD';
  const fmt = (n: number) => `${cur} ${(n / 1000).toFixed(0)}k`;
  if (range.min && range.max) return `${fmt(range.min)} – ${fmt(range.max)}`;
  if (range.min) return `${fmt(range.min)}+`;
  return null;
}

// ─── Ashby ───────────────────────────────────────────────────────────────────
export { parseAshby } from './parsers.ashby';

// ─── Generic HTML: listing page → job links ──────────────────────────────────
// Strategy order:
//   1. JSON-LD structured data (schema.org/JobPosting) — most reliable, machine-readable
//   2. Link-scraping heuristic — fallback for sites without structured data
export async function parseGenericHtml(html: string, baseUrl: string): Promise<ParsedJob[]> {
  const $ = cheerio.load(html);

  // ── 1. JSON-LD ──────────────────────────────────────────────────────────────
  const jsonLdJobs = extractJsonLdJobs($, baseUrl);
  if (jsonLdJobs.length > 0) {
    console.log(`[Parser] JSON-LD: found ${jsonLdJobs.length} job postings at ${baseUrl}`);
    return jsonLdJobs;
  }

  // ── 2. Link-scraping heuristic ──────────────────────────────────────────────
  const jobs: ParsedJob[] = [];

  $('a').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const text = $(el).text().trim();

    if (!text || text.length < 5 || text.length > 150) return;
    if (!/job|engineer|developer|role|position|opening|career|recruit/i.test(href + text)) return;
    // Skip obvious nav / "See all jobs" links
    if (/^(all jobs|view all|see all|browse|careers home|back to)/i.test(text)) return;

    let fullUrl: string;
    try {
      fullUrl = href.startsWith('http') ? href : new URL(href, baseUrl).toString();
    } catch {
      return; // skip malformed URLs
    }

    // Try to pick up location from nearby text siblings (e.g. <li><a>Title</a><span>Remote</span></li>)
    const parentText = $(el).parent().text().replace(text, '').trim();
    const locationHint = parentText.length < 80 ? parentText : '';

    jobs.push({
      title: text,
      url: fullUrl,
      location: normalizeLocation(locationHint || null),
      description: '',
    });
  });

  const seen = new Set<string>();
  return jobs.filter((j) => {
    if (seen.has(j.url)) return false;
    seen.add(j.url);
    return true;
  });
}

// ─── JSON-LD extraction ───────────────────────────────────────────────────────
// Parses schema.org/JobPosting items embedded in <script type="application/ld+json">.
// Many modern career pages (and job boards) include this for SEO.
function extractJsonLdJobs($: ReturnType<typeof cheerio.load>, baseUrl: string): ParsedJob[] {
  const jobs: ParsedJob[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = (el as any).children?.[0]?.data ?? '';
      if (!raw) return;
      const data = JSON.parse(raw);

      // Normalise: could be a single object, an array, or a graph
      const items: unknown[] = Array.isArray(data)
        ? data.flat()
        : data?.['@graph']
          ? (data['@graph'] as unknown[])
          : [data];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        if (obj['@type'] !== 'JobPosting') continue;

        const title = String(obj['title'] ?? obj['name'] ?? '').trim();
        if (!title) continue;

        // URL: prefer direct url field, fall back to constructed path
        const rawUrl = String(obj['url'] ?? obj['sameAs'] ?? '').trim();
        let fullUrl: string;
        try {
          fullUrl = rawUrl.startsWith('http') ? rawUrl : new URL(rawUrl || '/', baseUrl).toString();
        } catch {
          fullUrl = baseUrl;
        }

        // Location: may be in jobLocation, jobLocationType, or applicantLocationRequirements
        const locObj = obj['jobLocation'] as Record<string, unknown> | undefined;
        const addressObj = locObj?.['address'] as Record<string, unknown> | undefined;
        const cityRaw =
          addressObj?.['addressLocality'] ??
          locObj?.['name'] ??
          obj['jobLocationType'] ??  // "TELECOMMUTE" = remote
          null;
        const location = cityRaw === 'TELECOMMUTE'
          ? 'Remote'
          : normalizeLocation(cityRaw != null ? String(cityRaw) : null);

        const description = stripHtml(String(obj['description'] ?? '')).slice(0, 8000);

        // schema.org/MonetaryAmount in baseSalary
        const salaryObj = obj['baseSalary'] as Record<string, unknown> | undefined;
        const salaryVal = salaryObj?.['value'] as Record<string, unknown> | undefined;
        let salary: string | null = null;
        if (salaryVal?.['minValue'] != null && salaryVal?.['maxValue'] != null) {
          const cur = String(salaryObj?.['currency'] ?? 'USD');
          const min = Number(salaryVal['minValue']);
          const max = Number(salaryVal['maxValue']);
          if (min > 0 && max > 0) {
            const fmt = (n: number) => n >= 1000 ? `${cur} ${(n / 1000).toFixed(0)}k` : `${cur} ${n}`;
            salary = `${fmt(min)} – ${fmt(max)}`;
          }
        }
        salary ??= extractSalary(description);

        jobs.push({ title, url: fullUrl, location, description, salary });
      }
    } catch {
      // skip malformed JSON-LD blocks
    }
  });

  return jobs;
}

/**
 * Fetches the individual job page and extracts description text + salary.
 * Called by the crawler for HTML-strategy jobs that pass a title pre-screen.
 * Returns { text, salary } — text is empty string on failure.
 */
export async function fetchJobDescription(url: string): Promise<{ text: string; salary: string | null }> {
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
      '[class*="job-content"]',
      '[id*="job-description"]',
      '[id*="description"]',
      'article',
      'main',
    ];

    let text = '';
    for (const sel of SELECTORS) {
      const el = $(sel).first();
      if (el.length) {
        const t = el.text().replace(/\s+/g, ' ').trim();
        if (t.length > 100) { text = t; break; }
      }
    }

    if (!text) {
      // Fallback: largest text block on the page
      $('div, section').each((_, el) => {
        const t = $(el).clone().children('div,section').remove().end().text().replace(/\s+/g, ' ').trim();
        if (t.length > text.length) text = t;
      });
    }

    const truncated = text.slice(0, 8000);
    return { text: truncated, salary: extractSalary(truncated) };
  } catch {
    return { text: '', salary: null };
  }
}

// ─── Salary extraction ────────────────────────────────────────────────────────
// Extracts the first salary range found in a job description or title.
// Returns a cleaned string like "$120k – $160k" or null if none found.
export function extractSalary(text: string): string | null {
  if (!text) return null;

  // Currency symbols / codes we recognise
  const CUR = '(?:\\$|£|€|USD|CAD|AUD|GBP|EUR|CHF)\\s?';
  // Numeric part: 40,000 | 40000 | 40k | 40K | 120.5k
  const NUM = '[\\d]{2,3}(?:[,.]\\d{3})*(?:\\.\\d+)?[kK]?';
  // Range separator
  const SEP = '\\s*(?:[-–—]|to)\\s*';
  // Optional trailing currency / unit
  const TRAIL = '(?:\\s*(?:USD|CAD|AUD|GBP|EUR|CHF|per year|\\/yr|\\/year|annually|a year|p\\.?a\\.?))?';

  const patterns = [
    // $120k – $160k  |  $120,000 – $160,000  |  USD 120k – USD 160k
    new RegExp(`${CUR}${NUM}${SEP}${CUR}?${NUM}${TRAIL}`, 'i'),
    // 120,000 – 160,000 USD
    new RegExp(`${NUM}${SEP}${NUM}\\s*(?:USD|CAD|AUD|GBP|EUR)${TRAIL}`, 'i'),
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[0]) {
      // Normalise spacing and cap length
      return m[0].replace(/\s+/g, ' ').trim().slice(0, 60);
    }
  }
  return null;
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
