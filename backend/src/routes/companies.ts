import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { CompaniesService } from '../modules/companies/companies.service';
import { assertSafeUrl } from '../modules/crawler/fetcher';

const createCompanyBody = z.object({
  name:          z.string().min(1).max(200),
  careersUrl:    z.string().url().max(500),
  crawlStrategy: z.enum(['html', 'greenhouse', 'lever', 'ashby']).optional(),
  apiEndpoint:   z.string().max(200).optional(),
});

export function companiesRoutes(companies: CompaniesService) {
  const app = new Hono();

  app.get('/', async (c) => {
    return c.json(await companies.findAll());
  });

  app.post('/', zValidator('json', createCompanyBody), async (c) => {
    const body = c.req.valid('json');
    // SSRF protection — same check as the DTO used to do
    try { assertSafeUrl(body.careersUrl); } catch (err: any) {
      throw new HTTPException(400, { message: err.message });
    }
    const company = await companies.upsert(body);
    return c.json(company, 201);
  });

  app.patch('/:id/toggle', async (c) => {
    return c.json(await companies.toggleActive(c.req.param('id')));
  });

  return app;
}
