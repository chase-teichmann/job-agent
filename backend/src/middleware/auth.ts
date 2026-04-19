import { createMiddleware } from 'hono/factory';
import { timingSafeEqual } from 'crypto';

export const authMiddleware = createMiddleware(async (c, next) => {
  const apiKey = process.env.API_KEY;

  // No key set → open access (local dev default)
  if (!apiKey) return next();

  const provided = c.req.header('x-api-key') ?? '';
  if (!provided) {
    return c.json({ statusCode: 401, message: 'Missing x-api-key header' }, 401);
  }

  // Timing-safe compare to prevent enumeration attacks
  const a = Buffer.from(apiKey);
  const b = Buffer.from(provided);
  const match = a.length === b.length && timingSafeEqual(a, b);

  if (!match) {
    return c.json({ statusCode: 401, message: 'Invalid API key' }, 401);
  }

  return next();
});
