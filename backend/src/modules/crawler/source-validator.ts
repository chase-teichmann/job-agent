/**
 * source-validator.ts
 * Performs a lightweight dry-run crawl against a company's careers page
 * to verify the ATS strategy and slug are correct before saving.
 * Returns the number of jobs found and a sample of titles.
 */
import { parseGreenhouse, parseLever, parseAshby, parseGenericHtml } from './parsers';
import { fetchWithRetry, assertSafeUrl } from './fetcher';

export interface ValidationResult {
  ok: boolean;
  jobCount: number;
  sample: string[];
  strategy: string;
  error?: string;
}

export async function validateCompanySource(data: {
  careersUrl: string;
  crawlStrategy?: string;
  apiEndpoint?: string;
  name?: string;
}): Promise<ValidationResult> {
  const { careersUrl, crawlStrategy = 'html', apiEndpoint, name } = data;
  const slug = apiEndpoint ?? name?.toLowerCase().replace(/\s+/g, '') ?? '';

  try {
    let jobs: { title: string }[];

    switch (crawlStrategy) {
      case 'greenhouse':
        if (!slug) throw new Error('Greenhouse requires an API slug (e.g. "acmeinc")');
        jobs = await parseGreenhouse(slug);
        break;

      case 'lever':
        if (!slug) throw new Error('Lever requires an API slug (e.g. "acmeinc")');
        jobs = await parseLever(slug);
        break;

      case 'ashby':
        if (!slug) throw new Error('Ashby requires an API slug (e.g. "acmeinc")');
        jobs = await parseAshby(slug);
        break;

      default: {
        // HTML strategy — fetch the careers page and parse it
        assertSafeUrl(careersUrl);
        const html = await fetchWithRetry(careersUrl, 2);
        jobs = await parseGenericHtml(html, careersUrl);
        break;
      }
    }

    const sample = jobs
      .slice(0, 5)
      .map(j => j.title)
      .filter(Boolean);

    return { ok: jobs.length > 0, jobCount: jobs.length, sample, strategy: crawlStrategy };
  } catch (err: any) {
    return {
      ok: false,
      jobCount: 0,
      sample: [],
      strategy: crawlStrategy,
      error: err.message ?? 'Unknown error',
    };
  }
}
