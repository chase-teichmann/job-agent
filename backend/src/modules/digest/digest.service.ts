import axios from 'axios';
import { JobsService } from '../jobs/jobs.service';
import type { Job } from '../jobs/job.entity';

export class DigestService {
  constructor(private readonly jobsService: JobsService) {}

  async sendDailyDigest(): Promise<void> {
    const jobs = await this.jobsService.getFreshMatches();
    if (!jobs.length) {
      console.log('[Digest] No fresh matches — skipping');
      return;
    }
    const slackUrl = process.env.SLACK_WEBHOOK_URL;
    if (slackUrl) {
      await this.sendSlack(slackUrl, jobs);
    } else {
      console.log('[Digest] No SLACK_WEBHOOK_URL set — logging only');
      this.logDigest(jobs);
    }
  }

  private async sendSlack(webhookUrl: string, jobs: Job[]): Promise<void> {
    const top = jobs.slice(0, 10);
    const blocks: any[] = [
      { type: 'header', text: { type: 'plain_text', text: `🎯 Job Agent — ${top.length} fresh match${top.length !== 1 ? 'es' : ''}` } },
      { type: 'divider' },
    ];
    for (const job of top) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: [`*${job.company.name} — ${job.title}*`, `📍 ${job.location}   🏆 Score: ${job.matchScore}`, job.matchReasons?.map(r => `• ${r}`).join('\n') ?? ''].join('\n'),
        },
        accessory: { type: 'button', text: { type: 'plain_text', text: 'View' }, url: job.url },
      });
      blocks.push({ type: 'divider' });
    }
    try {
      await axios.post(webhookUrl, { blocks });
      console.log(`[Digest] Slack digest sent — ${top.length} jobs`);
    } catch (err: any) {
      console.error(`[Digest] Slack failed: ${err.message}`);
    }
  }

  private logDigest(jobs: Job[]): void {
    console.log('\n━━━ Daily Digest ━━━');
    for (const job of jobs.slice(0, 10)) {
      console.log(`[${job.matchScore}] ${job.company.name} — ${job.title}`);
      console.log(`    ${job.location} | ${job.url}`);
      job.matchReasons?.forEach(r => console.log(`    • ${r}`));
      console.log('');
    }
    console.log('━━━━━━━━━━━━━━━━━━━\n');
  }

  async sendNow(): Promise<{ sent: boolean; jobCount: number }> {
    const jobs = await this.jobsService.getFreshMatches();
    const slackUrl = process.env.SLACK_WEBHOOK_URL;
    if (slackUrl && jobs.length) await this.sendSlack(slackUrl, jobs);
    else this.logDigest(jobs);
    return { sent: !!slackUrl, jobCount: jobs.length };
  }
}
