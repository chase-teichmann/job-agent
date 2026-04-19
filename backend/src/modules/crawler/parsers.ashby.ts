import axios from 'axios';
import type { ParsedJob } from './parsers';
import { normalizeLocation } from './parsers';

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

  return jobs.map((job) => ({
    title: job.title ?? '',
    url: job.jobPostingUrl ?? `https://jobs.ashbyhq.com/${companySlug}/${job.id}`,
    location: formatAshbyLocation(job),
    description: stripHtml(job.descriptionHtml ?? job.descriptionPlain ?? ''),
  }));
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
      }
    }
  }
`;
