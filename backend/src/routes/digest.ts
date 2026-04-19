import { Hono } from 'hono';
import { rateLimit } from '../middleware/rate-limit';
import { DigestService } from '../modules/digest/digest.service';

export function digestRoutes(digest: DigestService) {
  const app = new Hono();

  app.post('/send', rateLimit(3, 60_000), async (c) => {
    return c.json(await digest.sendNow());
  });

  return app;
}
