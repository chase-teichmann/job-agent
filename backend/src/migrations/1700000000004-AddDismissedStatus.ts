import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'dismissed' value to jobs_status_enum.
 * Dismissed jobs are hidden from Matches and All Jobs by default,
 * but preserved in the DB (not deleted) so the crawler doesn't re-surface them.
 */
export class AddDismissedStatus1700000000004 implements MigrationInterface {
  name = 'AddDismissedStatus1700000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TYPE "public"."jobs_status_enum"
        ADD VALUE IF NOT EXISTS 'dismissed'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres does not support removing enum values without recreating the type.
    // Set any dismissed jobs back to expired before rolling back.
    await queryRunner.query(`UPDATE "jobs" SET "status" = 'expired' WHERE "status" = 'dismissed'`);
    // Note: the enum value itself cannot be removed in Postgres without a full type recreation.
    // This migration is effectively irreversible in production.
  }
}
