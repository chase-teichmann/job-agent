import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { rateLimit } from '../middleware/rate-limit';
import { CrawlerService } from '../modules/crawler/crawler.service';

export function crawlerRoutes(crawler: CrawlerService) {
  const app = new Hono();

  // Trigger a full crawl — rate-limited to 2 per minute
  app.post('/run', rateLimit(2, 60_000), async (c) => {
    const result = await crawler.runCrawl();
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
