import axios from 'axios';
import type {
  Job, JobsResponse, StatsResponse, CrawlResult, CrawlerStatus,
  Company, JobFilters, ResumeSignals, CrawlRun, PipelineStage, CompanySuggestion,
  CompanyValidateResult, FocusPreset, HnDiscoveryResult,
} from '../../shared/types';

// ── Error extraction ──────────────────────────────────────────────────────────
// Reads the backend's structured { message } field out of Axios errors so
// the UI can display the actual server error instead of a generic network message.
export function apiErrorMessage(err: unknown, fallback = 'Request failed'): string {
  if (axios.isAxiosError(err)) {
    return (err.response?.data as { message?: string })?.message ?? err.message ?? fallback;
  }
  return (err as Error)?.message ?? fallback;
}

const api = axios.create({
  baseURL: '/api',
  headers: {
    ...(import.meta.env.VITE_API_KEY
      ? { 'x-api-key': import.meta.env.VITE_API_KEY }
      : {}),
  },
});

export const jobsApi = {
  getMatches: (filters: Pick<JobFilters, 'location' | 'minScore' | 'signal'> = {}) =>
    api.get<Job[]>('/jobs/matches', { params: filters }).then(r => r.data),
  getAll: (filters: JobFilters = {}) =>
    api.get<JobsResponse>('/jobs', { params: filters }).then(r => r.data),
  getPipeline: () =>
    api.get<Job[]>('/jobs/pipeline').then(r => r.data),
  getStats: () => api.get<StatsResponse>('/jobs/stats').then(r => r.data),
  getLocations: () => api.get<string[]>('/jobs/locations').then(r => r.data),
  markReviewed: (id: string) =>
    api.patch<Job>(`/jobs/${id}/reviewed`).then(r => r.data),
  dismiss: (id: string) =>
    api.patch<Job>(`/jobs/${id}/dismiss`).then(r => r.data),
  setPipeline: (id: string, stage: PipelineStage) =>
    api.patch<Job>(`/jobs/${id}/pipeline`, { stage }).then(r => r.data),
  setNotes: (id: string, notes: string) =>
    api.patch<Job>(`/jobs/${id}/notes`, { notes }).then(r => r.data),
  aiScore: (id: string) =>
    api.post<{ job?: Job; aiScore?: number; fit?: string; concerns?: string | null; skipped?: boolean; skipReason?: string }>(
      `/jobs/${id}/ai-score`,
    ).then(r => r.data),
};

export const companiesApi = {
  getAll: () => api.get<Company[]>('/companies').then(r => r.data),
  add: (data: { name: string; careersUrl: string; crawlStrategy?: string; apiEndpoint?: string }) =>
    api.post<Company>('/companies', data).then(r => r.data),
  toggle: (id: string) =>
    api.patch<Company>(`/companies/${id}/toggle`).then(r => r.data),
  suggest: (context?: string) =>
    api.post<{ suggestions: CompanySuggestion[] }>('/companies/suggest', { context }).then(r => r.data),
  suggestBatch: (focuses: string[], context?: string) =>
    api.post<{ suggestions: CompanySuggestion[] }>('/companies/suggest', { focuses, context }).then(r => r.data),
  getFocusPresets: () =>
    api.get<FocusPreset[]>('/companies/suggest/focuses').then(r => r.data),
  fromHn: () =>
    api.post<HnDiscoveryResult>('/companies/suggest/hn').then(r => r.data),
  validate: (data: { careersUrl: string; crawlStrategy?: string; apiEndpoint?: string; name?: string }) =>
    api.post<CompanyValidateResult>('/companies/validate', data).then(r => r.data),
  getHealth: () =>
    api.get<{ id: string; name: string; consecutiveFailures: number; careersUrl: string }[]>('/companies/health').then(r => r.data),
};

export const crawlerApi = {
  discover: () => api.post<CrawlResult>('/crawler/run', { mode: 'discovery' }).then(r => r.data),
  update:   () => api.post<CrawlResult>('/crawler/run', { mode: 'update' }).then(r => r.data),
  getStatus: () => api.get<CrawlerStatus>('/crawler/status').then(r => r.data),
  getRuns: (limit = 20) =>
    api.get<CrawlRun[]>('/crawler/runs', { params: { limit } }).then(r => r.data),
};

import type { ScorerConfig } from '../../shared/types';

export const scorerApi = {
  getConfig: () => api.get<ScorerConfig>('/scorer/config').then(r => r.data),
  saveConfig: (config: ScorerConfig) => api.put<ScorerConfig>('/scorer/config', config).then(r => r.data),
  rescore: () => api.post<{ updated: number; dismissed: number; threshold: number; durationMs: number }>('/scorer/rescore').then(r => r.data),
};

export const resumeApi = {
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<{ message: string; signals: ResumeSignals }>('/resume/upload', form).then(r => r.data);
  },
  getSignals: () => api.get<{ signals: ResumeSignals | null }>('/resume/signals').then(r => r.data),
};

// Note: digest endpoint (POST /digest/send) still exists on the backend
// but has no UI. Can be called directly: curl -X POST /api/digest/send
