import { useState, useRef, useEffect, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { jobsApi, crawlerApi, companiesApi, resumeApi, scorerApi, apiErrorMessage } from './api';
import type { Job, Company, PipelineStage, CrawlRun, ScorerConfig, SignalConfig, DisqualifierConfig, CompanySuggestion, CompanyValidateResult, FocusPreset, HnDiscoveryResult } from '../../shared/types';

type Tab = 'matches' | 'pipeline' | 'all' | 'history' | 'scorer' | 'companies' | 'resume';

// ─── Helpers ─────────────────────────────────────────────────────────────────
function scoreColor(s: number) {
  if (s >= 9) return 'var(--red)';
  if (s >= 6) return 'var(--tangerine-dark, #e8916d)';
  return 'var(--muted)';
}
function scoreBadgeClass(s: number) {
  if (s >= 9) return 'score-high';
  if (s >= 6) return 'score-mid';
  return 'score-low';
}
// Avatar: deterministic color from company name initial
const AVATAR_COLORS = ['#e54b4b','#ffa987','#e8916d','#c084fc','#60a5fa','#4ade80','#f59e0b'];
function companyAvatar(name: string) {
  const color = AVATAR_COLORS[(name.charCodeAt(0) ?? 0) % AVATAR_COLORS.length];
  return { letter: (name[0] ?? '?').toUpperCase(), color };
}
function timeAgo(d: string | null) {
  if (!d) return '—';
  const h = Math.floor((Date.now() - new Date(d).getTime()) / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const PIPELINE_LABELS: Record<PipelineStage, string> = {
  none:       '—',
  interested: '★ Interested',
  applied:    '✉ Applied',
  interview:  '◎ Interview',
  offer:      '✓ Offer',
  rejected:   '✕ Rejected',
};
const PIPELINE_COLORS: Record<PipelineStage, string> = {
  none:       'var(--muted)',
  interested: 'var(--gold)',
  applied:    'var(--blue)',
  interview:  '#a78bfa',
  offer:      'var(--green)',
  rejected:   'var(--red)',
};

// ─── Root ─────────────────────────────────────────────────────────────────────
export default function App() {
  const [tab, setTab] = useState<Tab>('matches');
  const qc = useQueryClient();

  // ── Dark mode ──────────────────────────────────────────────────────────────
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const stored = localStorage.getItem('theme') as 'light' | 'dark' | null;
    if (stored) return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => setTheme(t => t === 'dark' ? 'light' : 'dark'), []);

  const { data: stats } = useQuery('stats', jobsApi.getStats, {
    refetchInterval: 30_000,
    retry: false, // backend not up yet — don't hammer with retries
  });
  const { data: crawlerStatus } = useQuery('crawler-status', crawlerApi.getStatus, {
    refetchInterval: 30_000,
    retry: false, // polls every 5s anyway — retries just add noise during startup
  });
  const discoverCrawl = useMutation(crawlerApi.discover, {
    onSuccess: () => { setTimeout(() => qc.invalidateQueries(), 3000); },
  });
  const updateCrawl = useMutation(crawlerApi.update, {
    onSuccess: () => { setTimeout(() => qc.invalidateQueries(), 3000); },
  });
  const crawlBusy = crawlerStatus?.isRunning || discoverCrawl.isLoading || updateCrawl.isLoading;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'matches',  label: 'Matches',  count: stats?.unreviewed },
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'all',      label: 'All Jobs', count: stats?.total },
    { id: 'history',  label: 'History' },
    { id: 'scorer',   label: 'Scorer' },
    { id: 'companies',label: 'Sources' },
    { id: 'resume',   label: 'Resume' },
  ];

  return (
    <div className="app">
      <div className="noise" />
      <header className="header">
        <div className="header-left">
          <div className="wordmark">
            <span className="wm-icon">◈</span>
            <span className="wm-text">SIGNAL</span>
          </div>
          <span className="wm-sub">job discovery agent</span>
        </div>
        <div className="header-stats">
          {stats && <>
            <div className="stat">
              <span className="stat-val hi">{stats.unreviewed}</span>
              <span className="stat-lbl">unreviewed</span>
            </div>
            <div className="stat-divider" />
            <div className="stat">
              <span className="stat-val">{stats.active}</span>
              <span className="stat-lbl">active</span>
            </div>
            <div className="stat-divider" />
            <div className="stat">
              <span className="stat-val">{stats.total}</span>
              <span className="stat-lbl">total</span>
            </div>
            {stats.applied > 0 && <>
              <div className="stat-divider" />
              <div className="stat">
                <span className="stat-val" style={{ color: 'var(--green)' }}>{stats.applied}</span>
                <span className="stat-lbl">applied</span>
              </div>
            </>}
            {stats.dismissed > 0 && <>
              <div className="stat-divider" />
              <div className="stat">
                <span className="stat-val muted">{stats.dismissed}</span>
                <span className="stat-lbl">dismissed</span>
              </div>
            </>}
          </>}
        </div>
        <div className="header-actions">
          {crawlerStatus?.aiEnabled && (
            <span className="ai-badge-header" title="AI scoring active">🤖 AI</span>
          )}
          <button
            className="btn theme-toggle"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? '☀' : '◑'}
          </button>
          <button
            className={`btn ghost sm ${updateCrawl.isLoading ? 'is-running' : ''}`}
            onClick={() => updateCrawl.mutate()}
            disabled={crawlBusy}
            title="Rescore existing jobs — dismiss anything that no longer qualifies"
          >
            <span className={`pulse-dot ${updateCrawl.isLoading ? 'on' : ''}`} />
            {updateCrawl.isLoading ? 'updating…' : '↻ update'}
          </button>
          <button
            className={`btn primary ${discoverCrawl.isLoading || crawlerStatus?.isRunning ? 'is-running' : ''}`}
            onClick={() => discoverCrawl.mutate()}
            disabled={crawlBusy}
            title="Crawl all sources for brand-new job listings"
          >
            <span className={`pulse-dot ${discoverCrawl.isLoading || crawlerStatus?.isRunning ? 'on' : ''}`} />
            {discoverCrawl.isLoading || crawlerStatus?.isRunning ? 'discovering…' : '⊕ discover'}
          </button>
        </div>
      </header>

      {discoverCrawl.data && (
        <div className="flash green">
          ✓ Discovery done — <b>{discoverCrawl.data.newJobs}</b> new · <b>{discoverCrawl.data.updated}</b> updated · <b>{discoverCrawl.data.failed}</b> failed
          {(discoverCrawl.data.aiScored ?? 0) > 0 && <> · <b>{discoverCrawl.data.aiScored}</b> AI-scored</>}
        </div>
      )}
      {discoverCrawl.isError && (
        <div className="flash red">
          ✗ Discovery failed — {apiErrorMessage(discoverCrawl.error, 'check the backend is running')}
        </div>
      )}
      {updateCrawl.data && (
        <div className="flash green">
          ✓ Update done — <b>{updateCrawl.data.updated}</b> rescored · <b>{updateCrawl.data.dismissed ?? 0}</b> auto-dismissed
        </div>
      )}
      {updateCrawl.isError && (
        <div className="flash red">
          ✗ Update failed — {apiErrorMessage(updateCrawl.error, 'check the backend is running')}
        </div>
      )}

      <nav className="tabbar">
        {tabs.map(t => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
            {t.count != null && <span className="tab-badge">{t.count}</span>}
          </button>
        ))}
      </nav>

      <main className="content">
        {tab === 'matches'   && <MatchesTab />}
        {tab === 'pipeline'  && <PipelineTab />}
        {tab === 'all'       && <AllJobsTab />}
        {tab === 'history'   && <HistoryTab />}
        {tab === 'scorer'    && <ScorerTab />}
        {tab === 'companies' && <CompaniesTab />}
        {tab === 'resume'    && <ResumeTab />}
      </main>
    </div>
  );
}

// ─── Shared filter constants ──────────────────────────────────────────────────
const SIGNAL_OPTIONS = [
  'TypeScript match', 'Node.js match', 'React match',
  'AWS alignment', 'PostgreSQL/SQL alignment', 'NestJS match',
  'Seniority match', 'Full-stack role', 'API experience relevant', 'DevOps skills relevant',
];

// ─── Matches Tab ──────────────────────────────────────────────────────────────
function MatchesTab() {
  const qc = useQueryClient();
  const [location, setLocation] = useState('');
  const [minScore, setMinScore] = useState('');
  const [signal, setSignal] = useState('');

  const filters = {
    ...(location ? { location } : {}),
    ...(minScore ? { minScore: +minScore } : {}),
    ...(signal ? { signal } : {}),
  };
  const filterKey = JSON.stringify(filters);

  const { data: jobs, isLoading, isError } = useQuery(
    ['matches', filterKey],
    () => jobsApi.getMatches(filters),
    { refetchInterval: 60_000 },
  );
  const { data: locations } = useQuery('locations', jobsApi.getLocations);
  const markReviewed = useMutation(jobsApi.markReviewed, {
    onSuccess: () => qc.invalidateQueries(['matches', filterKey]),
  });
  const dismiss = useMutation(jobsApi.dismiss, {
    onSuccess: () => qc.invalidateQueries(['matches', filterKey]),
  });
  const setPipeline = useMutation(
    ({ id, stage }: { id: string; stage: PipelineStage }) => jobsApi.setPipeline(id, stage),
    { onSuccess: () => { qc.invalidateQueries(['matches', filterKey]); qc.invalidateQueries('pipeline'); } },
  );

  const hasFilters = !!(location || minScore || signal);
  if (isError) return <ApiError message="Could not load matches. Is the backend running?" />;

  return (
    <div>
      <div className="filter-bar">
        <select className="filter-select" value={location} onChange={e => setLocation(e.target.value)}>
          <option value="">All locations</option>
          <option value="Remote">Remote</option>
          <option value="Hybrid">Hybrid</option>
          {locations?.filter(l => l !== 'Remote' && l !== 'Hybrid').map(l => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
        <select className="filter-select" value={signal} onChange={e => setSignal(e.target.value)}>
          <option value="">Any signal</option>
          {SIGNAL_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="filter-group score-filter">
          <span className="filter-label">min score</span>
          <input className="filter-input score-input" type="number" min="1" max="500" placeholder="5"
            value={minScore} onChange={e => setMinScore(e.target.value)} />
        </div>
        {hasFilters && (
          <button className="btn ghost sm clear-btn"
            onClick={() => { setLocation(''); setMinScore(''); setSignal(''); }}>clear ✕</button>
        )}
      </div>

      {isLoading ? <Loader /> : !jobs?.length ? (
        <Empty
          title="No fresh matches"
          body={hasFilters ? 'No jobs match these filters.' : 'Run a crawl to discover new jobs. Results appear here when score ≥ 5 and seen within 72h.'} />
      ) : (
        <div className="list">
          <div className="list-meta">{jobs.length} match{jobs.length !== 1 ? 'es' : ''}{hasFilters ? ' (filtered)' : ''} · sorted by score</div>
          {jobs.map((job, i) => (
            <JobCard
              key={job.id} job={job} index={i}
              onDismiss={() => dismiss.mutate(job.id)}
              onPipeline={stage => {
                setPipeline.mutate({ id: job.id, stage });
                // Saving to pipeline = done with this card in matches
                markReviewed.mutate(job.id);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Pipeline Tab ─────────────────────────────────────────────────────────────
const STAGES: PipelineStage[] = ['interested', 'applied', 'interview', 'offer', 'rejected'];

function PipelineTab() {
  const qc = useQueryClient();
  const { data: jobs, isLoading, isError } = useQuery('pipeline', jobsApi.getPipeline);
  const [moveErrId, setMoveErrId] = useState<string | null>(null);
  const setPipeline = useMutation(
    ({ id, stage }: { id: string; stage: PipelineStage }) => jobsApi.setPipeline(id, stage),
    {
      onSuccess: () => { qc.invalidateQueries('pipeline'); setMoveErrId(null); },
      onError: (_, vars) => setMoveErrId(vars.id),
    },
  );

  if (isError) return <ApiError message="Could not load pipeline." />;
  if (isLoading) return <Loader />;

  const grouped = STAGES.reduce((acc, s) => {
    acc[s] = (jobs ?? []).filter(j => j.pipelineStage === s);
    return acc;
  }, {} as Record<PipelineStage, Job[]>);

  const total = jobs?.length ?? 0;
  if (total === 0) return (
    <Empty title="Pipeline is empty" body="Mark jobs as Interested from the Matches tab to start tracking them." />
  );

  return (
    <div className="pipeline">
      {STAGES.map(stage => {
        const stageJobs = grouped[stage];
        if (stageJobs.length === 0) return null;
        return (
          <div key={stage} className="pipeline-col">
            <div className="pipeline-col-header">
              <span className="pipeline-col-label" style={{ color: PIPELINE_COLORS[stage] }}>
                {PIPELINE_LABELS[stage]}
              </span>
              <span className="pipeline-col-count">{stageJobs.length}</span>
            </div>
            {stageJobs.map(job => (
              <PipelineCard
                key={job.id} job={job}
                onMove={stage => setPipeline.mutate({ id: job.id, stage })}
                moveError={moveErrId === job.id ? apiErrorMessage(setPipeline.error, 'Stage move failed') : null}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function PipelineCard({ job, onMove, moveError }: { job: Job; onMove: (s: PipelineStage) => void; moveError?: string | null }) {
  const qc = useQueryClient();
  const [showNotes, setShowNotes] = useState(false);
  const [notes, setNotes] = useState(job.notes ?? '');
  const setNotesMutation = useMutation(
    (n: string) => jobsApi.setNotes(job.id, n),
    { onSuccess: () => qc.invalidateQueries('pipeline') },
  );

  return (
    <div className="pc">
      <div className="pc-top">
        <span className="jc-company">{job.company.name}</span>
        <div className="jc-score-group" style={{ fontSize: 13 }}>
          <span className="jr-score" style={{ color: scoreColor(job.aiScore ?? job.matchScore) }}>
            {job.aiScore ?? job.matchScore}
          </span>
          {job.aiScore != null && <span className="ai-score-label xs">AI</span>}
        </div>
      </div>
      <div className="pc-title">{job.title}</div>
      <div className="pc-meta">
        {job.company.industry && <span>{job.company.industry} · </span>}
        {job.location} · {timeAgo(job.firstSeen)}
        {job.stageChangedAt && (
          <span className="pc-stage-age" title={`Moved to this stage ${timeAgo(job.stageChangedAt)}`}>
            {' '}· {timeAgo(job.stageChangedAt)} in stage
          </span>
        )}
      </div>

      <div className="pc-actions">
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn ghost xs">view ↗</a>
        <button className="btn ghost xs" onClick={() => setShowNotes(v => !v)}>
          {showNotes ? 'close' : job.notes ? '✎ notes' : '+ notes'}
        </button>
      </div>

      {showNotes && (
        <div className="pc-notes">
          <textarea
            className="notes-input"
            placeholder="Add notes…"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={3}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn ghost xs"
              disabled={setNotesMutation.isLoading}
              onClick={() => { setNotesMutation.mutate(notes); setShowNotes(false); }}>
              {setNotesMutation.isLoading ? 'saving…' : 'save'}
            </button>
            {setNotesMutation.isError && (
              <span style={{ fontSize: 11, color: 'var(--red)' }}>
                {apiErrorMessage(setNotesMutation.error, 'Save failed')}
              </span>
            )}
          </div>
        </div>
      )}
      {moveError && (
        <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 4 }}>{moveError}</div>
      )}

      <div className="pc-move">
        {STAGES.filter(s => s !== job.pipelineStage).map(s => (
          <button key={s} className="btn ghost xs stage-btn"
            style={{ '--stage-color': PIPELINE_COLORS[s] } as React.CSSProperties}
            onClick={() => onMove(s)}>
            {PIPELINE_LABELS[s]}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── All Jobs Tab ─────────────────────────────────────────────────────────────
function AllJobsTab() {
  type Filters = {
    page: number; q: string;
    status: 'active' | 'expired' | 'dismissed' | 'all';
    reviewed: 'true' | 'false' | 'all';
    minScore: string; location: string;
    sort: 'date' | 'score' | 'company'; signal: string;
  };
  const [filters, setFilters] = useState<Filters>({
    page: 1, q: '', status: 'active', reviewed: 'all',
    minScore: '', location: '', sort: 'date', signal: '',
  });

  const { data: locations } = useQuery('locations', jobsApi.getLocations);
  const [debouncedQ, setDebouncedQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(filters.q), 300);
    return () => clearTimeout(t);
  }, [filters.q]);

  const activeFilters = {
    ...filters,
    q: debouncedQ,
    minScore: filters.minScore ? +filters.minScore : undefined,
  };
  const { data, isLoading, isError } = useQuery(['jobs', activeFilters], () => jobsApi.getAll(activeFilters));
  const set = (k: string, v: string | number) =>
    setFilters(f => ({ ...f, [k]: v, ...(k !== 'page' ? { page: 1 } : {}) }));

  const hasActiveFilter = debouncedQ || filters.location || filters.minScore ||
    filters.signal || filters.status !== 'active' || filters.reviewed !== 'all';
  const totalPages = Math.ceil((data?.total ?? 0) / 20);

  if (isError) return <ApiError message="Could not load jobs. Is the backend running?" />;

  return (
    <div>
      <div className="filter-bar search-bar">
        <input className="filter-input search-input" placeholder="Search title, company, description…"
          value={filters.q} onChange={e => set('q', e.target.value)} />
        <select className="filter-select" value={filters.sort} onChange={e => set('sort', e.target.value)}>
          <option value="date">newest first</option>
          <option value="score">highest score</option>
          <option value="company">company A–Z</option>
        </select>
      </div>
      <div className="filter-bar">
        <select className="filter-select" value={filters.location} onChange={e => set('location', e.target.value)}>
          <option value="">All locations</option>
          <option value="Remote">Remote</option>
          <option value="Hybrid">Hybrid</option>
          {locations?.filter(l => l !== 'Remote' && l !== 'Hybrid').map(l => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
        <select className="filter-select" value={filters.status} onChange={e => set('status', e.target.value)}>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All statuses</option>
        </select>
        {filters.status !== 'dismissed' && (
          <select className="filter-select" value={filters.reviewed} onChange={e => set('reviewed', e.target.value)}>
            <option value="all">Any reviewed</option>
            <option value="false">Unreviewed</option>
            <option value="true">Reviewed</option>
          </select>
        )}
        <select className="filter-select" value={filters.signal} onChange={e => set('signal', e.target.value)}>
          <option value="">Any signal</option>
          {SIGNAL_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="filter-group score-filter">
          <span className="filter-label">min score</span>
          <input className="filter-input score-input" type="number" min="1" max="500" placeholder="—"
            value={filters.minScore} onChange={e => set('minScore', e.target.value)} />
        </div>
        {hasActiveFilter && (
          <button className="btn ghost sm clear-btn"
            onClick={() => setFilters({ page: 1, q: '', status: 'active', reviewed: 'all', minScore: '', location: '', sort: 'date', signal: '' })}>
            clear ✕
          </button>
        )}
      </div>

      {isLoading ? <Loader /> : !data?.jobs.length ? (
        <Empty title="No jobs found" body={hasActiveFilter ? 'No jobs match these filters.' : 'Run a crawl to populate the database.'} />
      ) : (
        <>
          <div className="list-meta">{data.total} job{data.total !== 1 ? 's' : ''}{hasActiveFilter ? ' (filtered)' : ''}</div>
          <div className="row-list">
            {data.jobs.map(job => <JobRow key={job.id} job={job} />)}
          </div>
          {totalPages > 1 && (
            <div className="pagination">
              <button className="btn ghost sm" onClick={() => set('page', filters.page - 1)} disabled={filters.page === 1}>← prev</button>
              <span className="page-info">{filters.page} / {totalPages}</span>
              <button className="btn ghost sm" onClick={() => set('page', filters.page + 1)} disabled={filters.page === totalPages}>next →</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── History Tab ──────────────────────────────────────────────────────────────
function HistoryTab() {
  const [expanded, setExpanded] = useState<string | null>(null);
  const { data: runs, isLoading, isError } = useQuery('crawl-runs', () => crawlerApi.getRuns(30));

  if (isError) return <ApiError message="Could not load crawl history." />;
  if (isLoading) return <Loader />;
  if (!runs?.length) return <Empty title="No crawl history" body="Run a crawl to see results here." />;

  return (
    <div>
      <div className="list-meta">{runs.length} recent crawl runs</div>
      <div className="history-list">
        {runs.map(run => {
          const duration = run.finishedAt && run.startedAt
            ? Math.round((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)
            : null;
          const isOpen = expanded === run.id;

          return (
            <div key={run.id} className="hr-row">
              <div className="hr-main" onClick={() => setExpanded(isOpen ? null : run.id)}>
                <div className="hr-left">
                  <span className="hr-time">{timeAgo(run.createdAt)}</span>
                  <span className="hr-stats">
                    <span className="hr-stat new">+{run.newJobs} new</span>
                    <span className="hr-stat">{run.updated} updated</span>
                    {run.failed > 0 && <span className="hr-stat err">{run.failed} failed</span>}
                  </span>
                </div>
                <div className="hr-right">
                  {duration != null && <span className="hr-duration">{duration}s</span>}
                  {run.companiesTotal > 0 && <span className="hr-companies">{run.companiesTotal} sources</span>}
                  <span className="hr-toggle">{isOpen ? '▲' : '▼'}</span>
                </div>
              </div>

              {isOpen && run.perCompany && (
                <div className="hr-detail">
                  {run.perCompany.map(c => (
                    <div key={c.name} className={`hr-company ${c.failed ? 'err' : ''}`}>
                      <span className="hr-co-name">{c.name}</span>
                      <span className="hr-co-stats">
                        {c.failed
                          ? <span className="hr-stat err">✗ {c.error?.slice(0, 60) ?? 'failed'}</span>
                          : <>
                              <span className="hr-stat new">+{c.newJobs}</span>
                              <span className="hr-stat dim">{c.candidates} seen</span>
                            </>
                        }
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Scorer Tab ───────────────────────────────────────────────────────────────
// ─── Scorer helpers (keyword ↔ regex) ────────────────────────────────────────
// Patterns are stored as \b(word1|word2)\b regex in the backend.
// The UI translates to/from plain keyword arrays so users never see regex.

// Convert a raw regex fragment to a human-readable display string.
// Strips regex metacharacters so the chip shows plain English.
function regexToDisplay(frag: string): string {
  return frag
    .replace(/\\\./g, '\x00')   // \. (escaped literal dot) → placeholder
    .replace(/\\\?/g, '')        // \? → remove
    .replace(/\\\*/g, '')        // \* → remove
    .replace(/\\\+/g, '')        // \+ → remove
    .replace(/\\\-/g, '-')       // \- → -
    .replace(/\.[\?\*\+]/g, '-') // .? .* .+ (any-char quantifiers) → dash separator
    .replace(/\./g, '-')         // remaining . (any char) → dash
    .replace(/\?/g, '')          // remaining ? (optional markers) → remove
    .replace(/\x00/g, '.')       // restore literal dots
    .replace(/\s+/g, ' ')
    .trim();
}

function patternToKeywords(pattern: string): string[] {
  if (!pattern) return [];
  // \b(a|b|c)\b — simple alternation without nested groups
  const grouped = pattern.match(/^\\b\(([^()]+)\)\\b$/);
  if (grouped) return grouped[1].split('|').map(k => regexToDisplay(k.trim())).filter(Boolean);
  // \bword\b — single term
  const simple = pattern.match(/^\\b([^|()]+)\\b$/);
  if (simple) return [regexToDisplay(simple[1].trim())];
  // Complex nested pattern — signal with null so caller can render a textarea
  return [];
}

// Returns true when the pattern is too complex to represent as keyword chips
// (nested groups, non-capturing groups, complex quantifiers, etc.)
function isComplexPattern(pattern: string): boolean {
  if (!pattern) return false;
  // If it can be parsed as simple chips it's not complex
  if (/^\\b\(([^()]+)\)\\b$/.test(pattern)) return false;
  if (/^\\b([^|()]+)\\b$/.test(pattern)) return false;
  return true;
}

function keywordsToPattern(keywords: string[]): string {
  if (!keywords.length) return '';
  // User-typed plain text: escape metacharacters so they're treated literally
  const safe = keywords.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return safe.length === 1 ? `\\b${safe[0]}\\b` : `\\b(${safe.join('|')})\\b`;
}

// ─── Keyword chip input ───────────────────────────────────────────────────────
function KeywordChips({ keywords, draft, onDraftChange, onAdd, onRemove, placeholder, chipClass }: {
  keywords: string[];
  draft: string;
  onDraftChange: (v: string) => void;
  onAdd: (kw: string) => void;
  onRemove: (i: number) => void;
  placeholder?: string;
  chipClass?: string;
}) {
  const commit = () => { const kw = draft.trim(); if (kw) { onAdd(kw); onDraftChange(''); } };
  return (
    <div className="keyword-chips">
      {keywords.map((kw, i) => (
        <span key={i} className={`chip kw ${chipClass ?? ''}`}>
          {kw}
          <button className="chip-remove" onClick={() => onRemove(i)}>×</button>
        </span>
      ))}
      <input
        className="kw-input"
        placeholder={keywords.length ? '' : (placeholder ?? 'add keyword…')}
        value={draft}
        onChange={e => onDraftChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
          if (e.key === 'Backspace' && !draft && keywords.length) onRemove(keywords.length - 1);
        }}
        onBlur={commit}
      />
    </div>
  );
}

// ─── Scorer Tab ───────────────────────────────────────────────────────────────
function ScorerTab() {
  const qc = useQueryClient();
  const { data: config, isLoading } = useQuery('scorer-config', scorerApi.getConfig);
  const [localConfig, setLocalConfig] = useState<ScorerConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  // Per-row draft text: key = 's-{i}' or 'd-{i}'
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (config && !localConfig) setLocalConfig(JSON.parse(JSON.stringify(config)));
  }, [config]);

  const save = useMutation((c: ScorerConfig) => scorerApi.saveConfig(c), {
    onSuccess: () => { qc.invalidateQueries('scorer-config'); setDirty(false); },
  });
  const rescore = useMutation(scorerApi.rescore);

  if (isLoading || !localConfig) return <Loader />;

  const update = (next: ScorerConfig) => { setLocalConfig(next); setDirty(true); };
  const draft = (key: string) => drafts[key] ?? '';
  const setDraft = (key: string, v: string) => setDrafts(d => ({ ...d, [key]: v }));

  // ── Signal helpers ──
  const patchSignal = (i: number, patch: Partial<SignalConfig>) => {
    const signals = [...localConfig.signals];
    signals[i] = { ...signals[i], ...patch };
    update({ ...localConfig, signals });
  };
  const addSignalKeyword = (i: number, kw: string) => {
    patchSignal(i, { pattern: keywordsToPattern([...patternToKeywords(localConfig.signals[i].pattern), kw]) });
  };
  const removeSignalKeyword = (i: number, ki: number) => {
    patchSignal(i, { pattern: keywordsToPattern(patternToKeywords(localConfig.signals[i].pattern).filter((_, j) => j !== ki)) });
  };
  const addSignal = () => update({
    ...localConfig,
    signals: [...localConfig.signals, { pattern: '', score: 3, label: 'New signal', enabled: true }],
  });
  const removeSignal = (i: number) => update({ ...localConfig, signals: localConfig.signals.filter((_, j) => j !== i) });

  // ── Disqualifier helpers ──
  const patchDq = (i: number, patch: Partial<DisqualifierConfig>) => {
    const disqualifiers = [...localConfig.disqualifiers];
    disqualifiers[i] = { ...disqualifiers[i], ...patch };
    update({ ...localConfig, disqualifiers });
  };
  const addDqKeyword = (i: number, kw: string) => {
    patchDq(i, { pattern: keywordsToPattern([...patternToKeywords(localConfig.disqualifiers[i].pattern), kw]) });
  };
  const removeDqKeyword = (i: number, ki: number) => {
    patchDq(i, { pattern: keywordsToPattern(patternToKeywords(localConfig.disqualifiers[i].pattern).filter((_, j) => j !== ki)) });
  };
  const addDq = () => update({
    ...localConfig,
    disqualifiers: [...localConfig.disqualifiers, { pattern: '', label: 'New disqualifier', enabled: true }],
  });
  const removeDq = (i: number) => update({ ...localConfig, disqualifiers: localConfig.disqualifiers.filter((_, j) => j !== i) });

  return (
    <div className="scorer-tab">
      <div className="scorer-actions">
        <div>
          <button className="btn primary" disabled={!dirty || save.isLoading} onClick={() => save.mutate(localConfig)}>
            {save.isLoading ? 'saving…' : dirty ? 'save changes' : 'saved ✓'}
          </button>
          {dirty && <button className="btn ghost" style={{ marginLeft: 8 }}
            onClick={() => { setLocalConfig(JSON.parse(JSON.stringify(config))); setDirty(false); }}>
            discard
          </button>}
        </div>
        <button className="btn ghost" disabled={rescore.isLoading} onClick={() => rescore.mutate()}>
          {rescore.isLoading ? 'rescoring…' : 'rescore all jobs ↺'}
        </button>
      </div>
      {rescore.isError && (
        <div className="flash red" style={{ marginBottom: 16 }}>
          ✗ Rescore failed — {apiErrorMessage(rescore.error)}
        </div>
      )}
      {rescore.data && (
        <div className="flash green" style={{ marginBottom: 16 }}>
          ✓ Rescore complete — {rescore.data.updated} updated
          {rescore.data.dismissed > 0 && `, ${rescore.data.dismissed} auto-dismissed`}
          {' '}(threshold ≥{rescore.data.threshold} pts · {rescore.data.durationMs}ms)
        </div>
      )}

      <div className="scorer-section">
        <div className="scorer-section-header">
          <span className="scorer-section-title">Signals</span>
          <span className="scorer-section-sub">keywords that boost a job's score</span>
          <button className="btn ghost xs" onClick={addSignal}>+ add</button>
        </div>
        <div className="scorer-rows">
          {[...localConfig.signals]
            .map((sig: SignalConfig, i: number) => ({ sig, i }))
            .sort((a, b) => b.sig.score - a.sig.score || a.sig.label.localeCompare(b.sig.label))
            .map(({ sig, i }) => (
            <div key={i} className={`scorer-row keyword-row ${sig.enabled ? '' : 'disabled'}`}>
              <input type="checkbox" checked={sig.enabled}
                onChange={e => patchSignal(i, { enabled: e.target.checked })} />
              <input className="filter-input scorer-label" value={sig.label}
                onChange={e => patchSignal(i, { label: e.target.value })} placeholder="Name" />
              <KeywordChips
                keywords={patternToKeywords(sig.pattern)}
                draft={draft(`s-${i}`)}
                onDraftChange={v => setDraft(`s-${i}`, v)}
                onAdd={kw => addSignalKeyword(i, kw)}
                onRemove={ki => removeSignalKeyword(i, ki)}
                placeholder="add keyword…"
                chipClass="gold"
              />
              <div className="scorer-score-wrap">
                <span className="filter-label">pts</span>
                <input className="filter-input score-input" type="number" min="-5" max="10" value={sig.score}
                  onChange={e => patchSignal(i, { score: +e.target.value })} />
              </div>
              <button className="btn ghost xs remove-btn" onClick={() => removeSignal(i)}>✕</button>
            </div>
          ))}
        </div>
      </div>

      <div className="scorer-section">
        <div className="scorer-section-header">
          <span className="scorer-section-title">Disqualifiers</span>
          <span className="scorer-section-sub">keywords that immediately exclude a job</span>
          <button className="btn ghost xs" onClick={addDq}>+ add</button>
        </div>
        <div className="scorer-rows">
          {localConfig.disqualifiers.map((dq: DisqualifierConfig, i: number) => (
            <div key={i} className={`scorer-row keyword-row ${dq.enabled ? '' : 'disabled'} ${isComplexPattern(dq.pattern) ? 'complex-row' : ''}`}>
              <input type="checkbox" checked={dq.enabled}
                onChange={e => patchDq(i, { enabled: e.target.checked })} />
              <input className="filter-input scorer-label" value={dq.label}
                onChange={e => patchDq(i, { label: e.target.value })} placeholder="Name" />
              {isComplexPattern(dq.pattern) ? (
                <textarea
                  className="input pattern-textarea"
                  value={dq.pattern}
                  onChange={e => patchDq(i, { pattern: e.target.value })}
                  rows={3}
                  spellCheck={false}
                  title="Advanced regex — edit directly"
                />
              ) : (
                <KeywordChips
                  keywords={patternToKeywords(dq.pattern)}
                  draft={draft(`d-${i}`)}
                  onDraftChange={v => setDraft(`d-${i}`, v)}
                  onAdd={kw => addDqKeyword(i, kw)}
                  onRemove={ki => removeDqKeyword(i, ki)}
                  placeholder="add keyword…"
                  chipClass="red"
                />
              )}
              <button className="btn ghost xs remove-btn" onClick={() => removeDq(i)}>✕</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Companies Tab ────────────────────────────────────────────────────────────
function CompaniesTab() {
  const qc = useQueryClient();
  const { data: companies, isLoading } = useQuery('companies', companiesApi.getAll);
  const { data: focusPresets } = useQuery('focus-presets', companiesApi.getFocusPresets, { staleTime: Infinity });
  const [showForm, setShowForm] = useState(false);
  const [showDiscover, setShowDiscover] = useState(false);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ name: '', careersUrl: '', crawlStrategy: 'html', apiEndpoint: '', industry: '' });
  const [discoverContext, setDiscoverContext] = useState('');
  const [selectedFocuses, setSelectedFocuses] = useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = useState<CompanySuggestion[]>([]);
  const [addedNames, setAddedNames] = useState<Set<string>>(new Set());
  const [validation, setValidation] = useState<CompanyValidateResult | null>(null);

  const addCompany = useMutation(companiesApi.add, {
    onSuccess: () => { qc.invalidateQueries('companies'); setShowForm(false); setForm({ name: '', careersUrl: '', crawlStrategy: 'html', apiEndpoint: '', industry: '' }); setValidation(null); },
  });
  const validateSource = useMutation(
    () => companiesApi.validate({ careersUrl: form.careersUrl, crawlStrategy: form.crawlStrategy, apiEndpoint: form.apiEndpoint || undefined, name: form.name || undefined }),
    { onSuccess: (data) => setValidation(data) },
  );
  const { data: healthData } = useQuery('companies-health', companiesApi.getHealth, { refetchInterval: 60_000 });
  const toggleCompany = useMutation(companiesApi.toggle, {
    onSuccess: () => qc.invalidateQueries('companies'),
  });

  const isBatchMode = selectedFocuses.size > 0;
  const discoverBusy = false; // replaced by per-mode mutations below

  const discoverSingle = useMutation((ctx: string) => companiesApi.suggest(ctx || undefined), {
    onSuccess: data => setSuggestions(data.suggestions),
  });
  const discoverBatch = useMutation(
    (ctx: string) => companiesApi.suggestBatch([...selectedFocuses], ctx || undefined),
    { onSuccess: data => setSuggestions(data.suggestions) },
  );
  const discover = isBatchMode ? discoverBatch : discoverSingle;

  const addSuggestion = useMutation(companiesApi.add, {
    onSuccess: (_, vars) => {
      qc.invalidateQueries('companies');
      setAddedNames(s => new Set([...s, vars.name]));
    },
  });

  const toggleFocus = (id: string) =>
    setSelectedFocuses(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const [hnMeta, setHnMeta] = useState<{ title: string; id: number } | null>(null);
  const hnDiscover = useMutation(companiesApi.fromHn, {
    onSuccess: (data: HnDiscoveryResult) => {
      setHnMeta({ title: data.threadTitle, id: data.threadId });
      // Merge HN results into suggestions, deduping by name
      setSuggestions(prev => {
        const seen = new Set(prev.map(s => s.name.toLowerCase()));
        const fresh = data.suggestions.filter(s => !seen.has(s.name.toLowerCase()));
        return [...prev, ...fresh];
      });
    },
  });

  if (isLoading) return <Loader />;
  const filtered = search ? companies?.filter(c => c.name.toLowerCase().includes(search.toLowerCase())) : companies;
  const existingNames = new Set(companies?.map(c => c.name.toLowerCase()) ?? []);

  return (
    <div>
      <div className="companies-header">
        <div className="list-meta">{companies?.length} sources · {companies?.filter(c => c.active).length} active</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn ghost sm" onClick={() => { setShowDiscover(v => !v); setShowForm(false); setSuggestions([]); setAddedNames(new Set()); }}>
            {showDiscover ? '✕ close' : '✦ discover'}
          </button>
          <button className="btn primary sm" onClick={() => { setShowForm(v => !v); setShowDiscover(false); }}>
            {showForm ? '✕ cancel' : '+ add'}
          </button>
        </div>
      </div>

      {/* ── Crawl health warning ── */}
      {healthData && healthData.length > 0 && (
        <div className="flash amber" style={{ marginBottom: 12 }}>
          ⚠ {healthData.length} source{healthData.length > 1 ? 's' : ''} with crawl failures:{' '}
          {healthData.slice(0, 3).map((c, i) => (
            <span key={c.id}>{i > 0 ? ', ' : ''}<b>{c.name}</b> ({c.consecutiveFailures}✗)</span>
          ))}
          {healthData.length > 3 && <span> and {healthData.length - 3} more</span>}
          . Sources auto-disable at 5 failures.
        </div>
      )}

      {/* ── AI Discovery panel ── */}
      {showDiscover && (
        <div className="discover-panel">
          <p className="discover-intro">
            Claude will suggest companies that hire for your stack.
            Pick focus categories for a broad batch search, or leave all unchecked for a quick general search.
          </p>

          {/* ── Live sources ── */}
          <div className="discover-section-label">Live sources</div>
          <div className="live-sources-row">
            <button
              className={`live-source-btn ${hnDiscover.isLoading ? 'loading' : ''} ${hnMeta ? 'done' : ''}`}
              onClick={() => !hnMeta && hnDiscover.mutate()}
              disabled={hnDiscover.isLoading}
              title="Parse the latest HN 'Who is Hiring?' thread for remote companies matching your stack"
            >
              <span className="ls-icon">Y</span>
              <span className="ls-label">
                {hnDiscover.isLoading ? 'fetching thread…' : hnMeta ? `HN thread loaded` : 'HN Who\'s Hiring'}
              </span>
              {hnMeta && <span className="ls-count">{suggestions.filter(s => s.via === 'HN').length} found</span>}
            </button>
            {hnDiscover.isError && (
              <span className="ls-error">{apiErrorMessage(hnDiscover.error, 'HN fetch failed')}</span>
            )}
          </div>

          {/* ── AI focus presets ── */}
          <div className="discover-section-label" style={{ marginTop: 14 }}>AI discovery — pick focus categories</div>
          {/* Focus preset grid */}
          {focusPresets && (
            <div className="focus-grid">
              {focusPresets.map((p: FocusPreset) => {
                const active = selectedFocuses.has(p.id);
                return (
                  <button
                    key={p.id}
                    className={`focus-chip ${active ? 'active' : ''}`}
                    onClick={() => toggleFocus(p.id)}
                    title={p.prompt}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}

          {isBatchMode && (
            <p className="discover-batch-note">
              ⚡ Batch mode — {selectedFocuses.size} parallel search{selectedFocuses.size !== 1 ? 'es' : ''} · up to {selectedFocuses.size * 8} suggestions
            </p>
          )}

          <div className="discover-input-row">
            <input
              className="input discover-ctx"
              placeholder="Optional extra context — e.g. 'prefer TypeScript monorepos' or 'avoid adtech'…"
              value={discoverContext}
              onChange={e => setDiscoverContext(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && !discover.isLoading && discover.mutate(discoverContext)}
            />
            <button className="btn primary" disabled={discover.isLoading} onClick={() => discover.mutate(discoverContext)}>
              {discover.isLoading
                ? (isBatchMode ? `searching ${selectedFocuses.size} categories…` : 'thinking…')
                : (isBatchMode ? `⚡ batch discover` : 'suggest')}
            </button>
          </div>
          {discover.isError && <div className="flash red" style={{ marginTop: 10 }}>Discovery failed — {apiErrorMessage(discover.error, 'is ANTHROPIC_API_KEY set?')}</div>}

          {suggestions.length > 0 && (
            <div className="suggestions-list">
              <div className="list-meta" style={{ marginBottom: 8 }}>{suggestions.length} suggestion{suggestions.length !== 1 ? 's' : ''}</div>
              {suggestions.map(s => {
                const alreadyExists = existingNames.has(s.name.toLowerCase());
                const justAdded = addedNames.has(s.name);
                const stratColor: Record<string, string> = { greenhouse: '#4ade80', lever: '#60a5fa', ashby: '#c084fc', html: '#64748b' };
                const col = stratColor[s.crawlStrategy] ?? '#64748b';
                return (
                  <div key={s.name} className={`suggestion-card ${alreadyExists || justAdded ? 'added' : ''} ${s.via && s.via !== 'HN' ? 'is-competitor' : ''} ${s.via === 'HN' ? 'is-hn' : ''}`}>
                    <div className="sug-top">
                      <div className="sug-name-row">
                        <span className="sug-name">{s.name}</span>
                        {s.via === 'HN' && <span className="sug-via hn-via">HN</span>}
                        {s.via && s.via !== 'HN' && <span className="sug-via" title={`Competitor of ${s.via}`}>⇢ {s.via}</span>}
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {s.industry && <span className="jc-industry">{s.industry}</span>}
                        <span className="co-strat" style={{ color: col, borderColor: `${col}33`, background: `${col}0f` }}>{s.crawlStrategy}</span>
                      </div>
                    </div>
                    <p className="sug-reason">{s.reason}</p>
                    <div className="sug-bottom">
                      <a className="sug-url" href={s.careersUrl} target="_blank" rel="noopener noreferrer">{s.careersUrl}</a>
                      {alreadyExists || justAdded ? (
                        <span className="sug-added">✓ added</span>
                      ) : (
                        <button className="btn primary xs" onClick={() =>
                          addSuggestion.mutate({ name: s.name, careersUrl: s.careersUrl, crawlStrategy: s.crawlStrategy, ...(s.apiEndpoint ? { apiEndpoint: s.apiEndpoint } : {}), ...(s.industry ? { industry: s.industry } : {}) })
                        }>+ add</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Manual add form ── */}
      {showForm && (
        <div className="add-form">
          <div className="form-row">
            <div className="field">
              <label className="field-label">Company name</label>
              <input className="input" placeholder="Acme Inc" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="field">
              <label className="field-label">ATS strategy</label>
              <select className="input" value={form.crawlStrategy} onChange={e => setForm(f => ({ ...f, crawlStrategy: e.target.value }))}>
                <option value="html">HTML (generic)</option>
                <option value="greenhouse">Greenhouse</option>
                <option value="lever">Lever</option>
                <option value="ashby">Ashby</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label className="field-label">Careers URL</label>
            <input className="input" placeholder="https://acme.com/careers" value={form.careersUrl} onChange={e => setForm(f => ({ ...f, careersUrl: e.target.value }))} />
          </div>
          {form.crawlStrategy !== 'html' && (
            <div className="field">
              <label className="field-label">ATS slug</label>
              <input className="input" placeholder="acmeinc" value={form.apiEndpoint} onChange={e => setForm(f => ({ ...f, apiEndpoint: e.target.value }))} />
            </div>
          )}
          <div className="field">
            <label className="field-label">Industry <span style={{ opacity: 0.6 }}>(optional)</span></label>
            <input className="input" placeholder="e.g. Developer tooling, Fintech, E-commerce…" value={form.industry} onChange={e => setForm(f => ({ ...f, industry: e.target.value }))} />
          </div>
          <div className="form-actions">
            <button className="btn ghost"
              disabled={!form.careersUrl || validateSource.isLoading}
              onClick={() => { setValidation(null); validateSource.mutate(); }}
              title="Fetch the careers page and count jobs — no data is saved">
              {validateSource.isLoading ? 'testing…' : '⚡ test source'}
            </button>
            <button className="btn primary" disabled={!form.name || !form.careersUrl || addCompany.isLoading}
              onClick={() => addCompany.mutate({ name: form.name, careersUrl: form.careersUrl, crawlStrategy: form.crawlStrategy, ...(form.apiEndpoint ? { apiEndpoint: form.apiEndpoint } : {}), ...(form.industry ? { industry: form.industry } : {}) })}>
              {addCompany.isLoading ? 'saving…' : 'save source'}
            </button>
          </div>
          {addCompany.isError && (
            <div className="flash red" style={{ marginTop: 8 }}>
              ✗ {apiErrorMessage(addCompany.error, 'Could not save company')}
            </div>
          )}
          {validateSource.isError && (
            <div className="flash red" style={{ marginTop: 8 }}>
              ✗ {apiErrorMessage(validateSource.error, 'Validation failed')}
            </div>
          )}
          {validation && (
            <div className={`flash ${validation.ok ? 'green' : 'red'}`} style={{ marginTop: 8 }}>
              {validation.ok
                ? <>✓ Found <b>{validation.jobCount}</b> job{validation.jobCount !== 1 ? 's' : ''} via <b>{validation.strategy}</b>
                    {validation.sample.length > 0 && <>: {validation.sample.map((t, i) => <span key={i}>{i > 0 ? ', ' : ''}"{t}"</span>)}</>}
                  </>
                : <>✗ No jobs found via <b>{validation.strategy}</b>{validation.error ? ` — ${validation.error}` : '. Check the URL or ATS strategy.'}</>
              }
            </div>
          )}
        </div>
      )}

      <input className="filter-input company-search" placeholder="Filter companies…"
        value={search} onChange={e => setSearch(e.target.value)} />
      <div className="company-grid">
        {filtered?.map(c => <CompanyCard key={c.id} company={c} onToggle={() => toggleCompany.mutate(c.id)} />)}
        {filtered?.length === 0 && <div className="list-meta">No companies match "{search}"</div>}
      </div>
    </div>
  );
}

function CompanyCard({ company: c, onToggle }: { company: Company; onToggle: () => void }) {
  const stratColor: Record<string, string> = { greenhouse: '#4ade80', lever: '#60a5fa', ashby: '#c084fc', html: '#64748b' };
  const col = stratColor[c.crawlStrategy] ?? '#64748b';
  return (
    <div className={`co-card ${!c.active ? 'off' : ''}`}>
      <div className="co-top">
        <span className="co-name">{c.name}</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {c.industry && <span className="jc-industry">{c.industry}</span>}
          <span className="co-strat" style={{ color: col, borderColor: `${col}33`, background: `${col}0f` }}>{c.crawlStrategy}</span>
        </div>
      </div>
      <div className="co-meta">
        {c.consecutiveFailures > 0 && <span className="co-err">✗ {c.consecutiveFailures} fail{c.consecutiveFailures > 1 ? 's' : ''}</span>}
        <span>{c.lastCrawled ? `crawled ${timeAgo(c.lastCrawled)}` : 'never crawled'}</span>
      </div>
      <div className="co-actions">
        <button
          className={`btn ghost xs co-toggle ${c.active ? '' : 'inactive'}`}
          onClick={onToggle}
          title={c.active ? 'Disable — skip this company during crawls' : 'Enable — include in crawls'}
        >
          {c.active ? 'disable' : 'enable'}
        </button>
      </div>
    </div>
  );
}

// ─── Resume Tab ───────────────────────────────────────────────────────────────
function ResumeTab() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: signalsData } = useQuery('resume-signals', resumeApi.getSignals);
  const upload = useMutation(resumeApi.upload, { onSuccess: () => qc.invalidateQueries('resume-signals') });
  const [dragging, setDragging] = useState(false);
  const signals = signalsData?.signals;

  return (
    <div className="resume-tab">
      <p className="resume-intro">
        Upload your resume as <code>.txt</code> to calibrate the scoring engine. Extracted signals are applied to every future crawl.
      </p>
      <div
        className={`dropzone ${dragging ? 'over' : ''} ${upload.isLoading ? 'loading' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) upload.mutate(f); }}
      >
        <div className="dz-icon">{upload.isLoading ? '⟳' : '↑'}</div>
        <div className="dz-text">{upload.isLoading ? 'extracting signals…' : 'drop .txt file or click to browse'}</div>
        <input ref={fileRef} type="file" accept=".txt" style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; if (f) upload.mutate(f); }} />
      </div>
      {upload.isError && <div className="flash red">Upload failed. Make sure the file is plain text (.txt).</div>}
      {signals ? (
        <div className="signals-box">
          <div className="signals-top">
            <span className="signals-label">Extracted signals</span>
            <span className="signals-meta">
              {signals.seniorityLevel !== 'Unknown' && `${signals.seniorityLevel} · `}
              {signals.yearsExperience ? `~${signals.yearsExperience}y exp · ` : ''}
              {new Date(signals.extractedAt).toLocaleDateString()}
            </span>
          </div>
          <div className="chips">
            {signals.techStack?.map(t => <span key={t} className="chip gold">{t}</span>)}
          </div>
        </div>
      ) : (
        <div className="no-signals">No resume uploaded — default scoring signals active.</div>
      )}
    </div>
  );
}

// ─── Job Card (Matches tab) ───────────────────────────────────────────────────
function JobCard({ job, index, onDismiss, onPipeline }: {
  job: Job; index: number;
  onDismiss: () => void;
  onPipeline: (s: PipelineStage) => void;
}) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);

  const doAiScore = useMutation(() => jobsApi.aiScore(job.id), {
    onSuccess: () => { qc.invalidateQueries('matches'); qc.invalidateQueries('jobs'); },
  });

  const displayScore  = job.aiScore ?? job.matchScore;
  const scoreSource   = job.aiScore != null ? 'ai' : 'regex';
  const avatar        = companyAvatar(job.company.name);

  return (
    <div className="jc" style={{ animationDelay: `${index * 35}ms` }}>

      {/* ── Header: avatar · company/title · score ── */}
      <div className="jc-header">
        <div className="jc-avatar" style={{ background: avatar.color }}>{avatar.letter}</div>
        <div className="jc-header-text">
          <div className="jc-company">{job.company.name}</div>
          <div className="jc-title">
            <a href={job.url} target="_blank" rel="noopener noreferrer" className="jc-title-link">
              {job.title}
            </a>
          </div>
        </div>
        <div className={`jc-score-badge ${scoreBadgeClass(displayScore)}`}>
          <span className="jc-score-num">{displayScore}</span>
          <span className="jc-score-src">{scoreSource === 'ai' ? 'AI' : 'sig'}</span>
        </div>
      </div>

      {/* ── Meta ── */}
      <div className="jc-meta">
        {job.company.industry && (
          <span className="jc-industry">{job.company.industry}</span>
        )}
        {job.company.industry && <span className="jc-meta-dot">·</span>}
        <span>{job.location ?? 'Remote'}</span>
        {job.salary && <><span className="jc-meta-dot">·</span><span className="jc-salary">💰 {job.salary}</span></>}
        <span className="jc-meta-dot">·</span>
        <span>{timeAgo(job.firstSeen)}</span>
        {job.pipelineStage !== 'none' && (
          <><span className="jc-meta-dot">·</span>
          <span className="pipeline-tag" style={{ color: PIPELINE_COLORS[job.pipelineStage] }}>
            {PIPELINE_LABELS[job.pipelineStage]}
          </span></>
        )}
      </div>

      {/* ── Signal chips ── */}
      {job.matchReasons?.length > 0 && (
        <div className="jc-signals">
          {job.matchReasons.map(r => <span key={r} className="signal-chip">{r}</span>)}
        </div>
      )}

      {/* ── AI analysis ── */}
      {job.aiAnalysis && (
        <div className="jc-ai-analysis">
          <div className="ai-fit">{job.aiAnalysis.fit}</div>
          {job.aiAnalysis.concerns && <div className="ai-concern">⚠ {job.aiAnalysis.concerns}</div>}
        </div>
      )}
      {doAiScore.data?.skipped && (
        <div className="ai-skip-msg">{doAiScore.data.skipReason}</div>
      )}
      {doAiScore.isError && (
        <div className="ai-skip-msg err">{apiErrorMessage(doAiScore.error, 'AI scoring failed')}</div>
      )}

      {/* ── Description expand ── */}
      {job.description && (
        <div className="jc-desc-wrap">
          <button className="desc-toggle" onClick={() => setExpanded(v => !v)}>
            {expanded ? '▲ Hide description' : '▼ Show description'}
          </button>
          {expanded && (
            <div className="jc-desc">
              {job.description}
            </div>
          )}
        </div>
      )}

      {/* ── Footer actions ── */}
      <div className="jc-footer">
        <button className="btn ghost sm jc-pass" onClick={onDismiss}>not interested</button>
        <div className="spacer" />
        {job.aiScore == null && (
          <button className="btn ghost sm" disabled={doAiScore.isLoading}
            onClick={() => doAiScore.mutate()} title="Score with AI">
            {doAiScore.isLoading ? '…' : '🤖'}
          </button>
        )}
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn dark sm">
          View Posting ↗
        </a>
        <button className="btn primary sm" onClick={() => onPipeline('interested')}>Save →</button>
      </div>
    </div>
  );
}

// ─── Job Row (All Jobs tab) ───────────────────────────────────────────────────
function JobRow({ job }: { job: Job }) {
  const displayScore = job.aiScore ?? job.matchScore;
  const isDismissed = job.status === 'dismissed';
  return (
    <div className={`jr ${job.reviewed ? 'reviewed' : ''} ${isDismissed ? 'dismissed' : ''}`}>
      <div className="jr-score-wrap">
        <span className="jr-score" style={{ color: isDismissed ? 'var(--muted)' : scoreColor(displayScore) }}>{displayScore}</span>
        {job.aiScore != null && !isDismissed && <span className="ai-score-label xs">AI</span>}
      </div>
      <div className="jr-body">
        <span className="jc-company">{job.company.name}</span>
        <span className="dot">·</span>
        <span className="jr-title">{job.title}</span>
        {isDismissed && <span className="dismissed-tag">dismissed</span>}
        {!isDismissed && job.pipelineStage !== 'none' && (
          <span className="pipeline-tag sm" style={{ color: PIPELINE_COLORS[job.pipelineStage] }}>
            {PIPELINE_LABELS[job.pipelineStage]}
          </span>
        )}
      </div>
      <div className="jr-right">
        <span className="jr-loc">{job.location}</span>
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn ghost xs">↗</a>
      </div>
    </div>
  );
}

// ─── Utility components ───────────────────────────────────────────────────────
function ApiError({ message }: { message: string }) {
  return (
    <div className="empty" style={{ borderColor: 'rgba(239,68,68,0.3)' }}>
      <div className="empty-title" style={{ color: 'var(--red)' }}>Connection error</div>
      <div className="empty-body">{message}</div>
    </div>
  );
}
function Loader() {
  return <div className="loader"><span /><span /><span /></div>;
}
function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      <div className="empty-body">{body}</div>
    </div>
  );
}
