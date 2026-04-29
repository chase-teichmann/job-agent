import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';

function errorBody(statusCode: number, message: string, path: string) {
  return { statusCode, message, timestamp: new Date().toISOString(), path };
}

export const errorHandler: ErrorHandler = (err, c) => {
  const path = new URL(c.req.url).pathname;

  if (err instanceof HTTPException) {
    return c.json(errorBody(err.status, err.message, path), err.status);
  }

  // Hono wraps zod-validator failures as a generic Error with a ZodError cause
  const cause = (err as any)?.cause;
  if (err instanceof ZodError || cause instanceof ZodError) {
    const zodErr: ZodError = err instanceof ZodError ? err : (cause as ZodError);
    const message = zodErr.errors
      .map(e => `${e.path.join('.')}: ${e.message}`)
      .join('; ');
    return c.json(errorBody(400, `Validation error — ${message}`, path), 400);
  }

  // TypeORM not-found errors surface as EntityNotFoundError
  if ((err as any)?.name === 'EntityNotFoundError') {
    return c.json(errorBody(404, 'Resource not found', path), 404);
  }

  // Generic/unexpected error — hide internals from client
  console.error('[Unhandled error]', err);
  return c.json(errorBody(500, 'Internal server error', path), 500);
};
