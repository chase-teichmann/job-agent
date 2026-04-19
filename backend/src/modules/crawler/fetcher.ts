import axios, { AxiosRequestConfig } from 'axios';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (compatible; JobAgent/0.1; +https://github.com/yourusername/job-agent)',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5',
};

const RETRY_DELAYS_MS = [1000, 3000, 7000];

// ─── SSRF protection ──────────────────────────────────────────────────────────
// Blocks requests to private/internal networks, metadata services, and
// non-HTTP(S) protocols. Called before every outbound request.
//
// NOTE: This validates the initial URL. Redirect chains are handled separately:
// - fetchWithRetry limits to 5 redirects (careers pages may legitimately redirect)
// - fetchJobDescription sets maxRedirects:0 — individual job pages should not
//   redirect to a different host, and disabling redirects closes the SSRF bypass
//   where a safe URL redirects to 169.254.169.254.

const BLOCKED_HOSTNAME_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,   // AWS IMDS / link-local
  /^100\.64\./,    // CGNAT
  /^fc00:/i,       // IPv6 unique local
  /^fe80:/i,       // IPv6 link-local
];

export function assertSafeUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Disallowed protocol "${parsed.protocol}" in URL: ${url}`);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (BLOCKED_HOSTNAME_PATTERNS.some(p => p.test(hostname))) {
    throw new Error(`Blocked internal/private address: ${hostname}`);
  }
}

// ─── fetchWithRetry ───────────────────────────────────────────────────────────
// Used for careers listing pages. Allows up to 5 redirects (legitimate sites
// sometimes redirect e.g. /jobs → /careers). Initial URL is validated.

export async function fetchWithRetry(
  url: string,
  maxRetries = 3,
  options: AxiosRequestConfig = {},
): Promise<string> {
  assertSafeUrl(url);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const response = await axios.get(url, {
        headers: DEFAULT_HEADERS,
        timeout: 15_000,
        maxRedirects: 5,
        ...options,
      });
      return response.data;
    } catch (err: any) {
      lastError = err;
      const delay = RETRY_DELAYS_MS[attempt] ?? 7000;
      console.warn(`[Fetcher] Attempt ${attempt + 1}/${maxRetries} failed for ${url}: ${err.message}`);
      if (attempt < maxRetries - 1) await sleep(delay);
    }
  }

  throw new Error(`[Fetcher] All ${maxRetries} attempts failed for ${url}: ${lastError?.message}`);
}

// ─── fetchJson ────────────────────────────────────────────────────────────────
// Used for ATS API endpoints (Greenhouse, Lever, Ashby).
// No redirects — these are stable JSON API endpoints.

export async function fetchJson<T = unknown>(url: string, maxRetries = 3): Promise<T> {
  assertSafeUrl(url);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const response = await axios.get<T>(url, {
        headers: { ...DEFAULT_HEADERS, Accept: 'application/json' },
        timeout: 15_000,
        maxRedirects: 0, // ATS APIs don't redirect; 0 prevents redirect-based SSRF
      });
      return response.data;
    } catch (err: any) {
      lastError = err;
      const delay = RETRY_DELAYS_MS[attempt] ?? 7000;
      if (attempt < maxRetries - 1) await sleep(delay);
    }
  }

  throw new Error(`[Fetcher] JSON fetch failed for ${url}: ${lastError?.message}`);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
