import 'reflect-metadata';
import 'dotenv/config';
import { serve } from '@hono/node-server';
import { AppDataSource } from './db';
import { createApp, buildServices } from './app';

async function main() {
  await AppDataSource.initialize();
  const services = buildServices(AppDataSource);
  const app      = createApp(services);
  const port     = parseInt(process.env.PORT ?? '3001');

  serve({ fetch: app.fetch, port }, () => {
    console.log(`🚀 Job Agent API running on http://localhost:${port}/api`);
    console.log(`   Press Ctrl+C to stop`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
