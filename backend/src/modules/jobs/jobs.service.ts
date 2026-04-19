import { Repository, LessThan } from 'typeorm';
import { Job, JobStatus, PipelineStage } from './job.entity';

export class JobsService {
  constructor(private readonly jobRepo: Repository<Job>) {}

  async getFreshMatches(filters: { minScore?: number; location?: string; signal?: string } = {}): Promise<Job[]> {
    const freshnessHours = parseInt(process.env.JOB_FRESHNESS_HOURS ?? '72');
    const globalMin      = parseInt(process.env.MIN_MATCH_SCORE ?? '5');
    const cutoff         = new Date(Date.now() - freshnessHours * 60 * 60 * 1000);
    const effectiveMin   = filters.minScore != null ? Math.max(globalMin, filters.minScore) : globalMin;

    const qb = this.jobRepo
      .createQueryBuilder('job')
      .leftJoinAndSelect('job.company', 'company')
      .where('job.status = :status', { status: JobStatus.ACTIVE })
      .andWhere('job.reviewed = false')
      .andWhere('job.firstSeen > :cutoff', { cutoff })
      .andWhere('job.matchScore >= :min', { min: effectiveMin });

    if (filters.location) qb.andWhere('job.location ILIKE :loc', { loc: `%${filters.location}%` });
    if (filters.signal)   qb.andWhere('job.matchReasons::text ILIKE :sig', { sig: `%${filters.signal}%` });

    return qb.orderBy('job.matchScore', 'DESC').addOrderBy('job.firstSeen', 'DESC').take(50).getMany();
  }

  async getAllJobs(filters: {
    page?: number; limit?: number; q?: string; status?: string;
    reviewed?: string; minScore?: string; location?: string; sort?: string; signal?: string;
  }): Promise<{ jobs: Job[]; total: number }> {
    const { page = 1, limit = 20, q, status, reviewed, minScore, location, sort, signal } = filters;
    const qb = this.jobRepo.createQueryBuilder('job').leftJoinAndSelect('job.company', 'company');

    if (!status || status === 'active')  qb.andWhere('job.status = :s', { s: JobStatus.ACTIVE });
    else if (status === 'expired')       qb.andWhere('job.status = :s', { s: JobStatus.EXPIRED });
    else if (status === 'dismissed')     qb.andWhere('job.status = :s', { s: JobStatus.DISMISSED });

    if (reviewed === 'true')  qb.andWhere('job.reviewed = true');
    if (reviewed === 'false') qb.andWhere('job.reviewed = false');
    if (minScore) qb.andWhere('job.matchScore >= :min', { min: +minScore });
    if (location) qb.andWhere('job.location ILIKE :loc', { loc: `%${location}%` });
    if (signal)   qb.andWhere('job.matchReasons::text ILIKE :sig', { sig: `%${signal}%` });
    if (q)        qb.andWhere('(job.title ILIKE :q OR company.name ILIKE :q OR job.description ILIKE :q)', { q: `%${q}%` });

    if (sort === 'score')        qb.orderBy('job.matchScore', 'DESC').addOrderBy('job.firstSeen', 'DESC');
    else if (sort === 'company') qb.orderBy('company.name', 'ASC').addOrderBy('job.matchScore', 'DESC');
    else                         qb.orderBy('job.firstSeen', 'DESC');

    const [jobs, total] = await qb.skip((page - 1) * limit).take(limit).getManyAndCount();
    return { jobs, total };
  }

  findById(id: string): Promise<Job> {
    return this.jobRepo.findOneByOrFail({ id });
  }

  async markReviewed(id: string): Promise<Job> {
    await this.jobRepo.update(id, { reviewed: true });
    return this.jobRepo.findOneByOrFail({ id });
  }

  async dismiss(id: string): Promise<Job> {
    await this.jobRepo.update(id, { status: JobStatus.DISMISSED });
    return this.jobRepo.findOneByOrFail({ id });
  }

  async setPipelineStage(id: string, stage: string): Promise<Job> {
    await this.jobRepo.update(id, { pipelineStage: stage as PipelineStage });
    return this.jobRepo.findOneByOrFail({ id });
  }

  async setNotes(id: string, notes: string): Promise<Job> {
    await this.jobRepo.update(id, { notes: notes || null });
    return this.jobRepo.findOneByOrFail({ id });
  }

  async setAiScore(id: string, aiScore: number, aiAnalysis: { fit: string; concerns: string | null }): Promise<Job> {
    await this.jobRepo.update(id, { aiScore, aiAnalysis });
    return this.jobRepo.findOneByOrFail({ id });
  }

  getPipeline(): Promise<Job[]> {
    return this.jobRepo
      .createQueryBuilder('job')
      .leftJoinAndSelect('job.company', 'company')
      .where("job.pipelineStage != 'none'")
      .andWhere('job.status != :dismissed', { dismissed: JobStatus.DISMISSED })
      .orderBy('job.pipelineStage', 'ASC')
      .addOrderBy('job.matchScore', 'DESC')
      .take(200)
      .getMany();
  }

  async upsertJob(data: Partial<Job> & {
    url: string;
    aiScore?: number | null;
    aiAnalysis?: { fit: string; concerns: string | null } | null;
  }): Promise<{ job: Job; isNew: boolean }> {
    const existing = await this.jobRepo.findOne({ where: { url: data.url } });
    if (existing) {
      const changed = data.descriptionHash && existing.descriptionHash !== data.descriptionHash;
      await this.jobRepo.update(existing.id, {
        lastChecked: new Date(),
        status: data.status ?? JobStatus.ACTIVE,
        ...(data.aiScore != null ? { aiScore: data.aiScore, aiAnalysis: data.aiAnalysis ?? null } : {}),
        ...(changed ? { description: data.description, descriptionHash: data.descriptionHash, matchScore: data.matchScore, matchReasons: data.matchReasons } : {}),
      });
      return { job: await this.jobRepo.findOneByOrFail({ id: existing.id }), isNew: false };
    }
    const job = this.jobRepo.create({ ...data, firstSeen: new Date(), lastChecked: new Date(), status: JobStatus.ACTIVE });
    return { job: await this.jobRepo.save(job), isNew: true };
  }

  async markExpired(url: string): Promise<void> {
    await this.jobRepo.update({ url }, { status: JobStatus.EXPIRED });
  }

  getStaleJobs(): Promise<Job[]> {
    const staleDays = parseInt(process.env.JOB_STALE_DAYS ?? '14');
    const cutoff = new Date(Date.now() - staleDays * 24 * 60 * 60 * 1000);
    return this.jobRepo.find({ where: { status: JobStatus.ACTIVE, lastChecked: LessThan(cutoff) } });
  }

  async getStats(): Promise<Record<string, number>> {
    const [total, active, unreviewed, expired, dismissed] = await Promise.all([
      this.jobRepo.count(),
      this.jobRepo.count({ where: { status: JobStatus.ACTIVE } }),
      this.jobRepo.count({ where: { reviewed: false, status: JobStatus.ACTIVE } }),
      this.jobRepo.count({ where: { status: JobStatus.EXPIRED } }),
      this.jobRepo.count({ where: { status: JobStatus.DISMISSED } }),
    ]);
    return { total, active, unreviewed, expired, dismissed };
  }

  async getLocations(): Promise<string[]> {
    const rows = await this.jobRepo
      .createQueryBuilder('job')
      .select('job.location', 'location')
      .where('job.status = :s', { s: JobStatus.ACTIVE })
      .andWhere("job.location != 'Unknown'")
      .andWhere("job.location != 'See listing'")
      .andWhere('job.location IS NOT NULL')
      .groupBy('job.location')
      .orderBy('job.location', 'ASC')
      .getRawMany<{ location: string }>();
    return rows.map(r => r.location);
  }
}
