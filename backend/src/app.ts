import 'reflect-metadata';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { DataSource } from 'typeorm';

import { authMiddleware } from './middleware/auth';
import { rateLimit } from './middleware/rate-limit';
import { errorHandler } from './middleware/errors';

import { Job } from './modules/jobs/job.entity';
import { Company } from './modules/companies/company.entity';
import { CrawlRun } from './modules/crawler/crawl-run.entity';

import { JobsService } from './modules/jobs/jobs.service';
import { CompaniesService } from './modules/companies/companies.service';
import { CrawlerService } from './modules/crawler/crawler.service';
import { StaleCheckerService } from './modules/crawler/stale-checker.service';
import { DigestService } from './modules/digest/digest.service';
import { ResumeService } from './modules/resume/resume.service';
import { AiScorerService } from './modules/ai/ai-scorer.service';
import { ScorerConfigService } from './modules/scorer/scorer-config.service';
import { RescoreService } from './modules/scorer/rescore.service';
import { CompanyDiscoveryService } from './modules/companies/company-discovery.service';
import { HnDiscoveryService } from './modules/companies/hn-discovery.service';

import { jobsRoutes } from './routes/jobs';
import { companiesRoutes } from './routes/companies';
import { crawlerRoutes } from './routes/crawler';
import { resumeRoutes } from './routes/resume';
import { digestRoutes } from './routes/digest';
import { scorerRoutes } from './routes/scorer';

export interface Services {
  jobs: JobsService;
  companies: CompaniesService;
  crawler: CrawlerService;
  staleChecker: StaleCheckerService;
  digest: DigestService;
  resume: ResumeService;
  ai: AiScorerService;
  scorerConfig: ScorerConfigService;
  rescore: RescoreService;
  discovery: CompanyDiscoveryService;
  hnDiscovery: HnDiscoveryService;
}

export function buildServices(ds: DataSource): Services {
  const jobRepo      = ds.getRepository(Job);
  const companyRepo  = ds.getRepository(Company);
  const crawlRunRepo = ds.getRepository(CrawlRun);

  const resume      = new ResumeService();
  const ai          = new AiScorerService();
  const scorerConfig = new ScorerConfigService();
  const jobs        = new JobsService(jobRepo);
  const companies   = new CompaniesService(companyRepo);
  const rescore     = new RescoreService(jobRepo, scorerConfig);
  const crawler     = new CrawlerService(companies, jobs, ai, resume, scorerConfig, crawlRunRepo, rescore);
  const staleChecker = new StaleCheckerService(jobRepo);
  const digest      = new DigestService(jobs);
  const discovery   = new CompanyDiscoveryService(companies, resume, scorerConfig);
  const hnDiscovery = new HnDiscoveryService(companies, scorerConfig);

  return { jobs, companies, crawler, staleChecker, digest, resume, ai, scorerConfig, rescore, discovery, hnDiscovery };
}

export function createApp(services: Services): Hono {
  const app = new Hono().basePath('/api');

  // ── Security & CORS ────────────────────────────────────────────────────────
  app.use('*', secureHeaders());
  app.use('*', cors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'x-api-key'],
  }));

  // ── Auth + global rate limit ────────────────────────────────────────────────
  app.use('*', authMiddleware);
  app.use('*', rateLimit(60, 60_000));

  // ── Routes ─────────────────────────────────────────────────────────────────
  app.route('/jobs',      jobsRoutes(services.jobs, services.ai, services.resume, services.companies));
  app.route('/companies', companiesRoutes(services.companies, services.discovery, services.hnDiscovery));
  app.route('/crawler',   crawlerRoutes(services.crawler));
  app.route('/resume',    resumeRoutes(services.resume));
  app.route('/digest',    digestRoutes(services.digest));
  app.route('/scorer',    scorerRoutes(services.scorerConfig, services.rescore));

  // ── Error handler ──────────────────────────────────────────────────────────
  app.onError(errorHandler);

  return app;
}
