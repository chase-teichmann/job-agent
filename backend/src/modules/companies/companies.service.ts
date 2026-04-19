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

  async disableAfterFailures(id: string, threshold = 5): Promise<void> {
    const company = await this.companyRepo.findOneByOrFail({ id });
    if (company.consecutiveFailures >= threshold) {
      await this.companyRepo.update(id, { active: false });
      console.warn(`[Companies] Disabled ${company.name} after ${threshold} consecutive failures`);
    }
  }
}
