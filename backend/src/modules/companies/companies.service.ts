import { Repository } from 'typeorm';
import { Company } from './company.entity';

export class CompaniesService {
  constructor(private readonly companyRepo: Repository<Company>) {}

  findAll(): Promise<Company[]> {
    return this.companyRepo.find({ order: { name: 'ASC' } });
  }

  findActive(): Promise<Company[]> {
    return this.companyRepo.find({ where: { active: true }, order: { lastCrawled: 'ASC' } });
  }

  async upsert(data: Partial<Company> & { name: string; careersUrl: string }): Promise<Company> {
    const existing = await this.companyRepo.findOne({ where: { name: data.name } });
    if (existing) {
      await this.companyRepo.update(existing.id, data);
      return this.companyRepo.findOneByOrFail({ id: existing.id });
    }
    return this.companyRepo.save(this.companyRepo.create(data));
  }

  async toggleActive(id: string): Promise<Company> {
    const company = await this.companyRepo.findOneByOrFail({ id });
    await this.companyRepo.update(id, { active: !company.active });
    return this.companyRepo.findOneByOrFail({ id });
  }

  async recordCrawl(id: string, failed = false): Promise<void> {
    if (failed) {
      await this.companyRepo.increment({ id }, 'consecutiveFailures', 1);
    } else {
      await this.companyRepo.update(id, { lastCrawled: new Date(), consecutiveFailures: 0 });
    }
  }

  async disableCompany(id: string): Promise<void> {
    const company = await this.companyRepo.findOneByOrFail({ id });
    if (!company.active) return; // already disabled
    await this.companyRepo.update(id, { active: false });
    console.log(`[Companies] Auto-disabled "${company.name}" after repeated job dismissals`);
  }

  async disableAfterFailures(id: string, threshold = 5): Promise<void> {
    const company = await this.companyRepo.findOneByOrFail({ id });
    const { consecutiveFailures: f, name } = company;

    if (f >= threshold) {
      await this.companyRepo.update(id, { active: false });
      console.warn(`[Companies] ⛔ Auto-disabled "${name}" after ${threshold} consecutive crawl failures`);
    } else if (f === threshold - 1) {
      // One failure away from auto-disable — surface as a prominent warning
      console.warn(`[Companies] ⚠️  "${name}" has ${f} consecutive failures — will be disabled on next failure`);
    } else if (f >= 2) {
      console.warn(`[Companies] ⚠️  "${name}" has ${f} consecutive failures`);
    }
  }

  /** Returns companies with 1+ consecutive failures, sorted by failure count descending */
  async getAtRiskCompanies(): Promise<{ id: string; name: string; consecutiveFailures: number; careersUrl: string }[]> {
    const companies = await this.companyRepo
      .createQueryBuilder('company')
      .select(['company.id', 'company.name', 'company.consecutiveFailures', 'company.careersUrl'])
      .where('company.consecutiveFailures > 0')
      .andWhere('company.active = true')
      .orderBy('company.consecutiveFailures', 'DESC')
      .getMany();

    return companies.map(c => ({
      id: c.id,
      name: c.name,
      consecutiveFailures: c.consecutiveFailures,
      careersUrl: c.careersUrl,
    }));
  }
}
