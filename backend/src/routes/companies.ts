import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { CompaniesService } from '../modules/companies/companies.service';
import { CompanyDiscoveryService, FOCUS_PRESETS } from '../modules/companies/company-discovery.service';
import { HnDiscoveryService } from '../modules/companies/hn-discovery.service';
import { assertSafeUrl } from '../modules/crawler/fetcher';
import { validateCompanySource } from '../modules/crawler/source-validator';

const createCompanyBody = z.object({
  name:          z.string().min(1).max(200),
  careersUrl:    z.string().url().max(500),
  crawlStrategy: z.enum(['html', 'greenhouse', 'lever', 'ashby']).optional(),
  apiEndpoint:   z.string().max(200).optional(),
  industry:      z.string().max(100).optional(),
});

const validateBody = z.object({
  careersUrl:    z.string().url().max(500),
  crawlStrategy: z.enum(['html', 'greenhouse', 'lever', 'ashby']).optional(),
  apiEndpoint:   z.string().max(200).optional(),
  name:          z.string().max(200).optional(),
});

const suggestBody = z.object({
  context: z.string().max(500).optional(),
  focuses: z.array(z.string().max(50)).max(10).optional(),
});

export function companiesRoutes(companies: CompaniesService, discovery: CompanyDiscoveryService, hnDiscovery: HnDiscoveryService) {
  const app = new Hono();

  app.get('/', async (c) => {
    return c.json(await companies.findAll());
  });

  // Returns companies with consecutive crawl failures — used for health monitoring in the UI
  app.get('/health', async (c) => {
    return c.json(await companies.getAtRiskCompanies());
  });

  app.post('/', zValidator('json', createCompanyBody), async (c) => {
    const body = c.req.valid('json');
    try { assertSafeUrl(body.careersUrl); } catch (err: any) {
      throw new HTTPException(400, { message: err.message });
    }
    const company = await companies.upsert(body);
    return c.json(company, 201);
  });

  app.patch('/:id/toggle', async (c) => {
    return c.json(await companies.toggleActive(c.req.param('id')));
  });

  // Validate a company source before saving — dry-runs the ATS fetch and returns job count
  app.post('/validate', zValidator('json', validateBody), async (c) => {
    const body = c.req.valid('json');
    try { assertSafeUrl(body.careersUrl); } catch (err: any) {
      throw new HTTPException(400, { message: err.message });
    }
    const result = await validateCompanySource(body);
    return c.json(result);
  });

  // Returns the available focus presets for batch discovery
  app.get('/suggest/focuses', (c) => c.json(FOCUS_PRESETS));

  // Parse the latest HN "Who is Hiring" thread for matching remote companies
  app.post('/suggest/hn', async (c) => {
    try {
      const result = await hnDiscovery.fetch();
      return c.json(result);
    } catch (err: any) {
      throw new HTTPException(502, { message: `HN fetch failed: ${err.message}` });
    }
  });

  // AI-powered company discovery — single call or parallel batch if focuses[] provided
  app.post('/suggest', zValidator('json', suggestBody), async (c) => {
    if (!discovery.isEnabled()) {
      throw new HTTPException(503, { message: 'ANTHROPIC_API_KEY not configured — AI discovery unavailable' });
    }
    const { context, focuses } = c.req.valid('json');
    const suggestions = focuses?.length
      ? await discovery.suggestBatch(focuses, context)
      : await discovery.suggest(context);
    return c.json({ suggestions });
  });

  return app;
}
