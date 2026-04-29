import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { rateLimit } from '../middleware/rate-limit';
import { CrawlerService } from '../modules/crawler/crawler.service';

const runBody = z.object({
  mode: z.enum(['discovery', 'update']).default('discovery'),
});

export function crawlerRoutes(crawler: CrawlerService) {
  const app = new Hono();

  // Trigger a crawl — rate-limited to 2 per minute.
  // mode=discovery (default): fetch ATS listings, skip URLs already in DB, add new matching jobs.
  // mode=update: rescore all existing active jobs and dismiss any that no longer qualify.
  app.post('/run', rateLimit(2, 60_000), zValidator('json', runBody), async (c) => {
    const { mode } = c.req.valid('json');
    const result = await crawler.runCrawl(mode);
    return c.json(result);
  });

  app.get('/status', async (c) => {
    return c.json(crawler.getStatus());
  });

  app.get('/runs', zValidator('query', z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) })), async (c) => {
    const { limit } = c.req.valid('query');
    return c.json(await crawler.getRuns(limit));
  });

  return app;
}
