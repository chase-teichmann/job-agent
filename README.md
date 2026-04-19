# job-agent

Autonomous full-stack job discovery agent. Crawls 60 company career pages every 5 hours, scores each job against your stack, and surfaces only the matches worth reviewing.

Built with the same stack it targets: NestJS · TypeScript · PostgreSQL · React · AWS.

---

## How it works

1. A cron job fires every 5 hours and iterates all active companies
2. Each company is crawled using its configured strategy (Greenhouse API, Lever API, Ashby GraphQL, or generic HTML)
3. For HTML companies, job links are extracted and each promising page is deep-fetched to get a full description
4. Every job is scored against a weighted signal list. Score < 5 → discarded
5. New jobs are stored. Existing jobs are deduplicated by URL; description changes are detected via MD5 hash
6. A separate daily cron re-checks jobs older than 14 days and marks expired ones
7. A daily digest fires at 8am — to Slack if configured, otherwise logged to console

---

## Stack

| Layer | Tech |
|---|---|
| Backend API | NestJS 10 · TypeScript 5 |
| ORM | TypeORM 0.3 · PostgreSQL 16 |
| Scheduler | `@nestjs/schedule` (cron) |
| HTML parsing | Cheerio |
| Frontend | React 18 · Vite 5 · React Query 3 |
| Infrastructure | AWS CDK v2 (ECS Fargate + RDS + S3/CloudFront) |
| Local DB | Docker Compose |

---

## Quick start

### Prerequisites
- **Node.js 20+** — `node --version` to check
- **Docker Desktop** — for the local Postgres container

### Option A — one command (recommended)

```bash
bash setup.sh
```

The script checks prerequisites, installs all dependencies, copies `.env` files, starts Postgres, waits for it to be ready, and seeds the database. When it finishes, run `npm run dev`.

### Option B — manual steps

### 1. Install dependencies

Install each package in its own directory. The root `npm install` only installs `concurrently`.

```bash
cd backend && npm install
cd ../frontend && npm install
cd ..
```

### 2. Configure environment

```bash
cp backend/.env.example backend/.env
```

The defaults in `.env.example` match the docker-compose Postgres config exactly — no edits needed for local dev. The file is pre-commented with what to change before deploying.

### 3. Start Postgres

```bash
docker-compose up -d
```

Wait ~3 seconds for Postgres to be ready before the next step. You can verify with `docker-compose ps` — status should be `healthy` or `running`.

### 4. Seed the database

```bash
cd backend && npm run seed && cd ..
```

This creates the schema (TypeORM auto-sync) and inserts 60 pre-configured companies. Output should end with `✅ Seed complete` and `✅ Full-text GIN index ready`. Safe to re-run — it's idempotent.

**If you see `ECONNREFUSED`:** Postgres isn't up yet. Wait a few seconds and retry.

### 5. Start everything

```bash
npm run dev
```

This starts both servers via `concurrently`.

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| REST API | http://localhost:3001/api |
| Swagger docs | http://localhost:3001/api/docs |

The first page load may take 2–3 seconds while Vite compiles. The API is ready when you see `🚀 Job Agent API running`.

### 6. Run your first crawl

Click **run crawl** in the UI header, or:

```bash
curl -X POST http://localhost:3001/api/crawler/run
```

The first crawl takes a few minutes — HTML-strategy companies fetch individual job pages. Watch the backend terminal for progress logs. New matches appear in the **Matches** tab.

---

## Troubleshooting

**`bash: setup.sh: command not found`**
Make sure you're in the project root directory: `cd job-agent && bash setup.sh`

**Windows**
`setup.sh` is a bash script. Run it inside WSL2 (Windows Subsystem for Linux).
Install WSL2: https://learn.microsoft.com/en-us/windows/wsl/install
Then open a WSL terminal, navigate to the project folder, and run `bash setup.sh`.
If you prefer not to use WSL, follow the manual steps in Option B instead.

**`ECONNREFUSED` when running seed**
Postgres isn't ready yet. Wait a few seconds and re-run `cd backend && npm run seed`.
Check it's running: `docker-compose ps` — status should show `running` or `healthy`.

**`cannot find module '../../shared/types'`**
You're running the frontend TypeScript compiler directly. Vite resolves the relative path correctly at runtime — this is a type-check-only issue. Run `npm run dev` from the project root, not `tsc` directly.

**API returns 401 Unauthorized**
`API_KEY` is set in `backend/.env` but not in `frontend/.env.local` (or vice versa).
Either clear `API_KEY` in `.env` for local dev, or set matching values in both files.

**Port 5432 already in use**
Another Postgres instance is running locally. Either stop it, or change `DB_PORT` in `docker-compose.yml` and `backend/.env` to an unused port (e.g. `5433`).

**Port 3001 or 5173 already in use**
Change `PORT=3002` in `backend/.env` and update `vite.config.ts` proxy target to match.

**Crawl finds zero jobs**
Normal on first run — the cron fires every 5 hours. Trigger manually: click **run crawl** in the UI or `curl -X POST http://localhost:3001/api/crawler/run`. Watch the backend terminal for per-company progress.

---

## Environment variables

All variables live in `backend/.env`. Copy from `backend/.env.example`.

| Variable | Default | Description |
|---|---|---|
| `DB_HOST` | `localhost` | Postgres host |
| `DB_PORT` | `5432` | Postgres port |
| `DB_USERNAME` | `postgres` | Postgres user |
| `DB_PASSWORD` | `postgres` | Postgres password |
| `DB_NAME` | `job_agent` | Database name |
| `PORT` | `3001` | API listen port |
| `NODE_ENV` | `development` | `development` enables DB auto-sync and query logging |
| `MIN_MATCH_SCORE` | `5` | Minimum score to store a job |
| `JOB_FRESHNESS_HOURS` | `72` | Hours a job is considered "fresh" for Top Matches |
| `JOB_STALE_DAYS` | `14` | Days before a job is re-checked for expiry |
| `MAX_RETRIES` | `3` | HTTP retry attempts per request |
| `SLACK_WEBHOOK_URL` | _(empty)_ | Incoming webhook URL for daily digest |

---

## API reference

All routes are prefixed `/api`. Full interactive docs at `/api/docs` (Swagger).

### Jobs

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/jobs/matches` | Unreviewed, active, high-score jobs seen within `JOB_FRESHNESS_HOURS` |
| `GET` | `/api/jobs?page=1&limit=20` | Paginated full job list |
| `GET` | `/api/jobs/stats` | Counts: total, active, unreviewed, expired |
| `PATCH` | `/api/jobs/:id/reviewed` | Mark a job as reviewed |

### Companies

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/companies` | All tracked companies |
| `POST` | `/api/companies` | Add or update a company |

### Crawler

| Method | Route | Description |
|---|---|---|
| `POST` | `/api/crawler/run` | Trigger a full crawl immediately |
| `GET` | `/api/crawler/status` | Returns `{ isRunning: boolean }` |

### Resume

| Method | Route | Description |
|---|---|---|
| `POST` | `/api/resume/upload` | Upload `.txt` resume (multipart/form-data, max 2MB) |
| `GET` | `/api/resume/signals` | Get currently stored resume signals |

### Digest

| Method | Route | Description |
|---|---|---|
| `POST` | `/api/digest/send` | Send digest now (Slack or console log) |

---

## Project structure

```
job-agent/
├── backend/
│   ├── Dockerfile
│   ├── .env.example
│   ├── data/                           # resume-signals.json written here at runtime
│   └── src/
│       ├── app.module.ts               # root module — wires everything together
│       ├── main.ts                     # bootstrap, CORS, Swagger, ValidationPipe
│       ├── modules/
│       │   ├── crawler/
│       │   │   ├── crawler.service.ts  # cron every 5h, two-pass scoring loop
│       │   │   ├── crawler.controller.ts
│       │   │   ├── crawler.module.ts
│       │   │   ├── stale-checker.service.ts  # daily cron, marks expired jobs
│       │   │   ├── fetcher.ts          # axios wrapper with retry + backoff
│       │   │   ├── scorer.ts           # weighted signal + disqualifier engine
│       │   │   ├── parsers.ts          # Greenhouse, Lever, HTML + fetchJobDescription
│       │   │   └── parsers.ashby.ts    # Ashby GraphQL board API
│       │   ├── jobs/
│       │   │   ├── job.entity.ts       # TypeORM entity with all tracking fields
│       │   │   ├── jobs.service.ts     # upsert, getFreshMatches, getStaleJobs, stats
│       │   │   ├── jobs.controller.ts
│       │   │   └── jobs.module.ts
│       │   ├── companies/
│       │   │   ├── company.entity.ts
│       │   │   ├── companies.service.ts  # upsert, recordCrawl, disableAfterFailures
│       │   │   ├── companies.controller.ts
│       │   │   └── companies.module.ts
│       │   ├── resume/
│       │   │   ├── resume.service.ts   # extract 19 tech signals + seniority + years
│       │   │   ├── resume.controller.ts
│       │   │   └── resume.module.ts
│       │   └── digest/
│       │       ├── digest.service.ts   # Slack block kit or console log
│       │       ├── digest.controller.ts
│       │       └── digest.module.ts
│       └── scripts/
│           └── seed-companies.ts       # 60 companies, idempotent
├── frontend/
│   └── src/
│       ├── App.tsx                     # 4 tabs: Top Matches, All Jobs, Companies, Resume
│       ├── api.ts                      # typed axios client for all 5 modules
│       ├── main.tsx                    # React + QueryClientProvider bootstrap
│       └── index.css                   # IBM Plex Mono dark theme
├── infra/
│   ├── stack.ts                        # AWS CDK: VPC, RDS, ECS Fargate, S3+CloudFront
│   ├── app.ts
│   └── cdk.json
├── shared/
│   └── types/index.ts                  # Job, Company, StatsResponse, CrawlResult, etc.
├── docker-compose.yml                  # local Postgres 16
└── package.json                        # root workspace + concurrently dev script
```

---

## Crawl strategies

The crawler supports four strategies, configured per company:

| Strategy | How it works | When to use |
|---|---|---|
| `greenhouse` | `GET boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true` | Companies on Greenhouse ATS |
| `lever` | `GET api.lever.co/v0/postings/{slug}?mode=json` | Companies on Lever ATS |
| `ashby` | GraphQL `POST api.ashbyhq.com/posting-api/job-board/{slug}` | Companies on Ashby ATS |
| `html` | Fetch careers page → extract job links via Cheerio → deep-fetch each promising page | Everyone else |

For `greenhouse`, `lever`, and `ashby`, full job descriptions come back in the listing API — no extra requests needed.

For `html`, the crawler does a two-pass score:
1. Score the job title only (fast, no HTTP)
2. If title scores ≥ 2, fetch the individual job page and extract the description, then re-score

This prevents fetching pages for obviously irrelevant roles while ensuring HTML companies aren't silently dropped due to empty descriptions.

---

## Scoring system

Every job is scored by running title + description through a weighted pattern list.

**Positive signals**

| Signal | Points |
|---|---|
| TypeScript | +3 |
| Node.js | +3 |
| React | +3 |
| AWS | +2 |
| PostgreSQL / SQL | +2 |
| NestJS | +2 |
| Senior / Lead / Staff seniority | +2 |
| Full-stack role title | +1 |
| GraphQL / REST API | +1 |
| Docker / Kubernetes | +1 |

**Disqualifiers** (score set to -10, job is dropped regardless of other signals)

- Frontend-only role
- Mobile-only role (iOS / Android)
- Stack mismatch (Ruby on Rails, .NET, C#, Java Spring, PHP Laravel)
- Too junior (intern, entry-level, junior, jr.)
- Too senior (principal, distinguished, VP of Engineering, CTO)

**Threshold:** `MIN_MATCH_SCORE` (default 5). Jobs below threshold are never stored.

To tune the scorer, edit `backend/src/modules/crawler/scorer.ts` — add entries to `SIGNALS` or `DISQUALIFIERS`.

---

## Job lifecycle

```
first crawl → stored (status: active, reviewed: false, firstSeen: now)
                │
                ├─ score < MIN_MATCH_SCORE → discarded, never stored
                │
                ├─ re-crawled within 14 days
                │     description unchanged → lastChecked updated
                │     description changed   → re-scored, matchScore updated
                │
                ├─ not crawled in 14 days → stale-checker fires
                │     URL still returns content → lastChecked updated
                │     URL 404s or shows "no longer available" → status: expired
                │
                └─ user clicks "done" in UI → reviewed: true
                      (disappears from Top Matches, still visible in All Jobs)
```

---

## Adding companies

**Via the UI:** Companies tab → "+ add company"

**Via the API:**
```bash
curl -X POST http://localhost:3001/api/companies \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Acme",
    "careersUrl": "https://acme.com/careers",
    "crawlStrategy": "greenhouse",
    "apiEndpoint": "acme"
  }'
```

**Via the seed file:** Edit `backend/src/scripts/seed-companies.ts`, add your entry, then:
```bash
cd backend && npm run seed
```

To find the ATS slug for a Greenhouse company, visit `boards.greenhouse.io/SLUG` and look at the URL. Same pattern for Lever at `jobs.lever.co/SLUG`.

---

## Resume upload

Go to the **Resume** tab in the UI and upload your resume as a `.txt` file.

The extractor looks for 19 tech signals (TypeScript, Node.js, React, PostgreSQL, AWS, NestJS, GraphQL, Docker, Kubernetes, Redis, Next.js, Terraform, CI/CD, REST API, Microservices, SQL, MongoDB, Python, Go) plus seniority level and years of experience from text patterns.

Extracted signals are saved to `backend/data/resume-signals.json`. Currently used for display — scoring signal customization from resume data is on the roadmap.

---

## Slack notifications

1. Create an Incoming Webhook at https://api.slack.com/messaging/webhooks
2. Add to `backend/.env`:
   ```
   SLACK_WEBHOOK_URL=https://hooks.slack.com/services/T.../B.../xxx
   ```
3. Digest fires automatically at 8am daily, capped at 10 jobs per message
4. Trigger manually: `POST /api/digest/send`

If no webhook is configured, the digest logs to stdout instead — useful for checking output before wiring up Slack.

---

## Cron schedule

| Job | Schedule | What it does |
|---|---|---|
| Main crawl | `0 */5 * * *` — every 5 hours | Crawls all active companies, scores, upserts |
| Stale checker | `0 6 * * *` — daily at 6am | Re-checks jobs last seen >14 days ago, marks expired |
| Digest | `0 8 * * *` — daily at 8am | Sends top matches to Slack or logs them |

All cron jobs use `@nestjs/schedule`. They only run while the process is running — if you restart the server, they resume on the next interval. For production, consider externalizing the cron trigger to EventBridge (the CDK stack has a commented-out example).

---

## AWS deployment

```bash
cd infra && npm install
npm install -g aws-cdk     # one-time
cdk bootstrap              # one-time per account/region
cdk deploy
```

**What gets created:**
- VPC with public + isolated subnets, no NAT gateway
- RDS PostgreSQL 16 `db.t3.micro`, 20GB gp2, storage encrypted, `deletionProtection: true`
- ECS Fargate (0.25 vCPU / 512MB), runs as non-root user, health check on `/api/jobs/stats`
- Application Load Balancer — HTTPS if `certArn` context provided, HTTP otherwise
- CloudFront distribution — serves S3 frontend, proxies `/api/*` to ALB
- Secrets Manager secrets for DB credentials and API key

**With a custom domain + HTTPS:**
```bash
cdk deploy \
  --context domainName=api.example.com \
  --context certArn=arn:aws:acm:us-east-1:ACCOUNT:certificate/ID
```

**Estimated monthly cost:** ~$0–$8. RDS free tier covers the first 12 months.

### Schema and data (first deploy only)

The app runs `migrationsRun: true` on startup in production, so the initial migration runs automatically when ECS starts for the first time. No manual schema step needed.

After the schema exists, seed the 60 target companies from your laptop:

```bash
DB_HOST=$(aws cloudformation describe-stacks --stack-name JobAgentStack \
  --query "Stacks[0].Outputs[?OutputKey=='AlbDnsName'].OutputValue" --output text) \
DB_PASSWORD=$(aws secretsmanager get-secret-value \
  --secret-id job-agent/db-credentials \
  --query SecretString --output text | python3 -c "import sys,json; print(json.load(sys.stdin)['password'])") \
NODE_ENV=production \
cd backend && npm run seed
```

### After every frontend change

```bash
cd frontend && npm run build
aws s3 sync dist/ s3://YOUR_BUCKET_NAME --delete
aws cloudfront create-invalidation --distribution-id YOUR_DIST_ID --paths "/*"
```

The bucket name and CloudFront ID are in the CDK outputs after `cdk deploy`.

### Production checklist

- [ ] `openssl rand -hex 32` → set as API key in Secrets Manager: `aws secretsmanager put-secret-value --secret-id job-agent/api-key --secret-string '{"key":"YOUR_KEY"}'`
- [ ] Set `VITE_API_KEY=YOUR_KEY` before running `npm run build` in frontend
- [ ] Request ACM certificate in `us-east-1` if using a custom domain
- [ ] After first `cdk deploy` — run seed command above to populate companies
- [ ] Set `CORS_ORIGIN` to your CloudFront URL (CDK sets it automatically if `domainName` context is provided)

---

## Resilience

- HTTP requests retry up to 3 times with delays of 1s, 3s, 7s
- Per-company errors are caught and logged — one failing company does not abort the crawl
- Companies that fail 5 consecutive crawls are automatically disabled (`active: false`)
- The crawler sets `isRunning = true` while a crawl is in progress and skips concurrent triggers
- `synchronize: true` in development auto-migrates schema changes on restart (disabled in production)

---

## Security

### API authentication

Set `API_KEY` in `backend/.env` to require an `x-api-key` header on every request:

```bash
# Generate a key
openssl rand -hex 32

# backend/.env
API_KEY=your-generated-key

# frontend/.env.local
VITE_API_KEY=your-generated-key
```

Without `API_KEY` set, the API allows all requests (local dev default).

### AI scoring (optional)

Add your Anthropic API key to enable two-pass AI matching:

```bash
# backend/.env
ANTHROPIC_API_KEY=your-anthropic-key   # get from console.anthropic.com
AI_MIN_SCORE=7                          # jobs scoring below this are filtered out (1–10)
```

Also upload your resume in the Resume tab — the AI uses it to personalise scoring.

Without `ANTHROPIC_API_KEY`, scoring falls back to the regex engine.

### SSRF protection

All outbound HTTP requests go through `assertSafeUrl()` before firing. This blocks requests to:
- `localhost`, `127.x`, `0.0.0.0`
- RFC1918 private ranges: `10.x`, `172.16-31.x`, `192.168.x`
- AWS metadata service: `169.254.x`
- Non-HTTP(S) protocols (`file://`, `ftp://`, etc.)

This applies to careers page fetches, ATS API calls, job description deep-fetches, and stale job re-checks. The `POST /api/companies` endpoint also validates `careersUrl` at request time via a DTO decorator that calls the same function.

### Rate limiting

- Global: 60 requests/minute per IP
- `POST /api/crawler/run`: 2/minute (triggers 60+ outbound requests)
- `POST /api/digest/send`: 3/minute (prevents Slack webhook spam)

### Input validation

All query parameters and request bodies are validated by NestJS `ValidationPipe` with `whitelist: true` and `forbidNonWhitelisted: true`. Key constraints:
- `GET /api/jobs?limit` capped at 100 (prevents full DB dumps)
- `GET /api/jobs/matches?minScore` validated as integer 1–20
- `POST /api/companies` uses a validated DTO — callers cannot set internal entity fields

### Production deployment checklist

Before deploying to AWS:
1. Generate and set `API_KEY` in Secrets Manager (CDK creates the secret; set the value manually)
2. Set `CORS_ORIGIN` to your CloudFront URL
3. Set `NODE_ENV=production` (disables Swagger, enables DB SSL, disables DB auto-sync)
4. Request an ACM certificate for your domain and pass `certArn` to CDK for HTTPS on ALB
5. After deploy: `aws cloudfront create-invalidation` after each frontend build
