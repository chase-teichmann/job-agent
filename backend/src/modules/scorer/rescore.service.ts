import { Repository } from 'typeorm';
import { Job, JobStatus } from '../jobs/job.entity';
import { ScorerConfigService } from './scorer-config.service';

export class RescoreService {
  constructor(
    private readonly jobRepo: Repository<Job>,
    private readonly scorerConfigService: ScorerConfigService,
  ) {}

  async rescoreAll(): Promise<{ updated: number; durationMs: number }> {
    const start = Date.now();
    const config = this.scorerConfigService.load();
    const { signals, disqualifiers } = this.scorerConfigService.buildScorerFunctions(config);

    const score = (title: string, desc: string) => {
      const text = `${title} ${desc}`;
      for (const dq of disqualifiers) {
        if (dq.pattern.test(text)) return { score: -10, reasons: [`DISQUALIFIED: ${dq.label}`] };
      }
      let total = 0;
      const reasons: string[] = [];
      const seen = new Set<string>();
      for (const sig of signals) {
        if (sig.pattern.test(text) && !seen.has(sig.label)) {
          total += sig.score;
          reasons.push(sig.label);
          seen.add(sig.label);
        }
      }
      return { score: total, reasons };
    };

    const jobs = await this.jobRepo.find({ where: { status: JobStatus.ACTIVE } });
    console.log(`[Rescore] Rescoring ${jobs.length} jobs...`);

    let updated = 0;
    for (const job of jobs) {
      const { score: newScore, reasons: newReasons } = score(job.title, job.description ?? '');
      const scoreChanged = newScore !== job.matchScore || JSON.stringify(newReasons) !== JSON.stringify(job.matchReasons);
      if (scoreChanged) {
        await this.jobRepo.update(job.id, { matchScore: newScore, matchReasons: newReasons, aiScore: null, aiAnalysis: null });
        updated++;
      }
    }

    const durationMs = Date.now() - start;
    console.log(`[Rescore] Done — ${updated} updated in ${durationMs}ms`);
    return { updated, durationMs };
  }
}
