import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return c.json(
      {
        statusCode: err.status,
        message: err.message,
        timestamp: new Date().toISOString(),
        path: new URL(c.req.url).pathname,
      },
      err.status,
    );
  }

  // Generic/unexpected error — hide internal details from client
  console.error('[Unhandled error]', err);
  return c.json(
    {
      statusCode: 500,
      message: 'Internal server error',
      timestamp: new Date().toISOString(),
      path: new URL(c.req.url).pathname,
    },
    500,
  );
};
