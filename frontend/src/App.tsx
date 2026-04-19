import { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { jobsApi, crawlerApi, companiesApi, resumeApi, scorerApi } from './api';
import type { Job, Company, PipelineStage, CrawlRun, ScorerConfig, SignalConfig, DisqualifierConfig } from '../../shared/types';

type Tab = 'matches' | 'pipeline' | 'all' | 'history' | 'scorer' | 'companies' | 'resume';

// ─── Helpers ─────────────────────────────────────────────────────────────────
function scoreColor(s: number) {
  if (s >= 9) return 'var(--gold)';
  if (s >= 6) return 'var(--amber)';
  return 'var(--muted)';
}
function scoreBg(s: number) {
  if (s >= 9) return 'rgba(255,196,0,0.06)';
  if (s >= 6) return 'rgba(255,152,0,0.05)';
  return 'transparent';
}
function scoreBorderColor(s: number) {
  if (s >= 9) return 'rgba(255,196,0,0.4)';
  if (s >= 6) return 'rgba(255,152,0,0.3)';
  return 'var(--border)';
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

  const { data: stats } = useQuery('stats', jobsApi.getStats, {
    refetchInterval: 30_000,
    retry: false, // backend not up yet — don't hammer with retries
  });
  const { data: crawlerStatus } = useQuery('crawler-status', crawlerApi.getStatus, {
    refetchInterval: 5_000,
    retry: false, // polls every 5s anyway — retries just add noise during startup
  });
  const triggerCrawl = useMutation(crawlerApi.trigger, {
    onSuccess: () => { setTimeout(() => qc.invalidateQueries(), 3000); },
  });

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
            className={`btn primary ${crawlerStatus?.isRunning ? 'is-running' : ''}`}
            onClick={() => triggerCrawl.mutate()}
            disabled={crawlerStatus?.isRunning || triggerCrawl.isLoading}
          >
            <span className={`pulse-dot ${crawlerStatus?.isRunning ? 'on' : ''}`} />
            {crawlerStatus?.isRunning ? 'crawling…' : 'run crawl'}
          </button>
        </div>
      </header>

      {triggerCrawl.data && (
        <div className="flash green">
          ✓ Crawl complete — <b>{triggerCrawl.data.newJobs}</b> new · <b>{triggerCrawl.data.updated}</b> updated · <b>{triggerCrawl.data.failed}</b> failed
          {triggerCrawl.data.aiScored > 0 && <> · <b>{triggerCrawl.data.aiScored}</b> AI-scored</>}
        </div>
      )}
      {triggerCrawl.isError && (
        <div className="flash red">
          ✗ Crawl failed — {(triggerCrawl.error as Error)?.message ?? 'check the backend is running'}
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
          <input className="filter-input score-input" type="number" min="1" max="20" placeholder="5"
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
              onReview={() => markReviewed.mutate(job.id)}
              onDismiss={() => dismiss.mutate(job.id)}
              onPipeline={stage => setPipeline.mutate({ id: job.id, stage })}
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
  const setPipeline = useMutation(
    ({ id, stage }: { id: string; stage: PipelineStage }) => jobsApi.setPipeline(id, stage),
    { onSuccess: () => qc.invalidateQueries('pipeline') },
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
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function PipelineCard({ job, onMove }: { job: Job; onMove: (s: PipelineStage) => void }) {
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
      <div className="pc-meta">{job.location} · {timeAgo(job.firstSeen)}</div>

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
          <button className="btn ghost xs"
            onClick={() => { setNotesMutation.mutate(notes); setShowNotes(false); }}>
            save
          </button>
        </div>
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
          <input className="filter-input score-input" type="number" min="1" max="20" placeholder="—"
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
function ScorerTab() {
  const qc = useQueryClient();
  const { data: config, isLoading } = useQuery('scorer-config', scorerApi.getConfig);
  const [localConfig, setLocalConfig] = useState<ScorerConfig | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (config && !localConfig) setLocalConfig(JSON.parse(JSON.stringify(config)));
  }, [config]);

  const save = useMutation((c: ScorerConfig) => scorerApi.saveConfig(c), {
    onSuccess: () => { qc.invalidateQueries('scorer-config'); setDirty(false); },
  });
  const rescore = useMutation(scorerApi.rescore);

  if (isLoading || !localConfig) return <Loader />;

  const update = (next: ScorerConfig) => { setLocalConfig(next); setDirty(true); };

  const setSignalField = (i: number, field: keyof SignalConfig, value: SignalConfig[keyof SignalConfig]) => {
    const signals = [...localConfig.signals];
    signals[i] = { ...signals[i], [field]: value };
    update({ ...localConfig, signals });
  };

  const setDqField = (i: number, field: keyof DisqualifierConfig, value: DisqualifierConfig[keyof DisqualifierConfig]) => {
    const dqs = [...localConfig.disqualifiers];
    dqs[i] = { ...dqs[i], [field]: value };
    update({ ...localConfig, disqualifiers: dqs });
  };

  const addSignal = () => update({
    ...localConfig,
    signals: [...localConfig.signals, { pattern: '', score: 1, label: 'New signal', enabled: true }],
  });

  const addDq = () => update({
    ...localConfig,
    disqualifiers: [...localConfig.disqualifiers, { pattern: '', label: 'New disqualifier', enabled: true }],
  });

  const removeSignal = (i: number) => update({ ...localConfig, signals: localConfig.signals.filter((_, j) => j !== i) });
  const removeDq    = (i: number) => update({ ...localConfig, disqualifiers: localConfig.disqualifiers.filter((_, j) => j !== i) });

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
      {rescore.data && (
        <div className="flash green" style={{ marginBottom: 16 }}>
          ✓ Rescore complete — {rescore.data.updated} jobs updated in {rescore.data.durationMs}ms
        </div>
      )}

      <div className="scorer-section">
        <div className="scorer-section-header">
          <span className="scorer-section-title">Signals</span>
          <span className="scorer-section-sub">matched keywords add to a job's score</span>
          <button className="btn ghost xs" onClick={addSignal}>+ add</button>
        </div>
        <div className="scorer-rows">
          {localConfig.signals.map((sig: SignalConfig, i: number) => (
            <div key={i} className={`scorer-row ${sig.enabled ? '' : 'disabled'}`}>
              <input type="checkbox" checked={sig.enabled}
                onChange={e => setSignalField(i, 'enabled', e.target.checked)} />
              <input className="filter-input scorer-label" value={sig.label}
                onChange={e => setSignalField(i, 'label', e.target.value)} placeholder="Label" />
              <input className="filter-input scorer-pattern" value={sig.pattern}
                onChange={e => setSignalField(i, 'pattern', e.target.value)} placeholder="regex pattern" />
              <div className="scorer-score-wrap">
                <span className="filter-label">pts</span>
                <input className="filter-input score-input" type="number" min="-5" max="10" value={sig.score}
                  onChange={e => setSignalField(i, 'score', +e.target.value)} />
              </div>
              <button className="btn ghost xs remove-btn" onClick={() => removeSignal(i)}>✕</button>
            </div>
          ))}
        </div>
      </div>

      <div className="scorer-section">
        <div className="scorer-section-header">
          <span className="scorer-section-title">Disqualifiers</span>
          <span className="scorer-section-sub">matched keywords immediately exclude a job</span>
          <button className="btn ghost xs" onClick={addDq}>+ add</button>
        </div>
        <div className="scorer-rows">
          {localConfig.disqualifiers.map((dq: DisqualifierConfig, i: number) => (
            <div key={i} className={`scorer-row ${dq.enabled ? '' : 'disabled'}`}>
              <input type="checkbox" checked={dq.enabled}
                onChange={e => setDqField(i, 'enabled', e.target.checked)} />
              <input className="filter-input scorer-label" value={dq.label}
                onChange={e => setDqField(i, 'label', e.target.value)} placeholder="Label" />
              <input className="filter-input scorer-pattern" value={dq.pattern}
                onChange={e => setDqField(i, 'pattern', e.target.value)} placeholder="regex pattern" />
              <div className="scorer-score-wrap" style={{ visibility: 'hidden' }}>
                <span className="filter-label">pts</span>
                <input className="filter-input score-input" type="number" value={0} readOnly />
              </div>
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
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ name: '', careersUrl: '', crawlStrategy: 'html', apiEndpoint: '' });
  const addCompany = useMutation(companiesApi.add, {
    onSuccess: () => { qc.invalidateQueries('companies'); setShowForm(false); setForm({ name: '', careersUrl: '', crawlStrategy: 'html', apiEndpoint: '' }); },
  });
  const toggleCompany = useMutation(companiesApi.toggle, {
    onSuccess: () => qc.invalidateQueries('companies'),
  });

  if (isLoading) return <Loader />;
  const filtered = search ? companies?.filter(c => c.name.toLowerCase().includes(search.toLowerCase())) : companies;

  return (
    <div>
      <div className="companies-header">
        <div className="list-meta">{companies?.length} sources · {companies?.filter(c => c.active).length} active</div>
        <button className="btn primary sm" onClick={() => setShowForm(v => !v)}>{showForm ? '✕ cancel' : '+ add'}</button>
      </div>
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
          <button className="btn primary" disabled={!form.name || !form.careersUrl || addCompany.isLoading}
            onClick={() => addCompany.mutate({ name: form.name, careersUrl: form.careersUrl, crawlStrategy: form.crawlStrategy, ...(form.apiEndpoint ? { apiEndpoint: form.apiEndpoint } : {}) })}>
            {addCompany.isLoading ? 'saving…' : 'save source'}
          </button>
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
        <span className="co-strat" style={{ color: col, borderColor: `${col}33`, background: `${col}0f` }}>{c.crawlStrategy}</span>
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
function JobCard({ job, index, onReview, onDismiss, onPipeline }: {
  job: Job; index: number;
  onReview: () => void;
  onDismiss: () => void;
  onPipeline: (s: PipelineStage) => void;
}) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);

  const doAiScore = useMutation(() => jobsApi.aiScore(job.id), {
    onSuccess: (data) => {
      if (data.job) {
        // Optimistically update the cached job in all query lists
        qc.invalidateQueries('matches');
        qc.invalidateQueries('jobs');
      }
    },
  });

  // The primary display score: prefer AI score when available
  const displayScore = job.aiScore ?? job.matchScore;
  const scoreSource = job.aiScore != null ? 'ai' : 'regex';

  // Border/bg driven by display score
  const borderColor = scoreBorderColor(displayScore);
  const bg = scoreBg(displayScore);

  return (
    <div className="jc" style={{ borderLeftColor: borderColor, background: bg, animationDelay: `${index * 35}ms` }}>
      <div className="jc-body">
        <div className="jc-top">
          <div className="jc-title-row">
            <span className="jc-company">{job.company.name}</span>
            <span className="jc-sep">—</span>
            <span className="jc-title">{job.title}</span>
          </div>
          <div className="jc-score-group">
            <span className="jc-score" style={{ color: scoreColor(displayScore) }}>
              {displayScore}
            </span>
            {scoreSource === 'ai' && (
              <span className="ai-score-label">AI</span>
            )}
            {scoreSource === 'regex' && (
              <span className="regex-score-label" title="Regex score — click 🤖 to run AI scoring">
                ~
              </span>
            )}
          </div>
        </div>

        <div className="jc-meta">
          <span>{job.location}</span>
          <span className="dot">·</span>
          <span>{timeAgo(job.firstSeen)}</span>
          {job.pipelineStage !== 'none' && (
            <><span className="dot">·</span>
            <span className="pipeline-tag" style={{ color: PIPELINE_COLORS[job.pipelineStage] }}>
              {PIPELINE_LABELS[job.pipelineStage]}
            </span></>
          )}
        </div>

        {/* AI analysis panel */}
        {job.aiAnalysis && (
          <div className="ai-analysis">
            <div className="ai-fit">{job.aiAnalysis.fit}</div>
            {job.aiAnalysis.concerns && (
              <div className="ai-concern">⚠ {job.aiAnalysis.concerns}</div>
            )}
          </div>
        )}

        {/* On-demand AI score result / error */}
        {doAiScore.data?.skipped && (
          <div className="ai-skip-msg">{doAiScore.data.skipReason}</div>
        )}

        <div className="chips">
          {job.matchReasons?.map(r => <span key={r} className="chip dim">{r}</span>)}
        </div>

        {job.description && (
          <div className="jc-desc-wrap">
            <button className="desc-toggle" onClick={() => setExpanded(v => !v)}>
              {expanded ? '▲ hide description' : '▼ show description'}
            </button>
            {expanded && (
              <div className="jc-desc">
                {job.description.slice(0, 600)}{job.description.length > 600 ? '…' : ''}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="jc-actions">
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn ghost sm">view ↗</a>
        {job.aiScore == null && (
          <button
            className="btn ghost sm"
            disabled={doAiScore.isLoading}
            onClick={() => doAiScore.mutate()}
            title="Score this job with AI"
          >
            {doAiScore.isLoading ? '🤖…' : '🤖'}
          </button>
        )}
        {job.pipelineStage === 'none'
          ? <button className="btn primary sm" onClick={() => onPipeline('interested')}>★ interested</button>
          : <button className="btn ghost sm" style={{ color: PIPELINE_COLORS[job.pipelineStage] }}
              onClick={() => onPipeline('none')}>✕ remove</button>
        }
        <button className="btn ghost sm not-interested" onClick={onDismiss} title="Not interested — hide this job">✕ not interested</button>
        <button className="btn ghost sm" onClick={onReview}>done ✓</button>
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
