import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as path from 'path';
import { Job } from './modules/jobs/job.entity';
import { Company } from './modules/companies/company.entity';
import { CrawlRun } from './modules/crawler/crawl-run.entity';

const isProd = process.env.NODE_ENV === 'production';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host:     process.env.DB_HOST     ?? 'localhost',
  port:     parseInt(process.env.DB_PORT ?? '5432'),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'postgres',
  database: process.env.DB_NAME     ?? 'job_agent',
  entities: [Job, Company, CrawlRun],
  migrations: [path.join(__dirname, 'migrations', '*.{ts,js}')],
  migrationsRun: isProd,
  synchronize: !isProd,
  logging: isProd ? ['error', 'migration'] : ['error'],
  ssl: isProd ? { rejectUnauthorized: true } : false,
});

let initialized = false;

export async function getDataSource(): Promise<DataSource> {
  if (!initialized) {
    await AppDataSource.initialize();
    initialized = true;
  }
  return AppDataSource;
}
