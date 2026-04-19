export type PipelineStage = 'none' | 'interested' | 'applied' | 'interview' | 'offer' | 'rejected';

export interface JobFilters {
  page?: number;
  limit?: number;
  q?: string;
  status?: 'active' | 'expired' | 'dismissed' | 'all';
  reviewed?: 'true' | 'false' | 'all';
  minScore?: number;
  location?: string;
  sort?: 'date' | 'score' | 'company';
  signal?: string;
}

export type JobStatus = 'active' | 'expired' | 'unknown' | 'dismissed';

export interface Job {
  id: string;
  title: string;
  url: string;
  location: string;
  description: string;
  matchScore: number;
  matchReasons: string[];
  aiScore: number | null;
  aiAnalysis: { fit: string; concerns: string | null } | null;
  status: JobStatus;
  reviewed: boolean;
  pipelineStage: PipelineStage;
  notes: string | null;
  firstSeen: string;
  lastChecked: string;
  postedAt: string | null;
  company: Company;
}

export interface CrawlRun {
  id: string;
  startedAt: string | null;
  finishedAt: string | null;
  newJobs: number;
  updated: number;
  failed: number;
  companiesTotal: number;
  perCompany: Array<{
    name: string;
    newJobs: number;
    candidates: number;
    failed: boolean;
    error?: string;
  }> | null;
  createdAt: string;
}

export interface Company {
  id: string;
  name: string;
  careersUrl: string;
  crawlStrategy: string;
  apiEndpoint: string | null;
  active: boolean;
  lastCrawled: string | null;
  consecutiveFailures: number;
}

export interface JobsResponse {
  jobs: Job[];
  total: number;
}

export interface StatsResponse {
  total: number;
  active: number;
  unreviewed: number;
  expired: number;
  dismissed: number;
}

export interface CrawlResult {
  newJobs: number;
  updated: number;
  failed: number;
  aiScored: number;
  runId: string;
}

export interface ResumeSignals {
  techStack: string[];
  seniorityLevel: string;
  yearsExperience: number | null;
  extractedAt: string;
  rawText: string;
}

export interface CrawlerStatus {
  isRunning: boolean;
  aiEnabled: boolean;
}

export interface SignalConfig {
  pattern: string;
  score: number;
  label: string;
  enabled: boolean;
}

export interface DisqualifierConfig {
  pattern: string;
  label: string;
  enabled: boolean;
}

export interface ScorerConfig {
  signals: SignalConfig[];
  disqualifiers: DisqualifierConfig[];
  updatedAt: string;
}
