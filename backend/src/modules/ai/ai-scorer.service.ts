import Anthropic from '@anthropic-ai/sdk';

export interface AiScoringResult {
  score: number;
  fit: string;
  concerns: string | null;
  skipped: boolean;
  skipReason?: string;
}

const SYSTEM_PROMPT = `You are an expert technical recruiter helping a software engineer evaluate job postings.

You will be given:
1. The candidate's resume (plaintext)
2. A job title and description

Your task: score the fit between candidate and role on a scale of 1–10 and provide brief analysis.

Scoring guide:
9–10: Exceptional fit — stack matches almost exactly, right seniority, would be competitive
7–8:  Strong fit — most requirements met, minor gaps, worth applying
5–6:  Partial fit — some alignment but notable mismatches (wrong stack, seniority gap, etc.)
3–4:  Poor fit — significant mismatches, unlikely to progress
1–2:  No fit — fundamental mismatch (wrong field, severely over/underqualified)

Respond with ONLY valid JSON in this exact shape:
{
  "score": <integer 1–10>,
  "fit": "<1-2 sentences on why this is a good match>",
  "concerns": "<1 sentence on the main concern, or null if none>"
}

Be direct and specific. Reference actual technologies, seniority signals, and requirements from both documents.
Do not be falsely positive. A score of 6 is not a failure — it means "apply if you have time".`;

export class AiScorerService {
  private client: Anthropic | null = null;

  constructor() {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (apiKey) {
      this.client = new Anthropic({ apiKey });
      console.log('[AI] Claude scoring enabled');
    } else {
      console.warn('[AI] ANTHROPIC_API_KEY not set — using regex scoring only');
    }
  }

  isEnabled(): boolean {
    return this.client !== null;
  }

  async scoreJob(title: string, description: string, company: string, resumeText: string): Promise<AiScoringResult> {
    if (!this.client) return { score: 0, fit: '', concerns: null, skipped: true, skipReason: 'ANTHROPIC_API_KEY not configured' };
    if (!resumeText?.trim()) return { score: 0, fit: '', concerns: null, skipped: true, skipReason: 'No resume uploaded — go to the Resume tab to upload one' };

    const userMessage = `## Candidate Resume\n\n${resumeText.slice(0, 3000)}\n\n---\n\n## Job: ${title} at ${company}\n\n${description.slice(0, 3000)}`;

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await this.client.messages.create({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 300,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userMessage }],
        });
        const text = response.content.filter(b => b.type === 'text').map(b => (b as any).text).join('');
        const parsed = JSON.parse(text.replace(/```json\n?|\n?```/g, '').trim());
        return { score: Math.max(1, Math.min(10, Math.round(parsed.score))), fit: parsed.fit ?? '', concerns: parsed.concerns ?? null, skipped: false };
      } catch (err: any) {
        lastErr = err;
        if ((err?.status ?? err?.response?.status) === 429) {
          const wait = [5000, 15000, 30000][attempt] ?? 30000;
          console.warn(`[AI] Rate limited, waiting ${wait / 1000}s (attempt ${attempt + 1}/3)`);
          await sleep(wait);
        } else {
          break;
        }
      }
    }
    console.error(`[AI] Scoring failed for "${title}": ${lastErr?.message}`);
    return { score: 0, fit: '', concerns: null, skipped: true, skipReason: `API error: ${lastErr?.message}` };
  }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
