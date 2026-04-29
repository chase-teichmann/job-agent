import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ResumeService } from '../modules/resume/resume.service';

export function resumeRoutes(resume: ResumeService) {
  const app = new Hono();

  app.post('/upload', async (c) => {
    const body = await c.req.parseBody();
    const file = body['file'];

    if (!file || typeof file === 'string') throw new HTTPException(400, { message: 'No file provided' });
    if (file.size > 2 * 1024 * 1024) throw new HTTPException(400, { message: 'File too large (max 2MB)' });
    if (file.type !== 'text/plain' && !file.name.endsWith('.txt'))
      throw new HTTPException(400, { message: 'Only .txt files are accepted' });

    const text = await file.text();
    const signals = resume.extractSignals(text);
    resume.saveSignals(signals);

    const { rawText: _, ...safe } = signals;
    return c.json({ message: 'Resume uploaded successfully', signals: safe }, 201);
  });

  app.get('/signals', async (c) => {
    const signals = resume.loadSignals();
    if (!signals) return c.json({ signals: null });
    const { rawText: _, ...safe } = signals;
    return c.json({ signals: safe });
  });

  return app;
}
