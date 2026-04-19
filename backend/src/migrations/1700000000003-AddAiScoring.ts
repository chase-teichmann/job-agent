import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds AI scoring fields to jobs.
 *
 * aiScore:    nullable int (1–10), null until AI scores the job
 * aiAnalysis: nullable jsonb { fit: string, concerns: string | null }
 */
export class AddAiScoring1700000000003 implements MigrationInterface {
  name = 'AddAiScoring1700000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "jobs"
        ADD COLUMN IF NOT EXISTS "aiScore"    integer,
        ADD COLUMN IF NOT EXISTS "aiAnalysis" jsonb
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_jobs_aiScore"
        ON "jobs" ("aiScore" DESC NULLS LAST)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_jobs_aiScore"`);
    await queryRunner.query(`
      ALTER TABLE "jobs"
        DROP COLUMN IF EXISTS "aiScore",
        DROP COLUMN IF EXISTS "aiAnalysis"
    `);
  }
}
