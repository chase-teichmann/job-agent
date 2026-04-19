import * as fs from 'fs';
import * as path from 'path';

export interface ResumeSignals {
  techStack: string[];
  seniorityLevel: string;
  yearsExperience: number | null;
  extractedAt: string;
  rawText: string;
}

// Grouped signal patterns — order matters (first match wins for seniority)
const TECH_PATTERNS: { label: string; pattern: RegExp }[] = [
  { label: 'TypeScript', pattern: /\btypescript\b/i },
  { label: 'Node.js', pattern: /\bnode\.?js\b/i },
  { label: 'React', pattern: /\breact\b/i },
  { label: 'PostgreSQL', pattern: /\b(postgres|postgresql)\b/i },
  { label: 'AWS', pattern: /\b(aws|amazon web services)\b/i },
  { label: 'NestJS', pattern: /\bnestjs\b/i },
  { label: 'GraphQL', pattern: /\bgraphql\b/i },
  { label: 'Docker', pattern: /\bdocker\b/i },
  { label: 'Kubernetes', pattern: /\b(kubernetes|k8s)\b/i },
  { label: 'Redis', pattern: /\bredis\b/i },
  { label: 'Next.js', pattern: /\bnext\.?js\b/i },
  { label: 'Terraform', pattern: /\bterraform\b/i },
  { label: 'CI/CD', pattern: /\b(ci\/cd|github actions|gitlab ci|circleci)\b/i },
  { label: 'REST API', pattern: /\b(rest api|restful|openapi)\b/i },
  { label: 'Microservices', pattern: /\bmicroservices?\b/i },
  { label: 'SQL', pattern: /\bsql\b/i },
  { label: 'MongoDB', pattern: /\bmongodb\b/i },
  { label: 'Python', pattern: /\bpython\b/i },
  { label: 'Go', pattern: /\bgolang?\b/i },
];

const SENIORITY_PATTERNS = [
  { level: 'Staff', pattern: /\bstaff engineer\b/i },
  { level: 'Lead', pattern: /\b(tech lead|lead engineer|engineering lead)\b/i },
  { level: 'Senior', pattern: /\b(senior|sr\.)\b.*engineer/i },
  { level: 'Mid', pattern: /\b(software engineer|full.?stack engineer)\b/i },
];

const YEARS_PATTERN = /(\d+)\+?\s+years?\s+(of\s+)?(software|engineering|professional|development)/i;

// In Lambda, /var/task is read-only — use /tmp for writable storage
const SIGNALS_FILE = process.env.AWS_LAMBDA_FUNCTION_NAME
  ? '/tmp/resume-signals.json'
  : path.join(process.cwd(), 'data', 'resume-signals.json');

export class ResumeService {
  extractSignals(text: string): ResumeSignals {
    const techStack = TECH_PATTERNS
      .filter(({ pattern }) => pattern.test(text))
      .map(({ label }) => label);

    const seniorityMatch = SENIORITY_PATTERNS.find(({ pattern }) => pattern.test(text));
    const seniorityLevel = seniorityMatch?.level ?? 'Unknown';

    const yearsMatch = text.match(YEARS_PATTERN);
    const yearsExperience = yearsMatch ? parseInt(yearsMatch[1], 10) : null;

    return {
      techStack,
      seniorityLevel,
      yearsExperience,
      extractedAt: new Date().toISOString(),
      rawText: text.slice(0, 5000), // store first 5k chars for reference
    };
  }

  saveSignals(signals: ResumeSignals): void {
    const dir = path.dirname(SIGNALS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SIGNALS_FILE, JSON.stringify(signals, null, 2));
  }

  loadSignals(): ResumeSignals | null {
    if (!fs.existsSync(SIGNALS_FILE)) return null;
    try {
      return JSON.parse(fs.readFileSync(SIGNALS_FILE, 'utf-8'));
    } catch {
      // Corrupt or unreadable file — treat as no resume uploaded
      return null;
    }
  }
}
