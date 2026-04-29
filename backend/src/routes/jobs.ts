import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { JobsService } from '../modules/jobs/jobs.service';
import { AiScorerService } from '../modules/ai/ai-scorer.service';
import { ResumeService } from '../modules/resume/resume.service';
import { CompaniesService } from '../modules/companies/companies.service';

const matchesQuery = z.object({
  minScore: z.coerce.number().int().min(1).max(500).optional(),
  location: z.string().max(200).optional(),
  signal:   z.string().max(100).optional(),
});

const allJobsQuery = z.object({
  page:     z.coerce.number().int().min(1).default(1),
  limit:    z.coerce.number().int().min(1).max(100).default(20),
  q:        z.string().max(200).optional(),
  status:   z.enum(['active', 'expired', 'dismissed', 'all']).optional(),
  reviewed: z.enum(['true', 'false', 'all']).optional(),
  minScore: z.string().optional(),
  location: z.string().max(200).optional(),
  sort:     z.enum(['date', 'score', 'company']).optional(),
  signal:   z.string().max(100).optional(),
});

export function jobsRoutes(jobs: JobsService, ai: AiScorerService, resume: ResumeService, companies: CompaniesService) {
  const app = new Hono();

  app.get('/matches', zValidator('query', matchesQuery), async (c) => {
    return c.json(await jobs.getFreshMatches(c.req.valid('query')));
  });

  app.get('/pipeline', async (c) => {
    return c.json(await jobs.getPipeline());
  });

  app.get('/stats', async (c) => {
    return c.json(await jobs.getStats());
  });

  app.get('/locations', async (c) => {
    return c.json(await jobs.getLocations());
  });

  app.get('/', zValidator('query', allJobsQuery), async (c) => {
    const filters = c.req.valid('query');
    const { jobs: list, total } = await jobs.getAllJobs(filters);
    return c.json({ jobs: list, total, page: filters.page, limit: filters.limit });
  });

  app.patch('/:id/reviewed', async (c) => {
    const job = await jobs.markReviewed(c.req.param('id'));
    return c.json(job);
  });

  app.patch('/:id/dismiss', async (c) => {
    const job = await jobs.dismiss(c.req.param('id'));
    // Auto-disable the company after 2 dismissals so it stops surfacing
    const dismissedCount = await jobs.countDismissedForCompany(job.company.id);
    if (dismissedCount >= 2) {
      await companies.disableCompany(job.company.id);
    }
    return c.json(job);
  });

  app.patch('/:id/pipeline', async (c) => {
    const body = await c.req.json().catch(() => null);
    const stage = body?.stage;
    const valid = ['none', 'interested', 'applied', 'interview', 'offer', 'rejected'];
    if (!stage || !valid.includes(stage)) throw new HTTPException(400, { message: `stage must be one of: ${valid.join(', ')}` });
    return c.json(await jobs.setPipelineStage(c.req.param('id'), stage));
  });

  app.patch('/:id/notes', async (c) => {
    const body = await c.req.json().catch(() => null);
    const notes: string = body?.notes ?? '';
    if (notes.length > 2000) throw new HTTPException(400, { message: 'notes must be ≤ 2000 characters' });
    return c.json(await jobs.setNotes(c.req.param('id'), notes));
  });

  app.post('/:id/ai-score', async (c) => {
    const job = await jobs.findById(c.req.param('id'));
    const signals = resume.loadSignals();
    if (!signals?.rawText) throw new HTTPException(400, { message: 'Upload a resume first (Resume tab)' });
    const result = await ai.scoreJob(job.title, job.description ?? '', job.company.name, signals.rawText);
    if (result.skipped) throw new HTTPException(503, { message: result.skipReason ?? 'AI scoring unavailable' });
    const updated = await jobs.setAiScore(job.id, result.score, { fit: result.fit, concerns: result.concerns });
    return c.json(updated);
  });

  return app;
}
