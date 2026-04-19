import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, OneToMany,
} from 'typeorm';
import { Job } from '../jobs/job.entity';

@Entity('companies')
export class Company {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  name: string;

  @Column()
  careersUrl: string; // e.g. https://stripe.com/jobs

  @Column({ nullable: true })
  crawlStrategy: string; // 'html' | 'json-api' | 'lever' | 'greenhouse' | 'ashby'

  @Column({ nullable: true })
  apiEndpoint: string; // for ATS APIs (Lever, Greenhouse, Ashby)

  @Column({ default: true })
  active: boolean;

  @Column({ nullable: true })
  lastCrawled: Date;

  @Column({ type: 'int', default: 0 })
  consecutiveFailures: number;

  @OneToMany(() => Job, (job) => job.company)
  jobs: Job[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
