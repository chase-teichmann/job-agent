import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn,
} from 'typeorm';

@Entity('crawl_runs')
export class CrawlRun {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ nullable: true })
  startedAt: Date;

  @Column({ nullable: true })
  finishedAt: Date;

  @Column({ type: 'int', default: 0 })
  newJobs: number;

  @Column({ type: 'int', default: 0 })
  updated: number;

  @Column({ type: 'int', default: 0 })
  failed: number;

  @Column({ type: 'int', default: 0 })
  companiesTotal: number;

  /** Per-company breakdown: [{ name, newJobs, failed, durationMs }] */
  @Column({ type: 'jsonb', nullable: true })
  perCompany: Array<{
    name: string;
    newJobs: number;
    candidates: number;
    failed: boolean;
    error?: string;
  }>;

  @CreateDateColumn()
  createdAt: Date;
}
