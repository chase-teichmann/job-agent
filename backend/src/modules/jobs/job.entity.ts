import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn,
  UpdateDateColumn, ManyToOne, Index,
} from 'typeorm';
import { Company } from '../companies/company.entity';

export enum JobStatus {
  ACTIVE    = 'active',
  EXPIRED   = 'expired',
  UNKNOWN   = 'unknown',
  DISMISSED = 'dismissed', // user explicitly marked "not interested"
}

export enum PipelineStage {
  NONE       = 'none',        // default — not yet actioned
  INTERESTED = 'interested',  // flagged as worth applying
  APPLIED    = 'applied',
  INTERVIEW  = 'interview',
  OFFER      = 'offer',
  REJECTED   = 'rejected',
}

@Entity('jobs')
@Index(['company', 'title', 'url'], { unique: true })
export class Job {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Company, (company) => company.jobs, { eager: true })
  company: Company;

  @Column()
  title: string;

  @Column({ nullable: true })
  location: string;

  @Column({ unique: true })
  url: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ nullable: true })
  descriptionHash: string;

  @Column({ type: 'int', default: 0 })
  matchScore: number;

  @Column({ type: 'jsonb', nullable: true })
  matchReasons: string[];

  @Column({ nullable: true })
  postedAt: Date;

  @Column({ type: 'enum', enum: JobStatus, default: JobStatus.ACTIVE })
  status: JobStatus;

  @Column({ default: false })
  reviewed: boolean;

  // ── New fields ──────────────────────────────────────────────────────────────

  /** Pipeline tracking: none → interested → applied → interview → offer / rejected */
  @Column({ type: 'enum', enum: PipelineStage, default: PipelineStage.NONE })
  pipelineStage: PipelineStage;

  /** Extracted salary range, e.g. "$120k – $160k" or "£80,000 – £100,000" */
  @Column({ type: 'varchar', nullable: true })
  salary: string | null;

  /** Free-text notes per job — e.g. "emailed recruiter 5/2", "waiting on response" */
  @Column({ type: 'text', nullable: true })
  notes: string | null;

  /** Timestamp of the most recent pipeline stage change — used to show "applied 3 days ago" */
  @Column({ type: 'timestamptz', nullable: true })
  stageChangedAt: Date | null;

  /** AI-generated score (1–10). Null if AI scoring not configured or not yet run. */
  @Column({ type: 'int', nullable: true })
  aiScore: number | null;

  /** AI-generated fit summary and concerns. Stored as JSON {fit, concerns}. */
  @Column({ type: 'jsonb', nullable: true })
  aiAnalysis: { fit: string; concerns: string | null } | null;

  // ── Timestamps ──────────────────────────────────────────────────────────────

  @Column({ nullable: true })
  firstSeen: Date;

  @Column({ nullable: true })
  lastChecked: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
