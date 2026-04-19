import { Hono } from 'hono';
import { ScorerConfigService } from '../modules/scorer/scorer-config.service';
import { RescoreService } from '../modules/scorer/rescore.service';

export function scorerRoutes(scorerConfig: ScorerConfigService, rescore: RescoreService) {
  const app = new Hono();

  app.get('/config', (c) => {
    return c.json(scorerConfig.load());
  });

  app.put('/config', async (c) => {
    const body = await c.req.json();
    return c.json(scorerConfig.save(body));
  });

  app.post('/rescore', async (c) => {
    return c.json(await rescore.rescoreAll());
  });

  return app;
}
