#!/usr/bin/env bash
# setup.sh — first-time setup for job-agent
# Run from the project root: bash setup.sh
#
# Windows users: run this inside WSL2 (Windows Subsystem for Linux).
# Install WSL2: https://learn.microsoft.com/en-us/windows/wsl/install
# Then open a WSL terminal, navigate to the project, and run: bash setup.sh

set -e  # exit on any error

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # no colour

step() { echo -e "\n${YELLOW}▶ $1${NC}"; }
ok()   { echo -e "${GREEN}✓ $1${NC}"; }
fail() { echo -e "${RED}✗ $1${NC}"; exit 1; }

echo -e "${GREEN}"
echo "  job-agent setup"
echo -e "${NC}"

# ── Prerequisites ─────────────────────────────────────────────────────────────

step "Checking prerequisites"

if ! command -v node &>/dev/null; then
  fail "Node.js not found. Install Node 20+ from https://nodejs.org"
fi

NODE_VER=$(node -e "process.stdout.write(process.versions.node.split('.')[0])")
if [ "$NODE_VER" -lt 20 ]; then
  fail "Node.js $NODE_VER found, but 20+ is required. https://nodejs.org"
fi
ok "Node.js $NODE_VER"

if ! command -v docker &>/dev/null; then
  fail "Docker not found. Install Docker Desktop from https://www.docker.com/products/docker-desktop"
fi
ok "Docker found"

if ! docker info &>/dev/null; then
  fail "Docker daemon is not running. Start Docker Desktop and try again."
fi
ok "Docker daemon running"

# ── Install dependencies ───────────────────────────────────────────────────────

step "Installing backend dependencies"
(cd backend && npm install --silent)
ok "Backend dependencies installed"

step "Installing frontend dependencies"
(cd frontend && npm install --silent)
ok "Frontend dependencies installed"

step "Installing root dependencies"
npm install --silent
ok "Root dependencies installed"

# ── Environment ────────────────────────────────────────────────────────────────

step "Configuring environment"

if [ -f backend/.env ]; then
  ok "backend/.env already exists — skipping copy"
else
  cp backend/.env.example backend/.env
  ok "Created backend/.env from .env.example (defaults work for local dev)"
fi

if [ -f frontend/.env.local ]; then
  ok "frontend/.env.local already exists — skipping"
else
  cp frontend/.env.example frontend/.env.local
  ok "Created frontend/.env.local from .env.example"
fi

# ── Database ───────────────────────────────────────────────────────────────────

step "Starting Postgres"

# Stop any existing container first (in case of stale state)
docker-compose down --remove-orphans &>/dev/null || true
docker-compose up -d

echo "  Waiting for Postgres to be ready..."

# Poll until Postgres accepts connections (up to 30s)
MAX_WAIT=30
WAITED=0
until docker-compose exec -T postgres pg_isready -U postgres &>/dev/null; do
  if [ "$WAITED" -ge "$MAX_WAIT" ]; then
    fail "Postgres did not become ready after ${MAX_WAIT}s. Check: docker-compose logs postgres"
  fi
  sleep 1
  WAITED=$((WAITED + 1))
done

ok "Postgres is ready (waited ${WAITED}s)"

# ── Seed ──────────────────────────────────────────────────────────────────────

step "Seeding database (60 companies + schema)"

(cd backend && npm run seed)

ok "Database seeded"

# ── Done ──────────────────────────────────────────────────────────────────────

echo -e "\n${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Setup complete!"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Start the app:   npm run dev"
echo "  Frontend:        http://localhost:5173"
echo "  API:             http://localhost:3001/api"
echo "  Swagger:         http://localhost:3001/api/docs"
echo ""
echo "  Then click 'run crawl' in the UI to discover jobs."
echo ""
