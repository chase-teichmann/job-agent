import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';

interface RateLimitStore {
  count: number;
  resetAt: number;
}

/**
 * Simple in-memory rate limiter.
 * Effective within a single warm Lambda container. For multi-instance
 * rate limiting, use CloudFront or API Gateway throttling.
 */
export function rateLimit(maxRequests: number, windowMs: number) {
  const store = new Map<string, RateLimitStore>();

  return createMiddleware(async (c, next) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
    const now = Date.now();

    let entry = store.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(ip, entry);
    }

    entry.count++;

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(Math.max(0, maxRequests - entry.count)));
    c.header('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > maxRequests) {
      throw new HTTPException(429, { message: 'Too many requests' });
    }

    return next();
  });
}
