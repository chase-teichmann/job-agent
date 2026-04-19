import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds pipeline tracking and notes to jobs.
 *
 * pipelineStage: enum column (none | interested | applied | interview | offer | rejected)
 * notes: free-text column for per-job notes
 *
 * In development, TypeORM synchronize:true applies this automatically.
 * In production, migrationsRun:true applies it on the next ECS startup.
 */
export class AddPipelineAndNotes1700000000001 implements MigrationInterface {
  name = 'AddPipelineAndNotes1700000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Create the enum type
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "public"."jobs_pipelinestage_enum"
          AS ENUM ('none', 'interested', 'applied', 'interview', 'offer', 'rejected');
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);

    // Add columns with safe defaults
    await queryRunner.query(`
      ALTER TABLE "jobs"
        ADD COLUMN IF NOT EXISTS "pipelineStage" "public"."jobs_pipelinestage_enum"
          NOT NULL DEFAULT 'none'
    `);

    await queryRunner.query(`
      ALTER TABLE "jobs"
        ADD COLUMN IF NOT EXISTS "notes" text
    `);

    // Index for pipeline queries (e.g. "show all interested jobs")
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_jobs_pipelineStage"
        ON "jobs" ("pipelineStage")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_jobs_pipelineStage"`);
    await queryRunner.query(`ALTER TABLE "jobs" DROP COLUMN IF EXISTS "notes"`);
    await queryRunner.query(`ALTER TABLE "jobs" DROP COLUMN IF EXISTS "pipelineStage"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "public"."jobs_pipelinestage_enum"`);
  }
}
