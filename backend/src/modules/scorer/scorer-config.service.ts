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
    { pattern: '\\b(typescript|ts)\\b',                                                                                      score: 5, label: 'TypeScript',                  enabled: true },
    { pattern: '\\b(startup|series [a-c]|seed.?stage|growth.?stage|early.?stage|scale.?up)\\b',                              score: 4, label: 'Growth-stage company',         enabled: true },
    { pattern: '\\b(ai.?powered|ai.?native|llm|large language model|openai|claude|gpt|generative ai|ai integration)\\b',     score: 4, label: 'AI/LLM integration',           enabled: true },
    { pattern: '\\bnode\\.?js\\b',                                                                                            score: 3, label: 'Node.js',                      enabled: true },
    { pattern: '\\breact(js|\\.js)?\\b',                                                                                      score: 3, label: 'React',                        enabled: true },
    { pattern: '\\b(remote|remote.?first|fully remote|work from anywhere|distributed team)\\b',                               score: 3, label: 'Remote position',              enabled: true },
    { pattern: '\\b(shopify|bigcommerce|e-?commerce|ecommerce|retail tech|commerce platform|merchant platform)\\b',           score: 3, label: 'E-commerce domain',            enabled: true },
    { pattern: '\\b(angular|angularjs)\\b',                                                                                   score: 2, label: 'Angular',                      enabled: true },
    { pattern: '\\b(aws|amazon web services)\\b',                                                                             score: 2, label: 'AWS',                          enabled: true },
    { pattern: '\\b(postgres|postgresql|sql)\\b',                                                                             score: 2, label: 'PostgreSQL/SQL',               enabled: true },
    { pattern: '\\bredis\\b',                                                                                                 score: 2, label: 'Redis',                        enabled: true },
    { pattern: '\\b(billing|subscriptions?|payments?|invoic|recurly|stripe|chargebee|revenue recognition)\\b',                score: 2, label: 'Billing/payments',             enabled: true },
    { pattern: '\\b(nestjs|express|hono|fastify|tsoa)\\b',                                                                   score: 2, label: 'Node.js framework',            enabled: true },
    { pattern: '\\b(senior|sr\\.?|lead engineer|lead developer)\\b',                                                         score: 2, label: 'Seniority match',              enabled: true },
    { pattern: '\\bfull.?stack\\b',                                                                                           score: 1, label: 'Full-stack role',              enabled: true },
    { pattern: '\\b(graphql|rest api|restful)\\b',                                                                            score: 1, label: 'API experience',               enabled: true },
    { pattern: '\\b(docker|kubernetes|k8s|ecs|fargate|lambda)\\b',                                                           score: 1, label: 'Container/serverless infra',   enabled: true },
    { pattern: '\\b(terraform|infrastructure as code|iac|cloudformation|pulumi)\\b',                                         score: 1, label: 'Infrastructure as code',       enabled: true },
    { pattern: '\\b(data pipeline|ingestion|event.?driven|webhook|message queue|sqs|kafka)\\b',                              score: 1, label: 'Data pipeline experience',      enabled: true },
    { pattern: '\\b(performance|scalab|high.?throughput|query optimization|indexing)\\b',                                    score: 1, label: 'Performance/scalability focus', enabled: true },
  ],
  disqualifiers: [
    { pattern: '\\b(on.?site only|in.?office (required|only|full.?time)|no remote|hybrid required|must be (local|on.?site|in.?office)|relocation required|not remote eligible)\\b', label: 'On-site only',           enabled: true },
    { pattern: '\\b(frontend[\\s-]only|front-end only|ui[\\s-]only)\\b',                                                     label: 'Frontend-only role',     enabled: true },
    { pattern: '\\b(ios|android|mobile[\\s-]only)\\b',                                                                       label: 'Mobile-only role',       enabled: true },
    { pattern: '\\b(ruby on rails|\\.net framework|c#|java spring|php laravel)\\b',                                          label: 'Stack mismatch',         enabled: true },
    { pattern: '\\b(intern|internship|entry.?level|jr\\.? |junior developer)\\b',                                            label: 'Too junior',             enabled: true },
    { pattern: '\\b(principal engineer|distinguished engineer|vp of engineering|chief technology officer|engineering director)\\b', label: 'Too senior/executive', enabled: true },
    { pattern: '\\b(blockchain|crypto(currency)?|web3|defi|nft|solidity|ethereum|smart contract)\\b',                        label: 'Blockchain/crypto',      enabled: true },
    { pattern: '\\b(data scientist|machine learning engineer|ml engineer|deep learning engineer|computer vision engineer|nlp engineer|research scientist|model training)\\b', label: 'ML research role', enabled: true },
    { pattern: '\\b(embedded systems|firmware|fpga|bare.?metal|rtos|microcontroller|device driver)\\b',                      label: 'Embedded/firmware',      enabled: true },
    { pattern: '\\b(game development|game engine|unity3d|unreal engine|gamedev|game studio)\\b',                             label: 'Gaming industry',        enabled: true },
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

  /**
   * Dynamic dismissal threshold: a job must score at least this many points to
   * stay active after a rescore. Scales proportionally with the total possible
   * signal score so the bar rises automatically when new signals are added.
   *
   * Ratio defaults to 20% of the max possible score. Override via
   * RESCORE_THRESHOLD_RATIO env var (0–1, e.g. "0.25" for 25%).
   */
  computeThreshold(config: ScorerConfig): number {
    const ratio = parseFloat(process.env.RESCORE_THRESHOLD_RATIO ?? '0.20');
    const maxScore = config.signals
      .filter(s => s.enabled)
      .reduce((sum, s) => sum + s.score, 0);
    const threshold = Math.ceil(maxScore * ratio);
    console.log(`[Scorer] threshold=${threshold} (${Math.round(ratio * 100)}% of max ${maxScore})`);
    return Math.max(1, threshold);
  }

  buildScorerFunctions(config: ScorerConfig) {
    return {
      signals:      config.signals.filter(s => s.enabled).map(s => ({ pattern: new RegExp(s.pattern, 'i'), score: s.score, label: s.label })),
      disqualifiers: config.disqualifiers.filter(d => d.enabled).map(d => ({ pattern: new RegExp(d.pattern, 'i'), label: d.label })),
    };
  }
}
