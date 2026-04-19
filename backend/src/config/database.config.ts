/**
 * TypeORM DataSource for the migration CLI.
 * Used by: npm run migration:generate / migration:run / migration:revert
 *
 * Reads the same env vars as the app so you can run migrations against
 * any environment by setting DB_* before calling the script:
 *
 *   # Against local docker-compose (default):
 *   npm run migration:run
 *
 *   # Against production RDS:
 *   DB_HOST=your-rds.rds.amazonaws.com \
 *   DB_PASSWORD=secret \
 *   NODE_ENV=production \
 *   npm run migration:run
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { Job } from '../modules/jobs/job.entity';
import { Company } from '../modules/companies/company.entity';

// Load .env so the CLI works without manually exporting env vars
dotenv.config({ path: path.join(__dirname, '../../.env') });

const isProd = process.env.NODE_ENV === 'production';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: +(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'postgres',
  database: process.env.DB_NAME ?? 'job_agent',
  entities: [Job, Company],
  migrations: [path.join(__dirname, '../migrations/*.{ts,js}')],
  synchronize: false,
  ssl: isProd ? { rejectUnauthorized: true } : false,
  logging: !isProd,
});
