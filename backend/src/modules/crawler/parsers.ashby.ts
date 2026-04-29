import axios from 'axios';
import type { ParsedJob } from './parsers';
import { normalizeLocation, extractSalary } from './parsers';

interface AshbyJob {
  id?: string;
  title?: string;
  jobPostingUrl?: string;
  isRemote?: boolean;
  locationName?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
  location?: { name?: string };
  team?: { name?: string };
  employmentType?: string;
  compensation?: {
    summaryComponents?: Array<{
      compensationRangeMin?: number;
      compensationRangeMax?: number;
      payPeriod?: string;
      currencyCode?: string;
    }>;
  };
}

/**
 * Ashby uses a public GraphQL API for their job boards.
 * Endpoint: https://api.ashbyhq.com/posting-api/job-board/{slug}
 * No auth required for public boards.
 */
export async function parseAshby(companySlug: string): Promise<ParsedJob[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${companySlug}`;

  const response = await axios.post(
    url,
    { operationName: 'ApiJobBoardWithTeams', query: JOB_BOARD_QUERY, variables: {} },
    { headers: { 'Content-Type': 'application/json' }, timeout: 12_000 },
  );

  const jobs: AshbyJob[] = response.data?.data?.jobBoard?.jobPostings ?? [];

  return jobs.map((job) => {
    const description = stripHtml(job.descriptionHtml ?? job.descriptionPlain ?? '');
    return {
      title: job.title ?? '',
      url: job.jobPostingUrl ?? `https://jobs.ashbyhq.com/${companySlug}/${job.id}`,
      location: formatAshbyLocation(job),
      description,
      salary: formatAshbySalary(job.compensation) ?? extractSalary(description),
    };
  });
}

function formatAshbySalary(comp?: AshbyJob['compensation']): string | null {
  const range = comp?.summaryComponents?.[0];
  if (!range?.compensationRangeMin && !range?.compensationRangeMax) return null;
  const cur = range.currencyCode ?? 'USD';
  const fmt = (n: number) => n >= 1000 ? `${cur} ${(n / 1000).toFixed(0)}k` : `${cur} ${n}`;
  if (range.compensationRangeMin && range.compensationRangeMax) {
    return `${fmt(range.compensationRangeMin)} – ${fmt(range.compensationRangeMax)}`;
  }
  if (range.compensationRangeMin) return `${fmt(range.compensationRangeMin)}+`;
  return null;
}

function formatAshbyLocation(job: AshbyJob): string {
  if (job.isRemote) return 'Remote';
  return normalizeLocation(job.locationName ?? job.location?.name);
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const JOB_BOARD_QUERY = `
  query ApiJobBoardWithTeams {
    jobBoard {
      jobPostings {
        id
        title
        jobPostingUrl
        isRemote
        locationName
        descriptionHtml
        descriptionPlain
        location { name }
        team { name }
        employmentType
        compensation {
          summaryComponents {
            compensationRangeMin
            compensationRangeMax
            payPeriod
            currencyCode
          }
        }
      }
    }
  }
`;
