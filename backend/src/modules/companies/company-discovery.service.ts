import Anthropic from '@anthropic-ai/sdk';
import { CompaniesService } from './companies.service';
import { ResumeService } from '../resume/resume.service';
import { ScorerConfigService } from '../scorer/scorer-config.service';

export interface CompanySuggestion {
  name: string;
  careersUrl: string;
  crawlStrategy: 'greenhouse' | 'lever' | 'ashby' | 'html';
  apiEndpoint: string | null;
  reason: string;
  industry: string | null;
  /** Source tag: 'HN' for HN thread results, seed company name for competitor expansion */
  via?: string;
}

// ─── Focus presets ────────────────────────────────────────────────────────────
export interface FocusPreset {
  id: string;
  label: string;
  prompt: string;
}

export const FOCUS_PRESETS: FocusPreset[] = [
  {
    id: 'seed',
    label: 'Seed / Series A startups',
    prompt: 'Focus on seed-stage and Series A startups with fewer than 50 engineers that have a remote-first culture. Prioritise companies that move fast and have interesting technical challenges.',
  },
  {
    id: 'series-bc',
    label: 'Series B–C growth stage',
    prompt: 'Focus on Series B and Series C companies (50–300 engineers) that are scaling their engineering team and hiring senior engineers. They should have strong remote policies.',
  },
  {
    id: 'mid-size',
    label: 'Mid-size tech (300–2k eng)',
    prompt: 'Focus on established mid-size tech companies (300–2000 total employees) known for excellent remote engineering culture, strong eng brand, and good compensation.',
  },
  {
    id: 'enterprise',
    label: 'Enterprise / public companies',
    prompt: 'Focus on large public companies or well-known enterprises (2000+ employees) that have explicitly embraced remote work for their engineering teams and pay competitively.',
  },
  {
    id: 'devtools',
    label: 'Developer tools & infra',
    prompt: 'Focus on developer-tooling, infrastructure, observability, CI/CD, platform-engineering, and open-source-backed companies. These should be companies that engineers love to work for.',
  },
  {
    id: 'fintech',
    label: 'Fintech & payments',
    prompt: 'Focus on fintech, payments, billing, banking-as-a-service, and financial infrastructure companies that have strong full-stack or backend engineering needs.',
  },
  {
    id: 'ecommerce',
    label: 'E-commerce & retail tech',
    prompt: 'Focus on e-commerce platforms, retail technology, merchant tooling, and commerce infrastructure companies — including headless commerce, fulfilment tech, and marketplace platforms.',
  },
  {
    id: 'ai-native',
    label: 'AI-native & LLM companies',
    prompt: 'Focus on AI-native startups and companies building LLM applications, AI APIs, RAG pipelines, or AI-powered SaaS products. Not pure ML-research labs — product companies that need full-stack engineers.',
  },
  {
    id: 'b2b-saas',
    label: 'B2B SaaS & PLG',
    prompt: 'Focus on B2B SaaS companies with product-led growth models — CRM, HR tech, productivity, analytics, project management, or any vertical SaaS with a strong engineering culture.',
  },
  {
    id: 'yc-recent',
    label: 'Recent YC portfolio',
    prompt: 'Focus on Y Combinator portfolio companies from recent batches (W23, S23, W24, S24, W25). These are seed to Series A stage. Prioritise companies that have grown past initial YC funding and are now scaling their engineering team.',
  },
  {
    id: 'recently-funded',
    label: 'Recently funded (Series A–C)',
    prompt: 'Focus on startups that announced a Series A, B, or C funding round in the last 12 months. They are actively growing headcount. Look across fintech, devtools, AI/ML, e-commerce, and SaaS verticals.',
  },
  {
    id: 'open-source',
    label: 'Open-source backed',
    prompt: 'Focus on companies built around or closely supporting open-source projects — databases, infrastructure, developer platforms, and tooling. Examples of the archetype: HashiCorp, Elastic, Grafana Labs, Supabase, PlanetScale, Neon, Turso, Temporal, Dagger.',
  },
  {
    id: 'remote-first',
    label: 'Remote-first from day one',
    prompt: 'Focus on companies founded as fully distributed with no physical headquarters. They tend to have excellent async culture, strong documentation practices, competitive salaries to attract global talent, and flexible working hours.',
  },
];

// ─── System prompt (shared by all calls including competitor expansion) ────────
const SYSTEM_PROMPT = `You are a technical recruiting expert helping a software engineer discover companies to monitor for job openings.

Given the candidate's profile, suggest companies that are:
1. Known to hire for their tech stack
2. Remote-friendly (fully remote or remote-ok)
3. Not already in their monitoring list
4. A genuine fit for the specified focus tier/vertical

For each company, you must provide accurate ATS information:
- Greenhouse: boards.greenhouse.io/v1/boards/{slug} API
- Lever: jobs.lever.co/{slug} public JSON API
- Ashby: api.ashbyhq.com/posting-api/job-board/{slug} GraphQL API
- html: use when none of the above apply (careers page scrape)

Respond with ONLY valid JSON in this exact shape — no markdown, no explanation:
{
  "suggestions": [
    {
      "name": "Company Name",
      "careersUrl": "https://company.com/careers",
      "crawlStrategy": "greenhouse",
      "apiEndpoint": "companyslug",
      "industry": "Developer tooling",
      "reason": "One sentence on why this fits the candidate's profile."
    }
  ]
}

The "industry" field should be a short (1–3 word) label such as: "Developer tooling", "Fintech", "E-commerce", "AI / ML platform", "DevOps / infra", "Healthcare tech", "EdTech", "SaaS / B2B", "Cybersecurity", "Open-source", etc.`;

// ─── Competitor expansion prompt ──────────────────────────────────────────────
const COMPETITOR_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

IMPORTANT: You are performing a ONE-LEVEL competitor expansion. You will receive a list of seed companies. For each seed, identify 2–3 direct competitors. Do NOT suggest competitors of the competitors you return — expansion stops here.`;

export class CompanyDiscoveryService {
  private client: Anthropic | null = null;

  constructor(
    private readonly companiesService: CompaniesService,
    private readonly resumeService: ResumeService,
    private readonly scorerConfigService: ScorerConfigService,
  ) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (apiKey) this.client = new Anthropic({ apiKey });
  }

  isEnabled(): boolean {
    return this.client !== null;
  }

  // ── Single focused call ────────────────────────────────────────────────────
  async suggest(userContext?: string): Promise<CompanySuggestion[]> {
    if (!this.client) throw new Error('ANTHROPIC_API_KEY not configured');

    const [signals, config, existing] = await Promise.all([
      Promise.resolve(this.resumeService.loadSignals()),
      Promise.resolve(this.scorerConfigService.load()),
      this.companiesService.findAll(),
    ]);

    const existingLower = new Set(existing.map(c => c.name.toLowerCase()));
    const profile = this.buildProfile(signals, config, existing.map(c => c.name));

    const userMessage = [
      profile,
      userContext ? `## Additional context\n${userContext}` : '',
      `Suggest 12 companies. Prioritise niche/specialist companies that precisely match this stack over generic big-tech names.`,
    ].filter(Boolean).join('\n\n');

    const initial = (await this.callClaude(userMessage)).filter(s => !existingLower.has(s.name.toLowerCase()));

    // Expand with one level of competitor discovery (never recurses)
    const competitors = await this.expandWithCompetitors(initial, existingLower, profile);

    return dedup([...initial, ...competitors]);
  }

  // ── Batch focused calls (parallel) ────────────────────────────────────────
  async suggestBatch(focusIds: string[], userContext?: string): Promise<CompanySuggestion[]> {
    if (!this.client) throw new Error('ANTHROPIC_API_KEY not configured');

    const presets = focusIds
      .map(id => FOCUS_PRESETS.find(p => p.id === id))
      .filter((p): p is FocusPreset => p != null);

    if (!presets.length) return this.suggest(userContext);

    const [signals, config, existing] = await Promise.all([
      Promise.resolve(this.resumeService.loadSignals()),
      Promise.resolve(this.scorerConfigService.load()),
      this.companiesService.findAll(),
    ]);

    const existingLower = new Set(existing.map(c => c.name.toLowerCase()));
    const profile = this.buildProfile(signals, config, existing.map(c => c.name));

    console.log(`[Discovery] Batch: ${presets.length} focus(es) in parallel`);

    const batches = await Promise.allSettled(
      presets.map(preset => {
        const userMessage = [
          profile,
          `## Focus for this batch\n${preset.prompt}`,
          userContext ? `## Additional context from user\n${userContext}` : '',
          `Suggest 8 companies that match this specific focus. Return only companies not already in the "Already Monitoring" list above.`,
        ].filter(Boolean).join('\n\n');

        return this.callClaude(userMessage);
      })
    );

    // Merge initial results, dedup against existing
    const seen = new Set(existingLower);
    const initial: CompanySuggestion[] = [];
    for (const result of batches) {
      if (result.status === 'rejected') {
        console.warn('[Discovery] Batch call failed:', result.reason);
        continue;
      }
      for (const s of result.value) {
        const key = s.name.toLowerCase();
        if (!seen.has(key)) { seen.add(key); initial.push(s); }
      }
    }

    console.log(`[Discovery] Batch complete — ${initial.length} unique initial suggestions`);

    // One level of competitor expansion (structurally non-recursive: calls callClaude, not suggestBatch)
    const competitors = await this.expandWithCompetitors(initial, seen, profile);

    return dedup([...initial, ...competitors]);
  }

  // ── Competitor expansion ───────────────────────────────────────────────────
  // Takes the INITIAL suggestions, picks a diverse set of seeds (≤10), fires
  // ONE Claude call asking for 2–3 competitors per seed. Never calls suggest()
  // or suggestBatch() — this is the structural recursion guard.
  private async expandWithCompetitors(
    initial: CompanySuggestion[],
    excluded: Set<string>,          // already-monitored + initial set
    profile: string,
  ): Promise<CompanySuggestion[]> {
    if (!initial.length) return [];

    // Pick up to 10 diverse seeds (max 2 per industry) so the prompt stays tight
    const seeds = selectDiverseSeeds(initial, 10);
    const exclusionList = [...excluded].join(', ') || 'None';

    // Build a lookup so we can tag results with their seed after the call
    const seedNames = seeds.map(s => s.name);

    const seedLines = seeds
      .map(s => `- ${s.name} (${s.industry ?? 'tech'})`)
      .join('\n');

    const userMessage = [
      profile,
      `## Seed companies — find direct competitors for each`,
      seedLines,
      ``,
      `## Full exclusion list (do NOT suggest any of these)`,
      `This includes both currently monitored companies AND the seed companies above:`,
      exclusionList,
      ``,
      `For each seed company, suggest 2–3 direct competitors that:`,
      `1. Operate in the same market segment as that seed`,
      `2. Match the candidate's tech stack and profile`,
      `3. Are remote-friendly`,
      `4. Are NOT in the exclusion list`,
      ``,
      `Start the "reason" field with "Competitor of <SeedName> — " so we know which seed it relates to.`,
      `Return up to 25 total competitor suggestions. Do NOT suggest competitors of competitors.`,
    ].join('\n');

    console.log(`[Discovery] Expanding competitors for ${seeds.length} seed companies...`);

    try {
      const results = await this.callClaude(userMessage, COMPETITOR_SYSTEM_PROMPT);

      // Parse the seed name out of the reason prefix and tag via accordingly
      const tagged = results.map(s => {
        const match = s.reason.match(/^Competitor of ([^—–-]+)/i);
        const seedHint = match ? match[1].trim() : null;
        // Find the closest seed name (case-insensitive prefix match)
        const via = seedHint
          ? (seedNames.find(n => n.toLowerCase().startsWith(seedHint.toLowerCase().slice(0, 6))) ?? seedHint)
          : undefined;
        return via ? { ...s, via } : s;
      });

      const fresh = tagged.filter(s => !excluded.has(s.name.toLowerCase()));
      console.log(`[Discovery] Competitor expansion — ${fresh.length} new suggestions`);
      return fresh;
    } catch (err: any) {
      console.warn('[Discovery] Competitor expansion failed:', err.message);
      return [];
    }
  }

  // ── Shared helpers ─────────────────────────────────────────────────────────
  private buildProfile(signals: any, config: any, existingNames: string[]): string {
    const techStack = signals?.techStack?.length
      ? signals.techStack.join(', ')
      : config.signals.filter((s: any) => s.enabled).map((s: any) => s.label).join(', ');

    const seniority = signals?.seniorityLevel && signals.seniorityLevel !== 'Unknown'
      ? signals.seniorityLevel
      : 'Mid-to-Senior';

    const yearsExp = signals?.yearsExperience
      ? `~${signals.yearsExperience} years`
      : 'not specified';

    const activeSignals = config.signals
      .filter((s: any) => s.enabled)
      .map((s: any) => s.label)
      .join(', ');

    return [
      `## Candidate Profile`,
      `- Tech stack: ${techStack}`,
      `- Seniority: ${seniority}`,
      `- Experience: ${yearsExp}`,
      `- Key signals: ${activeSignals}`,
      `- Requires: remote-friendly roles`,
      ``,
      `## Already Monitoring (do NOT suggest these)`,
      existingNames.length ? existingNames.join(', ') : 'None yet',
    ].join('\n');
  }

  private async callClaude(userMessage: string, systemPrompt = SYSTEM_PROMPT): Promise<CompanySuggestion[]> {
    const response = await this.client!.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 2500,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const text = response.content
      .filter(b => b.type === 'text')
      .map(b => (b as any).text)
      .join('');

    const clean = text.replace(/```json\n?|\n?```/g, '').trim();
    const parsed = JSON.parse(clean);

    return (parsed.suggestions ?? [])
      .filter((s: any) => s.name && s.careersUrl)
      .map((s: any) => ({
        name:          s.name,
        careersUrl:    s.careersUrl,
        crawlStrategy: ['greenhouse', 'lever', 'ashby', 'html'].includes(s.crawlStrategy) ? s.crawlStrategy : 'html',
        apiEndpoint:   s.apiEndpoint ?? null,
        industry:      s.industry ?? null,
        reason:        s.reason ?? '',
      }));
  }
}

// ─── Utilities ────────────────────────────────────────────────────────────────

// Pick up to `max` diverse seeds — at most 2 per unique industry label.
// This keeps the competitor expansion prompt compact regardless of batch size.
function selectDiverseSeeds(suggestions: CompanySuggestion[], max: number): CompanySuggestion[] {
  const countByIndustry = new Map<string, number>();
  const result: CompanySuggestion[] = [];

  for (const s of suggestions) {
    if (result.length >= max) break;
    const key = (s.industry ?? 'other').toLowerCase();
    const count = countByIndustry.get(key) ?? 0;
    if (count < 2) {
      countByIndustry.set(key, count + 1);
      result.push(s);
    }
  }
  return result;
}

// Dedup a combined list by lowercase name (first occurrence wins).
function dedup(suggestions: CompanySuggestion[]): CompanySuggestion[] {
  const seen = new Set<string>();
  return suggestions.filter(s => {
    const key = s.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
