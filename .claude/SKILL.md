# job-agent — Claude Skill

This file gives Claude working context for the job-agent project. Read it before making any changes.

---

## What this project is

An autonomous job discovery agent that crawls company career pages, scores jobs against a candidate's tech stack, and surfaces only high-relevance matches. It runs continuously — not a one-shot script.

**Candidate stack (what we're matching against):** TypeScript · Node.js · React · PostgreSQL · AWS · NestJS

---

## Monorepo layout

```
backend/    NestJS API — crawler, scorer, job/company storage, digest, resume
frontend/   React + Vite — 4-tab UI
infra/      AWS CDK stack
shared/     TypeScript types shared between backend and frontend
```

---

## Key files to know before touching anything

| File | Why it matters |
|---|---|
| `backend/src/modules/crawler/scorer.ts` | The scoring engine. All match logic lives here. Edit SIGNALS or DISQUALIFIERS to tune relevance. |
| `backend/src/modules/crawler/parsers.ts` | Greenhouse, Lever, HTML parsers + `fetchJobDescription`. The HTML deep-fetch is here. |
| `backend/src/modules/crawler/parsers.ashby.ts` | Ashby GraphQL parser. Separate file, re-exported from parsers.ts. |
| `backend/src/modules/crawler/crawler.service.ts` | The main crawl loop. Two-pass scoring: title pre-screen then full description score. |
| `backend/src/modules/crawler/stale-checker.service.ts` | Daily cron. Marks jobs expired if URL 404s or shows closed-job text. |
| `backend/src/modules/jobs/jobs.service.ts` | `upsertJob` dedupes by URL and detects description changes via MD5 hash. |
| `backend/src/modules/resume/resume.service.ts` | Saves to `process.cwd()/data/resume-signals.json` — NOT `__dirname` based. |
| `backend/src/scripts/seed-companies.ts` | 60 companies seeded with correct ATS strategies. Run with `npm run seed`. |
| `shared/types/index.ts` | All shared types. Keep in sync with entity fields. |
| `frontend/src/api.ts` | Typed API client. Every endpoint call goes through here. |

---

## Invariants — do not break these

1. **HTML companies MUST deep-fetch descriptions.** The `parseGenericHtml` function intentionally returns `description: ''`. The crawler's `fetchJobDescription` call fills it in. If you remove this two-pass flow, all HTML companies will score too low and be dropped silently.

2. **Title pre-screen threshold is 2, not 5.** The full `MIN_MATCH_SCORE` threshold (default 5) only applies after description fetch. Pre-screening at 2 prevents fetching obviously irrelevant pages while not dropping anything valid.

3. **`process.cwd()` for resume signals path**, not `__dirname`. The backend compiles to `dist/` and `__dirname` would resolve to `dist/modules/resume/` which is wrong.

4. **`LessThan` for stale jobs**, not `MoreThan`. Stale = `lastChecked < cutoff` (older than 14 days). `MoreThan` would re-check recently verified jobs — the exact opposite of what we want.

5. **`Company` shared type must include `apiEndpoint`**. It's used in the add-company UI form. If it's missing from `shared/types/index.ts`, the form silently drops the field.

6. **`JSX.Element` is not available globally** in this Vite + React 18 setup. Use `ReactElement` from `'react'` instead.

---

## ATS strategy selection guide

When adding a company, check which ATS they use:

- **Greenhouse:** URL contains `boards.greenhouse.io` or `greenhouse.io/jobs`. Slug = the part after `/boards/`.
- **Lever:** URL contains `jobs.lever.co`. Slug = the company segment after `/`.
- **Ashby:** URL contains `jobs.ashbyhq.com`. Slug = the company segment after `/`.
- **html:** Everything else. The crawler fetches the careers page, finds job links, then deep-fetches each individual job page for description.

---

## Scoring system quick reference

```typescript
// Positive signals (in scorer.ts SIGNALS array)
TypeScript    +3
Node.js       +3
React         +3
AWS           +2
PostgreSQL    +2
NestJS        +2
Senior/Lead   +2
Full-stack    +1
GraphQL/REST  +1
Docker/K8s    +1

// Disqualifiers (DISQUALIFIERS array) — sets score to -10
frontend-only, mobile-only, Rails/.NET/PHP/Java Spring, intern/junior, principal/CTO

// Threshold: MIN_MATCH_SCORE = 5 (env var)
// Title pre-screen: TITLE_PRESCREEN_MIN = 2 (hardcoded in crawler.service.ts)
```

---

## Cron jobs

All three use `@nestjs/schedule` decorators:

| Decorator | Service | What |
|---|---|---|
| `@Cron('0 */5 * * *')` | `CrawlerService` | Full crawl every 5 hours |
| `@Cron('0 6 * * *')` | `StaleCheckerService` | Re-check old jobs daily at 6am |
| `@Cron('0 8 * * *')` | `DigestService` | Send Slack/log digest daily at 8am |

`StaleCheckerService` is injected with `@InjectRepository(Job)` directly — it does NOT go through `JobsService`. It needs its own repo reference for the `LessThan` query.

---

## Common tasks

### Add a new scoring signal
Edit `SIGNALS` in `backend/src/modules/crawler/scorer.ts`:
```typescript
{ pattern: /\bprisma\b/i, score: 1, label: 'Prisma ORM match' },
```

### Add a new ATS parser
1. Create `backend/src/modules/crawler/parsers.{ats}.ts`
2. Export the parse function from `parsers.ts`
3. Add a case to the `switch` in `crawler.service.ts`
4. Add `'ats-name'` as a valid option in the frontend select in `App.tsx`

### Add a new company programmatically
```typescript
// In seed-companies.ts TARGET_COMPANIES array:
{ name: 'Acme', careersUrl: 'https://acme.com/careers', crawlStrategy: 'greenhouse', apiEndpoint: 'acme' },
```
Then `cd backend && npm run seed`.

### Change the crawl interval
Edit the cron expression in `crawler.service.ts`:
```typescript
@Cron('0 */5 * * *')  // currently: every 5 hours at minute 0
```

Or set `CRAWL_INTERVAL_HOURS` in `.env` — but note the cron expression is hardcoded, not driven by the env var. You must change both if you change the interval.

### Run a crawl manually
```bash
curl -X POST http://localhost:3001/api/crawler/run
```
Or click "run crawl" in the UI header.

---

## Known limitations

- **Resume signals don't retroactively re-score stored jobs.** After uploading a resume, only future crawls use the extracted signals. A manual re-score endpoint is on the roadmap.
- **`synchronize: true` in development** auto-migrates schema. Fine locally, disabled in production. If you add a column to an entity, it appears automatically in dev.
- **The HTML generic parser is heuristic.** It finds `<a>` tags whose href or text matches `job|engineer|developer|role|position|opening`. Some companies use JavaScript-rendered job lists that Cheerio can't see — those companies need a custom parser or ATS strategy.
- **No per-job rate limiting** on individual job page deep-fetches beyond the 600ms sleep. If a company has 100+ job links that pass title pre-screen, the crawl for that company will be slow. Consider adding a per-company page fetch cap if this becomes an issue.

---

## Dev setup reminder

```bash
# Option A — one command (Mac/Linux/WSL)
bash setup.sh     # installs deps, starts Postgres, seeds DB
npm run dev       # API :3001, frontend :5173

# Option B — manual
docker-compose up -d
cd backend && npm install && npm run seed
cd ../frontend && npm install
cd .. && npm run dev
```

`setup.sh` handles: Node version check, Docker check, dep installs, `.env` copy, `pg_isready` polling, and seed. It uses `set -e` so it stops on the first failure with a clear message.

---

## Production infrastructure

### Schema management
- `migrationsRun: isProd` in TypeORM config — migrations run automatically on ECS startup
- `synchronize: !isProd` — auto-sync only in dev
- Initial migration at `backend/src/migrations/1700000000000-InitialSchema.ts` creates all tables, enums, indexes
- Migration CLI config at `backend/src/config/database.config.ts` — used by `npm run migration:run`
- Add new migrations with `npm run migration:generate -- src/migrations/DescribeChange`
- **NEVER** use `synchronize: true` in production — it can drop columns

### Docker
- Non-root user: `RUN chown -R node:node /app && USER node` in Dockerfile
- Multi-stage build: `node:20-alpine` builder → production stage without devDeps
- No TypeScript source in production image — only compiled `dist/`

### Graceful shutdown
- `app.enableShutdownHooks()` in `main.ts` — NestJS waits for in-flight requests before exit when ECS sends SIGTERM

### CDK deploy
```bash
cd infra && cdk deploy
# With HTTPS cert:
cdk deploy --context certArn=arn:aws:acm:us-east-1:ACCOUNT:certificate/ID
```
- Schema created automatically on first ECS startup via `migrationsRun: true`
- Seed companies manually after first deploy: `DB_HOST=... DB_PASSWORD=... NODE_ENV=production cd backend && npm run seed`
- API key stored in Secrets Manager `job-agent/api-key`, injected to ECS as `API_KEY` env var

### Authentication — `ApiKeyGuard`
- Registered globally in `app.module.ts` via `APP_GUARD` (runs before `ThrottlerGuard`)
- Passes through when `API_KEY` env var is unset (local dev)
- Uses `timingSafeEqual` from Node `crypto` — not `===` — to prevent timing attacks
- Frontend reads `VITE_API_KEY` from env and sends as `x-api-key` header via axios

### SSRF protection — `assertSafeUrl` in `fetcher.ts`
- Blocks `localhost`, all RFC1918 (`10.x`, `172.16-31.x`, `192.168.x`), link-local (`169.254.x`), IPv6 loopback, non-HTTP(S) protocols
- Called at the top of `fetchWithRetry`, `fetchJson`, and `fetchJobDescription`
- Also called in `stale-checker.service.ts` before fetching stored job URLs
- `CreateCompanyDto` has `@IsSafeUrl()` decorator that imports and calls `assertSafeUrl` — single source of truth, no copy
- `fetchJson` uses `maxRedirects: 0` (ATS APIs shouldn't redirect)
- `fetchJobDescription` uses `maxRedirects: 0` (individual job pages shouldn't redirect cross-host)

### Rate limiting — `ThrottlerModule`
- Global: 60 req/min (applied to all routes via `APP_GUARD`)
- `POST /crawler/run`: overridden to 2/min (`@Throttle` decorator)
- `POST /digest/send`: overridden to 3/min
- Requires `app.getHttpAdapter().getInstance().set('trust proxy', 1)` in `main.ts` when behind ALB, otherwise all requests share the ALB's IP bucket

### Input validation
- `ValidationPipe` with `whitelist: true` + `forbidNonWhitelisted: true`
- `JobFilterDto`: `@Max(100)` on `limit`, `@Min(1)` on `page`, `@IsIn()` on enum fields
- `MatchesFilterDto`: `@IsInt() @Min(1) @Max(20)` on `minScore` — prevents NaN and negative floor bypass
- `CreateCompanyDto`: validated DTO replacing `Partial<Company>` entity — callers cannot set internal fields

### Error handling — `GlobalExceptionFilter`
- Registered via `app.useGlobalFilters()` in `main.ts`
- `HttpException` subclasses (400, 401, 403, etc.) pass through their intended message
- Generic `Error` instances return `{ statusCode: 500, message: 'Internal server error' }` — no stack trace, no internal detail
- Real error logged server-side via `Logger`

### Secrets management
- `API_KEY`, `CORS_ORIGIN`, `DB_PASSWORD` all read from env
- CDK stack stores `API_KEY` in Secrets Manager, injected to ECS container via `ecs.Secret.fromSecretsManager`
- DB credentials auto-generated by Secrets Manager, never in code or `.env`
- `resume-signals.json` stores `rawText` (first 5000 chars of uploaded resume) but `GET /resume/signals` strips it before returning

### Other
- `helmet()` applied globally — sets X-Frame-Options, X-Content-Type-Options, HSTS, etc.
- Swagger UI only served when `NODE_ENV !== 'production'`
- CORS origin reads from `CORS_ORIGIN` env var (not hardcoded)
- DB connection uses `ssl: { rejectUnauthorized: true }` in production
- RDS storage encrypted at rest (`storageEncrypted: true` in CDK)
- Stale checker distinguishes 403/429 (site blocking) from 404/410 (genuinely gone)

---

## AI scoring architecture

**Two-pass hybrid scoring:**
1. Regex pre-screen via `ScorerConfigService.buildScorerFunctions()` — free, instant, runs on every job
   - Jobs scoring ≥ `AI_REGEX_PASSTHROUGH_MIN` (default 3) pass to AI
   - Jobs scoring < threshold are discarded immediately
2. Claude haiku via `AiScorerService.scoreJob()` — runs only on regex-passing jobs
   - Returns `{ score: 1–10, fit: string, concerns: string|null }`
   - Jobs scoring ≥ `AI_MIN_SCORE` (default 7) are stored
   - Falls back to regex-only gate if AI skipped (no key, no resume, transient error)

**Rate limiting:** 429 responses trigger 3 retries with 5s/15s/30s backoff.

**Inputs truncated:** resume to 3000 chars, description to 3000 chars per API call.

**On-demand scoring:** `POST /api/jobs/:id/ai-score` — scores a specific stored job, updates `aiScore` and `aiAnalysis` in DB.

**`DISMISSED` status:** Jobs dismissed via "✕ not interested" are set to `JobStatus.DISMISSED`. Excluded from Matches, Pipeline, and All Jobs default view. Crawler does not re-surface them. Visible via `GET /api/jobs?status=dismissed`. Migration `1700000000004` adds the enum value.

**Scorer config:** `ScorerConfigService.load()` reads `data/scorer-config.json`. Used by both `CrawlerService` and `RescoreService` — UI edits propagate to the next crawl automatically. Hardcoded `scorer.ts` is now only a fallback reference.
