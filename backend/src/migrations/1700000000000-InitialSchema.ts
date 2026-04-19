import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial migration — creates the full schema for a fresh production database.
 *
 * This runs automatically when the ECS init task executes:
 *   npm run migration:run:prod
 *
 * It is equivalent to what TypeORM's synchronize:true does in development,
 * but as an explicit, auditable SQL script that can be safely re-run
 * (all statements use IF NOT EXISTS).
 *
 * To generate a new migration after changing entities:
 *   npm run migration:generate -- src/migrations/DescribeYourChange
 */
export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── uuid extension — must be first, tables depend on uuid_generate_v4() ──
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    // ── job_status enum ───────────────────────────────────────────────────────
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "public"."jobs_status_enum" AS ENUM ('active', 'expired', 'unknown');
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);

    // ── companies ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "companies" (
        "id"                   uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"                 character varying NOT NULL,
        "careersUrl"           character varying NOT NULL,
        "crawlStrategy"        character varying,
        "apiEndpoint"          character varying,
        "active"               boolean NOT NULL DEFAULT true,
        "lastCrawled"          TIMESTAMP,
        "consecutiveFailures"  integer NOT NULL DEFAULT 0,
        "createdAt"            TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"            TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_companies_name" UNIQUE ("name"),
        CONSTRAINT "PK_companies" PRIMARY KEY ("id")
      )
    `);

    // ── jobs ──────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "jobs" (
        "id"              uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title"           character varying NOT NULL,
        "location"        character varying,
        "url"             character varying NOT NULL,
        "description"     text,
        "descriptionHash" character varying,
        "matchScore"      integer NOT NULL DEFAULT 0,
        "matchReasons"    jsonb,
        "postedAt"        TIMESTAMP,
        "status"          "public"."jobs_status_enum" NOT NULL DEFAULT 'active',
        "reviewed"        boolean NOT NULL DEFAULT false,
        "firstSeen"       TIMESTAMP,
        "lastChecked"     TIMESTAMP,
        "createdAt"       TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"       TIMESTAMP NOT NULL DEFAULT now(),
        "companyId"       uuid,
        CONSTRAINT "UQ_jobs_url" UNIQUE ("url"),
        CONSTRAINT "PK_jobs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_jobs_company"
          FOREIGN KEY ("companyId") REFERENCES "companies"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);

    // ── indexes ───────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_jobs_company_title_url"
        ON "jobs" ("companyId", "title", "url")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_jobs_status_reviewed_firstSeen"
        ON "jobs" ("status", "reviewed", "firstSeen")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_jobs_status_lastChecked"
        ON "jobs" ("status", "lastChecked")
    `);

    // ── full-text search GIN index (Postgres 12+ generated column) ───────────
    // This is the same index the seed script creates. Safe if already exists.
    await queryRunner.query(`
      ALTER TABLE jobs
        ADD COLUMN IF NOT EXISTS search_vector tsvector
          GENERATED ALWAYS AS (
            to_tsvector('english',
              coalesce(title, '') || ' ' || coalesce(description, ''))
          ) STORED
    `).catch(() => {
      // Postgres < 12 doesn't support generated columns — skip silently
    });

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_jobs_search_gin"
        ON "jobs" USING GIN(search_vector)
    `).catch(() => {});
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "jobs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "companies"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "public"."jobs_status_enum"`);
  }
}
