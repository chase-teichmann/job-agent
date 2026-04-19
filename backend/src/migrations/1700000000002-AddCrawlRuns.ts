import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates the crawl_runs table for crawl history logging.
 */
export class AddCrawlRuns1700000000002 implements MigrationInterface {
  name = 'AddCrawlRuns1700000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "crawl_runs" (
        "id"             uuid NOT NULL DEFAULT uuid_generate_v4(),
        "startedAt"      TIMESTAMP,
        "finishedAt"     TIMESTAMP,
        "newJobs"        integer NOT NULL DEFAULT 0,
        "updated"        integer NOT NULL DEFAULT 0,
        "failed"         integer NOT NULL DEFAULT 0,
        "companiesTotal" integer NOT NULL DEFAULT 0,
        "perCompany"     jsonb,
        "createdAt"      TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_crawl_runs" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_crawl_runs_createdAt"
        ON "crawl_runs" ("createdAt" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "crawl_runs"`);
  }
}
