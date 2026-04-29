import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { CompaniesService } from '../companies/companies.service';
import { JobsService, normalizeJobUrl } from '../jobs/jobs.service';
import { Company } from '../companies/company.entity';
import { CrawlRun } from './crawl-run.entity';
import { AiScorerService } from '../ai/ai-scorer.service';
import { ResumeService } from '../resume/resume.service';
import { ScorerConfigService } from '../scorer/scorer-config.service';
import { RescoreService } from '../scorer/rescore.service';
import { fetchWithRetry } from './fetcher';
import { parseGreenhouse, parseLever, parseAshby, parseGenericHtml, fetchJobDescription, ParsedJob } from './parsers';

const TITLE_PRESCREEN_MIN    = 2;
const AI_REGEX_PASSTHROUGH_MIN = 3;

export interface CrawlResult { newJobs: number; updated: number; failed: number; aiScored: number; dismissed?: number; runId: string; mode: 'discovery' | 'update'; }

export class CrawlerService {
  private isRunning = false;

  constructor(
    private readonly companiesService: CompaniesService,
    private readonly jobsService: JobsService,
    private readonly aiScorer: AiScorerService,
    private readonly resumeService: ResumeService,
    private readonly scorerConfig: ScorerConfigService,
    private readonly crawlRunRepo: Repository<CrawlRun>,
    private readonly rescoreService: RescoreService,
  ) {}

  async runCrawl(mode: 'discovery' | 'update' = 'discovery'): Promise<CrawlResult> {
    if (this.isRunning) {
      console.warn('[Crawler] Already in progress, skipping');
      return { newJobs: 0, updated: 0, failed: 0, aiScored: 0, runId: '', mode };
    }

    this.isRunning = true;
    try {
      if (mode === 'update') {
        return await this.runUpdateMode();
      } else {
        return await this.runDiscoveryMode();
      }
    } finally {
      this.isRunning = false;
    }
  }

  // ── Update mode ───────────────────────────────────────────────────────────────
  // Rescores all active jobs against the current scorer config. Disqualified or
  // below-threshold jobs are auto-dismissed. No ATS fetching is performed.
  private async runUpdateMode(): Promise<CrawlResult> {
    console.log('[Crawler] 🔄 Update mode — rescoring existing jobs...');
    const run = await this.crawlRunRepo.save(
      this.crawlRunRepo.create({ startedAt: new Date(), newJobs: 0, updated: 0, failed: 0 }),
    );

    const result = await this.rescoreService.rescoreAll();

    await this.crawlRunRepo.update(run.id, {
      finishedAt: new Date(),
      newJobs: 0,
      updated: result.updated,
      failed: 0,
      companiesTotal: 0,
      perCompany: [],
    });

    console.log(`[Crawler] ✅ Update done — ${result.updated} rescored, ${result.dismissed} dismissed in ${result.durationMs}ms`);
    return { newJobs: 0, updated: result.updated, failed: 0, aiScored: 0, dismissed: result.dismissed, runId: run.id, mode: 'update' };
  }

  // ── Discovery mode ─────────────────────────────────────────────────────────────
  // Crawls every active company and processes only job listings whose URLs are
  // NOT already in the database. This avoids re-scoring thousands of existing
  // jobs on every run — the update mode handles those separately.
  private async runDiscoveryMode(): Promise<CrawlResult> {
    const startedAt = new Date();
    const stats = { newJobs: 0, updated: 0, failed: 0, aiScored: 0 };
    const perCompany: CrawlRun['perCompany'] = [];

    const resume     = this.resumeService.loadSignals();
    const resumeText = resume?.rawText ?? null;
    const aiEnabled  = this.aiScorer.isEnabled() && !!resumeText;

    if (aiEnabled)                                console.log('[Crawler] 🤖 AI scoring enabled');
    else if (this.aiScorer.isEnabled() && !resumeText) console.warn('[Crawler] AI configured but no resume — regex only');

    const aiMinScore         = parseInt(process.env.AI_MIN_SCORE ?? '7');
    const aiRegexPassthrough = parseInt(process.env.AI_REGEX_PASSTHROUGH_MIN ?? String(AI_REGEX_PASSTHROUGH_MIN));
    const regexPassthrough   = aiEnabled ? aiRegexPassthrough : parseInt(process.env.MIN_MATCH_SCORE ?? '5');
    const minMatchScore      = parseInt(process.env.MIN_MATCH_SCORE ?? '5');

    const run = await this.crawlRunRepo.save(
      this.crawlRunRepo.create({ startedAt, newJobs: 0, updated: 0, failed: 0 }),
    );

    const { signals, disqualifiers } = this.scorerConfig.buildScorerFunctions(this.scorerConfig.load());

    const score = (title: string, location: string, desc: string) => {
      const text = `${title} ${location} ${desc}`;
      for (const dq of disqualifiers) {
        if (dq.pattern.test(text)) return { score: -10, reasons: [`DISQUALIFIED: ${dq.label}`], disqualified: true };
      }
      let total = 0;
      const reasons: string[] = [];
      const seen = new Set<string>();
      for (const sig of signals) {
        if (sig.pattern.test(text) && !seen.has(sig.label)) { total += sig.score; reasons.push(sig.label); seen.add(sig.label); }
      }
      return { score: total, reasons, disqualified: false };
    };

    // Pre-load every known URL so we can skip existing listings in O(1)
    const knownUrls = await this.jobsService.getKnownUrlSet();
    console.log(`[Crawler] 🔍 Discovery mode — ${knownUrls.size} known URLs already in DB`);

    try {
      const companies = await this.companiesService.findActive();
      console.log(`[Crawler] 🕷  Crawling ${companies.length} companies...`);

      for (const company of companies) {
        let companyNew = 0; let candidates = 0; let skipped = 0; let companyFailed = false; let companyError: string | undefined;

        try {
          const jobs = await this.crawlCompany(company);
          candidates = jobs.length;

          for (const parsed of jobs) {
            // ── Skip URLs already in DB — the whole point of discovery mode ──
            const normalizedUrl = normalizeJobUrl(parsed.url);
            if (knownUrls.has(normalizedUrl)) { skipped++; continue; }

            const loc = parsed.location ?? '';
            const titleScore = score(parsed.title, loc, '');
            if (titleScore.disqualified) continue;

            let description = parsed.description ?? '';
            let salary = parsed.salary ?? null;
            if (!description && titleScore.score >= TITLE_PRESCREEN_MIN) {
              const fetched = await fetchJobDescription(parsed.url);
              description = fetched.text;
              salary ??= fetched.salary;
              await sleep(600);
            }

            const { score: regexScore, reasons, disqualified } = score(parsed.title, loc, description);
            if (disqualified || regexScore < regexPassthrough) continue;

            let finalScore = regexScore;
            let aiScore: number | null = null;
            let aiAnalysis: { fit: string; concerns: string | null } | null = null;

            if (aiEnabled) {
              const result = await this.aiScorer.scoreJob(parsed.title, description, company.name, resumeText!);
              if (!result.skipped) {
                aiScore = result.score; aiAnalysis = { fit: result.fit, concerns: result.concerns };
                finalScore = result.score; stats.aiScored++;
                if (result.score < aiMinScore) continue;
              } else {
                if (regexScore < minMatchScore) continue;
              }
            } else {
              if (regexScore < minMatchScore) continue;
            }

            const hash = createHash('md5').update(description || '').digest('hex');
            const { isNew } = await this.jobsService.upsertJob({
              company, title: parsed.title, url: parsed.url, location: parsed.location,
              description: description || '', descriptionHash: hash,
              matchScore: finalScore, matchReasons: reasons, aiScore, aiAnalysis, salary,
            });
            if (isNew) {
              stats.newJobs++; companyNew++;
              knownUrls.add(normalizedUrl); // prevent same URL from being processed twice in this run
            } else {
              stats.updated++;
            }
          }

          if (skipped > 0) console.log(`[Crawler] ↷ ${company.name}: skipped ${skipped}/${candidates} known URLs`);
          await this.companiesService.recordCrawl(company.id);
        } catch (err: any) {
          console.error(`[Crawler] ✗ ${company.name}: ${err.message}`);
          await this.companiesService.recordCrawl(company.id, true);
          await this.companiesService.disableAfterFailures(company.id);
          stats.failed++; companyFailed = true; companyError = err.message;
        }

        perCompany.push({ name: company.name, newJobs: companyNew, candidates, failed: companyFailed, ...(companyError ? { error: companyError } : {}) });
        await sleep(1500);
      }

      console.log(`[Crawler] ✅ Discovery done — ${stats.newJobs} new, ${stats.updated} updated, ${stats.failed} failed${aiEnabled ? `, ${stats.aiScored} AI-scored` : ''}`);
    } finally {
      await this.crawlRunRepo.update(run.id, { finishedAt: new Date(), newJobs: stats.newJobs, updated: stats.updated, failed: stats.failed, companiesTotal: perCompany.length, perCompany });
    }

    return { ...stats, runId: run.id, mode: 'discovery' };
  }

  private async crawlCompany(company: Company): Promise<ParsedJob[]> {
    switch (company.crawlStrategy ?? 'html') {
      case 'greenhouse': return parseGreenhouse(company.apiEndpoint ?? company.name.toLowerCase());
      case 'lever':      return parseLever(company.apiEndpoint ?? company.name.toLowerCase());
      case 'ashby':      return parseAshby(company.apiEndpoint ?? company.name.toLowerCase());
      default: return parseGenericHtml(await fetchWithRetry(company.careersUrl), company.careersUrl);
    }
  }

  getRuns(limit = 20): Promise<CrawlRun[]> {
    return this.crawlRunRepo.find({ order: { createdAt: 'DESC' }, take: limit });
  }

  getStatus(): { isRunning: boolean; aiEnabled: boolean } {
    return { isRunning: this.isRunning, aiEnabled: this.aiScorer.isEnabled() };
  }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
