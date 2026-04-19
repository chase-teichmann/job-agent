import { Repository, LessThan } from 'typeorm';
import { Job, JobStatus } from '../jobs/job.entity';
import { fetchWithRetry, assertSafeUrl } from './fetcher';

export class StaleCheckerService {
  constructor(private readonly jobRepo: Repository<Job>) {}

  async runStaleCheck(): Promise<void> {
    const staleDays = parseInt(process.env.JOB_STALE_DAYS ?? '14');
    const cutoff = new Date(Date.now() - staleDays * 24 * 60 * 60 * 1000);

    const staleJobs = await this.jobRepo.find({
      where: { status: JobStatus.ACTIVE, lastChecked: LessThan(cutoff) },
      take: 50,
    });

    if (!staleJobs.length) { console.log('[StaleChecker] No stale jobs to re-check'); return; }

    console.log(`[StaleChecker] Re-checking ${staleJobs.length} stale jobs...`);
    let expired = 0; let stillActive = 0; let blocked = 0;

    for (const job of staleJobs) {
      try {
        assertSafeUrl(job.url);
        const html = await fetchWithRetry(job.url, 2);
        if (this.looksExpired(html)) {
          await this.jobRepo.update(job.id, { status: JobStatus.EXPIRED });
          expired++;
        } else {
          await this.jobRepo.update(job.id, { lastChecked: new Date() });
          stillActive++;
        }
      } catch (err: any) {
        const status = err?.response?.status as number | undefined;
        if (status === 404 || status === 410) {
          await this.jobRepo.update(job.id, { status: JobStatus.EXPIRED });
          expired++;
        } else if (status === 403 || status === 429) {
          await this.jobRepo.update(job.id, { lastChecked: new Date() });
          blocked++;
        } else {
          console.warn(`[StaleChecker] Could not re-check ${job.url}: ${err.message}`);
        }
      }
      await sleep(800);
    }

    console.log(`[StaleChecker] Done — ${expired} expired, ${stillActive} active, ${blocked} blocked`);
  }

  private looksExpired(html: string): boolean {
    const lower = html.toLowerCase();
    return (
      lower.includes('this job is no longer available') ||
      lower.includes('position has been filled') ||
      lower.includes('job listing has expired') ||
      lower.includes('no longer accepting applications') ||
      lower.includes('this role has been closed') ||
      (lower.includes('404') && lower.includes('not found'))
    );
  }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
