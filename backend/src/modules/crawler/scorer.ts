/**
 * Scoring engine for job relevance matching.
 * Scores are based on the candidate's stack: TypeScript, Node.js, React, PostgreSQL, AWS
 */

export interface ScoringResult {
  score: number;
  reasons: string[];
  disqualified: boolean;
}

const SIGNALS = [
  // +3 signals
  { pattern: /\b(typescript|ts)\b/i, score: 3, label: 'TypeScript match' },
  { pattern: /\bnode\.?js\b/i, score: 3, label: 'Node.js match' },
  { pattern: /\breact\b/i, score: 3, label: 'React match' },

  // +2 signals
  { pattern: /\baws\b|\bamazon web services\b/i, score: 2, label: 'AWS alignment' },
  { pattern: /\b(postgres|postgresql|sql)\b/i, score: 2, label: 'PostgreSQL/SQL alignment' },
  { pattern: /\bnestjs\b/i, score: 2, label: 'NestJS match' },
  { pattern: /\b(senior|sr\.?|lead|staff)\b/i, score: 2, label: 'Seniority match' },

  // +1 signals
  { pattern: /\bfull.?stack\b/i, score: 1, label: 'Full-stack role' },
  { pattern: /\b(graphql|rest api|restful)\b/i, score: 1, label: 'API experience relevant' },
  { pattern: /\b(docker|kubernetes|k8s)\b/i, score: 1, label: 'DevOps skills relevant' },
];

const DISQUALIFIERS = [
  // Hard disqualifiers — frontend only
  { pattern: /\b(frontend[\s-]only|front-end only)\b/i, label: 'Frontend-only role' },
  { pattern: /\b(ios|android|mobile[\s-]only)\b/i, label: 'Mobile-only role' },
  // Stack mismatch
  { pattern: /\b(ruby on rails|\.net|c#|java spring|php laravel)\b/i, label: 'Stack mismatch' },
  // Seniority mismatch
  { pattern: /\b(intern|internship|entry.?level|junior|jr\.)\b/i, label: 'Too junior' },
  { pattern: /\b(principal|distinguished|vp of engineering|cto)\b/i, label: 'Too senior' },
];

const ROLE_KEYWORDS = [
  /full.?stack/i,
  /software engineer/i,
  /backend engineer/i,
  /node\.?js engineer/i,
  /platform engineer/i,
];

export function scoreJob(title: string, description: string): ScoringResult {
  const text = `${title} ${description}`;
  let score = 0;
  const reasons: string[] = [];

  // Check disqualifiers first
  for (const dq of DISQUALIFIERS) {
    if (dq.pattern.test(text)) {
      return { score: -10, reasons: [`DISQUALIFIED: ${dq.label}`], disqualified: true };
    }
  }

  // Require role to be at least loosely full-stack/backend
  const roleMatch = ROLE_KEYWORDS.some((r) => r.test(title));
  if (!roleMatch) {
    score -= 2; // penalize unclear titles
  }

  // Apply positive signals
  const seen = new Set<string>();
  for (const signal of SIGNALS) {
    if (signal.pattern.test(text) && !seen.has(signal.label)) {
      score += signal.score;
      reasons.push(signal.label);
      seen.add(signal.label);
    }
  }

  return { score, reasons, disqualified: false };
}
