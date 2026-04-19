import * as fs from 'fs';
import * as path from 'path';

export interface SignalConfig      { pattern: string; score: number; label: string; enabled: boolean; }
export interface DisqualifierConfig { pattern: string; label: string; enabled: boolean; }
export interface ScorerConfig { signals: SignalConfig[]; disqualifiers: DisqualifierConfig[]; updatedAt: string; }

// In Lambda, /var/task is read-only — use /tmp
const CONFIG_FILE = process.env.AWS_LAMBDA_FUNCTION_NAME
  ? '/tmp/scorer-config.json'
  : path.join(process.cwd(), 'data', 'scorer-config.json');

const DEFAULT_CONFIG: Omit<ScorerConfig, 'updatedAt'> = {
  signals: [
    { pattern: '\\b(typescript|ts)\\b',               score: 3, label: 'TypeScript match',          enabled: true },
    { pattern: '\\bnode\\.?js\\b',                    score: 3, label: 'Node.js match',              enabled: true },
    { pattern: '\\breact\\b',                         score: 3, label: 'React match',                enabled: true },
    { pattern: '\\baws\\b|\\bamazon web services\\b', score: 2, label: 'AWS alignment',              enabled: true },
    { pattern: '\\b(postgres|postgresql|sql)\\b',     score: 2, label: 'PostgreSQL/SQL alignment',   enabled: true },
    { pattern: '\\bnestjs\\b',                        score: 2, label: 'NestJS match',               enabled: true },
    { pattern: '\\b(senior|sr\\.?|lead|staff)\\b',   score: 2, label: 'Seniority match',            enabled: true },
    { pattern: '\\bfull.?stack\\b',                   score: 1, label: 'Full-stack role',            enabled: true },
    { pattern: '\\b(graphql|rest api|restful)\\b',    score: 1, label: 'API experience relevant',    enabled: true },
    { pattern: '\\b(docker|kubernetes|k8s)\\b',       score: 1, label: 'DevOps skills relevant',     enabled: true },
  ],
  disqualifiers: [
    { pattern: '\\b(frontend[\\s-]only|front-end only)\\b',       label: 'Frontend-only role', enabled: true },
    { pattern: '\\b(ios|android|mobile[\\s-]only)\\b',            label: 'Mobile-only role',   enabled: true },
    { pattern: '\\b(ruby on rails|\\.net|c#|java spring|php laravel)\\b', label: 'Stack mismatch', enabled: true },
    { pattern: '\\b(intern|internship|entry.?level|junior|jr\\.)\\b', label: 'Too junior',     enabled: true },
    { pattern: '\\b(principal|distinguished|vp of engineering|cto)\\b', label: 'Too senior',   enabled: true },
  ],
};

export class ScorerConfigService {
  load(): ScorerConfig {
    if (!fs.existsSync(CONFIG_FILE)) return { ...DEFAULT_CONFIG, updatedAt: new Date().toISOString() };
    try {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    } catch {
      console.warn('[Scorer] scorer-config.json is corrupt — using defaults');
      return { ...DEFAULT_CONFIG, updatedAt: new Date().toISOString() };
    }
  }

  save(config: ScorerConfig): ScorerConfig {
    const dir = path.dirname(CONFIG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const toSave = { ...config, updatedAt: new Date().toISOString() };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(toSave, null, 2));
    return toSave;
  }

  buildScorerFunctions(config: ScorerConfig) {
    return {
      signals:      config.signals.filter(s => s.enabled).map(s => ({ pattern: new RegExp(s.pattern, 'i'), score: s.score, label: s.label })),
      disqualifiers: config.disqualifiers.filter(d => d.enabled).map(d => ({ pattern: new RegExp(d.pattern, 'i'), label: d.label })),
    };
  }
}
