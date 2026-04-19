import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { CompaniesService } from '../companies/companies.service';
import { JobsService } from '../jobs/jobs.service';
import { Company } from '../companies/company.entity';
import { CrawlRun } from './crawl-run.entity';
import { AiScorerService } from '../ai/ai-scorer.service';
import { ResumeService } from '../resume/resume.service';
import { ScorerConfigService } from '../scorer/scorer-config.service';
import { fetchWithRetry } from './fetcher';
import { parseGreenhouse, parseLever, parseAshby, parseGenericHtml, fetchJobDescription, ParsedJob } from './parsers';

const TITLE_PRESCREEN_MIN    = 2;
const AI_REGEX_PASSTHROUGH_MIN = 3;

export interface CrawlResult { newJobs: number; updated: number; failed: number; aiScored: number; runId: string; }

export class CrawlerService {
  private isRunning = false;

  constructor(
    private readonly companiesService: CompaniesService,
    private readonly jobsService: JobsService,
    private readonly aiScorer: AiScorerService,
    private readonly resumeService: ResumeService,
    private readonly scorerConfig: ScorerConfigService,
    private readonly crawlRunRepo: Repository<CrawlRun>,
  ) {}

  async runCrawl(): Promise<CrawlResult> {
    if (this.isRunning) {
      console.warn('[Crawler] Already in progress, skipping');
      return { newJobs: 0, updated: 0, failed: 0, aiScored: 0, runId: '' };
    }

    this.isRunning = true;
    const startedAt = new Date();
    const stats = { newJobs: 0, updated: 0, failed: 0, aiScored: 0 };
    const perCompany: CrawlRun['perCompany'] = [];

    const resume     = this.resumeService.loadSignals();
    const resumeText = resume?.rawText ?? null;
    const aiEnabled  = this.aiScorer.isEnabled() && !!resumeText;

    if (aiEnabled)                                console.log('[Crawler] 🤖 AI scoring enabled');
    else if (this.aiScorer.isEnabled() && !resumeText) console.warn('[Crawler] AI configured but no resume — regex only');

    const aiMinScore       = parseInt(process.env.AI_MIN_SCORE ?? '7');
    const aiRegexPassthrough = parseInt(process.env.AI_REGEX_PASSTHROUGH_MIN ?? String(AI_REGEX_PASSTHROUGH_MIN));
    const regexPassthrough = aiEnabled ? aiRegexPassthrough : parseInt(process.env.MIN_MATCH_SCORE ?? '5');
    const minMatchScore    = parseInt(process.env.MIN_MATCH_SCORE ?? '5');

    const run = await this.crawlRunRepo.save(
      this.crawlRunRepo.create({ startedAt, newJobs: 0, updated: 0, failed: 0 }),
    );

    const { signals, disqualifiers } = this.scorerConfig.buildScorerFunctions(this.scorerConfig.load());

    const score = (title: string, desc: string) => {
      const text = `${title} ${desc}`;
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

    try {
      const companies = await this.companiesService.findActive();
      console.log(`[Crawler] 🕷  Crawling ${companies.length} companies...`);

      for (const company of companies) {
        let companyNew = 0; let candidates = 0; let companyFailed = false; let companyError: string | undefined;

        try {
          const jobs = await this.crawlCompany(company);
          candidates = jobs.length;

          for (const parsed of jobs) {
            const titleScore = score(parsed.title, '');
            if (titleScore.disqualified) continue;

            let description = parsed.description ?? '';
            if (!description && titleScore.score >= TITLE_PRESCREEN_MIN) {
              description = await fetchJobDescription(parsed.url) ?? '';
              await sleep(600);
            }

            const { score: regexScore, reasons, disqualified } = score(parsed.title, description);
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
              matchScore: regexScore, matchReasons: reasons, aiScore, aiAnalysis,
            });
            if (isNew) { stats.newJobs++; companyNew++; } else stats.updated++;
          }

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

      console.log(`[Crawler] ✅ Done — ${stats.newJobs} new, ${stats.updated} updated, ${stats.failed} failed${aiEnabled ? `, ${stats.aiScored} AI-scored` : ''}`);
    } finally {
      this.isRunning = false;
      await this.crawlRunRepo.update(run.id, { finishedAt: new Date(), newJobs: stats.newJobs, updated: stats.updated, failed: stats.failed, companiesTotal: perCompany.length, perCompany });
    }

    return { ...stats, runId: run.id };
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
