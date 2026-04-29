/**
 * Seed script: loads initial company list into the DB.
 * Run with: npm run seed
 *
 * Companies are annotated with their ATS so the crawler uses the right strategy.
 * Greenhouse/Lever slugs are pre-filled; HTML-only companies use their careers URL directly.
 */

import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Company } from '../modules/companies/company.entity';
import { Job } from '../modules/jobs/job.entity';
import * as dotenv from 'dotenv';
dotenv.config();

const TARGET_COMPANIES = [
  // ─── Greenhouse (fastest, structured API) ───────────────────────────────
  { name: 'Stripe',        careersUrl: 'https://stripe.com/jobs',             crawlStrategy: 'greenhouse', apiEndpoint: 'stripe' },
  { name: 'Linear',        careersUrl: 'https://linear.app/careers',          crawlStrategy: 'greenhouse', apiEndpoint: 'linear' },
  { name: 'Notion',        careersUrl: 'https://www.notion.so/careers',       crawlStrategy: 'greenhouse', apiEndpoint: 'notion' },
  { name: 'Figma',         careersUrl: 'https://www.figma.com/careers',       crawlStrategy: 'greenhouse', apiEndpoint: 'figma' },
  { name: 'Vercel',        careersUrl: 'https://vercel.com/careers',          crawlStrategy: 'greenhouse', apiEndpoint: 'vercel' },
  { name: 'Retool',        careersUrl: 'https://retool.com/careers',          crawlStrategy: 'greenhouse', apiEndpoint: 'retool' },
  { name: 'Brex',          careersUrl: 'https://brex.com/careers',            crawlStrategy: 'greenhouse', apiEndpoint: 'brex' },
  { name: 'Ramp',          careersUrl: 'https://ramp.com/careers',            crawlStrategy: 'greenhouse', apiEndpoint: 'ramp' },
  { name: 'Plaid',         careersUrl: 'https://plaid.com/careers',           crawlStrategy: 'greenhouse', apiEndpoint: 'plaid' },
  { name: 'Gusto',         careersUrl: 'https://gusto.com/about/careers',     crawlStrategy: 'greenhouse', apiEndpoint: 'gusto' },
  { name: 'Airbnb',        careersUrl: 'https://careers.airbnb.com',          crawlStrategy: 'greenhouse', apiEndpoint: 'airbnb' },
  { name: 'Mercury',       careersUrl: 'https://mercury.com/careers',         crawlStrategy: 'greenhouse', apiEndpoint: 'mercury' },
  { name: 'Miro',          careersUrl: 'https://miro.com/careers',            crawlStrategy: 'greenhouse', apiEndpoint: 'miro' },
  { name: 'Intercom',      careersUrl: 'https://www.intercom.com/careers',    crawlStrategy: 'greenhouse', apiEndpoint: 'intercom' },
  { name: 'Webflow',       careersUrl: 'https://webflow.com/careers',         crawlStrategy: 'greenhouse', apiEndpoint: 'webflow' },
  { name: 'Amplitude',     careersUrl: 'https://amplitude.com/careers',       crawlStrategy: 'greenhouse', apiEndpoint: 'amplitude' },
  { name: 'Mixpanel',      careersUrl: 'https://mixpanel.com/careers',        crawlStrategy: 'greenhouse', apiEndpoint: 'mixpanel' },
  { name: 'Segment',       careersUrl: 'https://segment.com/careers',         crawlStrategy: 'greenhouse', apiEndpoint: 'segment' },
  { name: 'Cloudflare',    careersUrl: 'https://www.cloudflare.com/careers',  crawlStrategy: 'greenhouse', apiEndpoint: 'cloudflare' },
  { name: 'PlanetScale',   careersUrl: 'https://planetscale.com/careers',     crawlStrategy: 'greenhouse', apiEndpoint: 'planetscale' },

  // ─── Lever ──────────────────────────────────────────────────────────────
  { name: 'Loom',          careersUrl: 'https://www.loom.com/careers',        crawlStrategy: 'lever', apiEndpoint: 'loom' },
  { name: 'Airtable',      careersUrl: 'https://airtable.com/careers',        crawlStrategy: 'lever', apiEndpoint: 'airtable' },
  { name: 'Superhuman',    careersUrl: 'https://superhuman.com/careers',      crawlStrategy: 'lever', apiEndpoint: 'superhuman' },
  { name: 'Scale AI',      careersUrl: 'https://scale.com/careers',           crawlStrategy: 'lever', apiEndpoint: 'scaleai' },
  { name: 'Vanta',         careersUrl: 'https://www.vanta.com/careers',       crawlStrategy: 'lever', apiEndpoint: 'vanta' },
  { name: 'Lattice',       careersUrl: 'https://lattice.com/careers',         crawlStrategy: 'lever', apiEndpoint: 'lattice' },
  { name: 'Front',         careersUrl: 'https://front.com/careers',           crawlStrategy: 'lever', apiEndpoint: 'front' },
  { name: 'Coda',          careersUrl: 'https://coda.io/careers',             crawlStrategy: 'lever', apiEndpoint: 'coda' },

  // ─── HTML crawl ─────────────────────────────────────────────────────────
  { name: 'Supabase',      careersUrl: 'https://supabase.com/careers',        crawlStrategy: 'html' },
  { name: 'Railway',       careersUrl: 'https://railway.app/careers',         crawlStrategy: 'html' },
  { name: 'PrismaHQ',      careersUrl: 'https://www.prisma.io/jobs',          crawlStrategy: 'html' },
  { name: 'Turso',         careersUrl: 'https://turso.tech/careers',          crawlStrategy: 'html' },
  { name: 'Fly.io',        careersUrl: 'https://fly.io/jobs',                 crawlStrategy: 'html' },
  { name: 'Render',        careersUrl: 'https://render.com/careers',          crawlStrategy: 'html' },
  { name: 'Neon',          careersUrl: 'https://neon.tech/careers',           crawlStrategy: 'html' },
  { name: 'Val Town',      careersUrl: 'https://val.town/careers',            crawlStrategy: 'html' },
  { name: 'Resend',        careersUrl: 'https://resend.com/careers',          crawlStrategy: 'html' },
  { name: 'Inngest',       careersUrl: 'https://www.inngest.com/careers',     crawlStrategy: 'html' },
  { name: 'Trigger.dev',   careersUrl: 'https://trigger.dev/jobs',            crawlStrategy: 'html' },
  { name: 'Sanity',        careersUrl: 'https://www.sanity.io/careers',       crawlStrategy: 'html' },
  { name: 'Contentful',    careersUrl: 'https://www.contentful.com/careers',  crawlStrategy: 'html' },
  { name: 'Hasura',        careersUrl: 'https://hasura.io/careers',           crawlStrategy: 'html' },
  { name: 'PostHog',       careersUrl: 'https://posthog.com/careers',         crawlStrategy: 'html' },
  { name: 'Descript',      careersUrl: 'https://www.descript.com/careers',    crawlStrategy: 'html' },
  { name: 'Hex',           careersUrl: 'https://hex.tech/company/careers',    crawlStrategy: 'html' },
  { name: 'Baseten',       careersUrl: 'https://www.baseten.co/careers',      crawlStrategy: 'html' },
  { name: 'Modal',         careersUrl: 'https://modal.com/careers',           crawlStrategy: 'html' },
  { name: 'Temporal',      careersUrl: 'https://temporal.io/careers',         crawlStrategy: 'html' },
  { name: 'Replit',        careersUrl: 'https://replit.com/site/careers',     crawlStrategy: 'html' },
  { name: 'Clerk',         careersUrl: 'https://clerk.com/careers',           crawlStrategy: 'html' },
  { name: 'WorkOS',        careersUrl: 'https://workos.com/careers',          crawlStrategy: 'html' },
  { name: 'Stytch',        careersUrl: 'https://stytch.com/careers',          crawlStrategy: 'html' },
  { name: 'Tinybird',      careersUrl: 'https://www.tinybird.co/careers',     crawlStrategy: 'html' },
  { name: 'Grafbase',      careersUrl: 'https://grafbase.com/careers',        crawlStrategy: 'html' },
  { name: 'Speakeasy',     careersUrl: 'https://www.speakeasyapi.dev/careers',crawlStrategy: 'html' },
  { name: 'Zuplo',         careersUrl: 'https://zuplo.com/careers',           crawlStrategy: 'html' },
  { name: 'Unkey',         careersUrl: 'https://unkey.dev/careers',           crawlStrategy: 'html' },
  { name: 'Encore',        careersUrl: 'https://encore.dev/careers',          crawlStrategy: 'html' },
  { name: 'SST',           careersUrl: 'https://sst.dev/careers',             crawlStrategy: 'html' },
];

async function seed() {
  const ds = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST ?? 'localhost',
    port: +(process.env.DB_PORT ?? 5432),
    username: process.env.DB_USERNAME ?? 'postgres',
    password: process.env.DB_PASSWORD ?? 'postgres',
    database: process.env.DB_NAME ?? 'job_agent',
    entities: [Company, Job],
    synchronize: false,  // Managed manually below
  });

  await ds.initialize();

  // TypeORM needs typeorm_metadata to track GENERATED columns (like search_vector).
  // It doesn't auto-create this table on fresh DBs when no entity has GENERATED columns.
  // We create it first so synchronize() can run cleanly whether this is a fresh DB or
  // a DB that already has the search_vector column from a prior seed run.
  await ds.query(`
    CREATE TABLE IF NOT EXISTS "typeorm_metadata" (
      "type"     varchar NOT NULL,
      "database" varchar,
      "schema"   varchar,
      "table"    varchar,
      "name"     varchar NOT NULL,
      "value"    text
    )
  `);

  await ds.synchronize();
  const repo = ds.getRepository(Company);

  let created = 0;
  let skipped = 0;

  for (const c of TARGET_COMPANIES) {
    const exists = await repo.findOne({ where: { name: c.name } });
    if (exists) { skipped++; continue; }
    await repo.save(repo.create(c));
    created++;
  }

  console.log(`✅ Seed complete: ${created} created, ${skipped} already existed`);

  // ── Full-text search index ────────────────────────────────────────────────
  // Creates a GIN index on a generated tsvector for fast full-text search.
  // Safe to run multiple times — uses IF NOT EXISTS.
  try {
    await ds.query(`
      ALTER TABLE jobs
        ADD COLUMN IF NOT EXISTS search_vector tsvector
          GENERATED ALWAYS AS (
            to_tsvector('english',
              coalesce(title, '') || ' ' || coalesce(description, ''))
          ) STORED;
    `);
    await ds.query(`
      CREATE INDEX IF NOT EXISTS jobs_search_gin
        ON jobs USING GIN(search_vector);
    `);
    console.log('✅ Full-text GIN index ready');
  } catch (err: any) {
    // Generated columns require Postgres 12+. Log and continue — ILIKE fallback still works.
    console.warn('⚠  Could not create GIN index (Postgres 12+ required):', err.message);
  }

  await ds.destroy();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
