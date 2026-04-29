import { Repository, Not } from 'typeorm';
import { Job, JobStatus, PipelineStage } from '../jobs/job.entity';
import { ScorerConfigService } from './scorer-config.service';

export class RescoreService {
  constructor(
    private readonly jobRepo: Repository<Job>,
    private readonly scorerConfigService: ScorerConfigService,
  ) {}

  async rescoreAll(): Promise<{ updated: number; dismissed: number; threshold: number; durationMs: number }> {
    const start = Date.now();
    const config = this.scorerConfigService.load();
    const { signals, disqualifiers } = this.scorerConfigService.buildScorerFunctions(config);
    const threshold = this.scorerConfigService.computeThreshold(config);

    const scoreJob = (title: string, location: string, desc: string) => {
      const text = `${title} ${location} ${desc}`;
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

    // Only rescore active jobs; pipeline jobs are protected from auto-dismissal
    const jobs = await this.jobRepo.find({
      where: { status: JobStatus.ACTIVE },
      relations: ['company'],
    });
    console.log(`[Rescore] Rescoring ${jobs.length} active jobs (threshold=${threshold})...`);

    let updated = 0;
    let dismissed = 0;

    for (const job of jobs) {
      const { score: newScore, reasons: newReasons } = scoreJob(job.title, job.location ?? '', job.description ?? '');
      const isDisqualified = newScore < 0;
      const inPipeline = job.pipelineStage !== PipelineStage.NONE;

      // Disqualifier hit → always dismiss unless actively in pipeline.
      // Reviewed status is intentionally ignored: a disqualifier is an explicit
      // rule, not a soft score threshold, so it overrides prior review actions.
      if (isDisqualified && !inPipeline) {
        await this.jobRepo.update(job.id, {
          status: JobStatus.DISMISSED,
          matchScore: newScore,
          matchReasons: newReasons,
        });
        dismissed++;
        continue;
      }

      // Below score threshold → dismiss only if the user hasn't touched it.
      // Reviewed / pipeline jobs are preserved; user made a deliberate choice.
      if (newScore < threshold && !inPipeline && !job.reviewed) {
        await this.jobRepo.update(job.id, {
          status: JobStatus.DISMISSED,
          matchScore: newScore,
          matchReasons: newReasons,
        });
        dismissed++;
        continue;
      }

      const scoreChanged =
        newScore !== job.matchScore ||
        JSON.stringify(newReasons) !== JSON.stringify(job.matchReasons);

      if (scoreChanged) {
        await this.jobRepo.update(job.id, {
          matchScore: newScore,
          matchReasons: newReasons,
          aiScore: null,
          aiAnalysis: null,
        });
        updated++;
      }
    }

    const durationMs = Date.now() - start;
    console.log(`[Rescore] Done — ${updated} updated, ${dismissed} auto-dismissed in ${durationMs}ms`);
    return { updated, dismissed, threshold, durationMs };
  }
}
