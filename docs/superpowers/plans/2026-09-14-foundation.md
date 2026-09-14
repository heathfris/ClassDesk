# ClassDesk Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a locally runnable ClassDesk foundation with a React interface, Cloudflare Worker API, D1 schema, secure password/session primitives, role-aware login, and synthetic development accounts.

**Architecture:** One Vite application serves React static assets and a Worker API from the same origin. D1 stores accounts, students, sessions, and audit events; the first phase has no R2 binding or remote resources. Authentication uses PBKDF2-SHA-256 password hashes and opaque session tokens stored as SHA-256 digests in D1.

**Tech Stack:** TypeScript, React, Vite, Cloudflare Vite plugin, Cloudflare Workers, D1, Vitest, native Web Crypto

## Global Constraints

- Work only on branch `feature/foundation` in `.worktrees/foundation`.
- Do not create, deploy, modify, or purchase Cloudflare resources.
- Use only synthetic accounts and data; do not copy real names, student numbers, emails, or workbook contents into Git.
- Keep one deployable application; do not add Pages, Next.js, PocketBase, Hono, a component library, or a state-management library.
- All production behavior starts with a failing focused test.
- The completion check is `npm test`, `npm run typecheck`, `npm run build`, local D1 migration/seed, and a browser login/logout smoke test.

---

### Task 1: React and Worker skeleton

**Files:**
- Create: `package.json`
- Create: `package-lock.json`
- Create: `index.html`
- Create: `vite.config.ts`
- Create: `wrangler.jsonc`
- Create: `tsconfig.json`
- Create: `tsconfig.app.json`
- Create: `tsconfig.node.json`
- Create: `tsconfig.worker.json`
- Create: `src/main.tsx`
- Create: `src/App.tsx`
- Create: `src/styles.css`
- Create: `worker/index.ts`
- Generate: `worker-configuration.d.ts`

**Interfaces:**
- Produces: `GET /api/health -> { ok: true, service: "classdesk" }`
- Produces: React root at `#root`

- [ ] Initialize npm metadata and install only the required packages.

```powershell
npm init -y
npm install react react-dom
npm install -D typescript vite vitest @vitejs/plugin-react @types/react @types/react-dom @cloudflare/vite-plugin @cloudflare/workers-types wrangler
```

- [ ] Configure scripts exactly as follows: `dev=vite`, `test=vitest run`, `typecheck=tsc -b`, `build=tsc -b && vite build`, `cf-typegen=wrangler types`, `db:migrate:local=wrangler d1 migrations apply classdesk --local`, `db:seed:local=wrangler d1 execute classdesk --local --file=dev/seed.sql`.
- [ ] Configure `vite.config.ts` with `react()` followed by `cloudflare()`.
- [ ] Configure `wrangler.jsonc` with name `classdesk`, main `worker/index.ts`, compatibility date `2026-09-14`, SPA fallback, Worker-first routing for `/api/*`, local D1 binding `DB`, and Workers logs/traces enabled. Use local-only UUID `11111111-1111-4111-8111-111111111111`; never run a remote command with it.
- [ ] Implement the Worker health response and a minimal React page showing `ClassDesk` and `本地基础环境已启动`.
- [ ] Generate binding types and verify the skeleton.

```powershell
npm run cf-typegen
npm run typecheck
npm run build
```

Expected: all commands exit `0`; `dist/` is generated and remains ignored.

- [ ] Commit the skeleton.

```powershell
git add package.json package-lock.json index.html vite.config.ts wrangler.jsonc tsconfig*.json src worker worker-configuration.d.ts
git commit -m "build: add React Worker foundation"
```

### Task 2: D1 schema and synthetic local data

**Files:**
- Create: `migrations/0001_foundation.sql`
- Create: `dev/seed.sql`
- Test: local D1 migration and query commands

**Interfaces:**
- Produces tables: `accounts`, `students`, `sessions`, `audit_events`
- `accounts.role`: `owner | teacher | student`
- `students.account_id` references `accounts.id`
- `sessions.token_hash` is unique and stores no raw token

- [ ] Write the migration with foreign keys enabled and these invariants: unique account identifier, unique optional email, unique optional student number, unique student/account relation, session expiry and revocation timestamps, append-only audit event payload stored as JSON text.
- [ ] Add indexes for account identifier, session token hash, session expiry, and audit timestamp.
- [ ] Add three synthetic accounts to `dev/seed.sql`: owner email `owner@classdesk.test`, teacher email `teacher@classdesk.test`, and student identifier `20230001`. Store precomputed PBKDF2 hashes only; the student display name is `学生甲`.
- [ ] Prove migration and seed work only against local D1.

```powershell
npm run db:migrate:local
npm run db:seed:local
npx wrangler d1 execute classdesk --local --command "SELECT role, identifier FROM accounts ORDER BY role, identifier"
```

Expected: three synthetic rows; no real personal data; no remote resource is contacted.

- [ ] Commit the schema and seed.

```powershell
git add migrations/0001_foundation.sql dev/seed.sql
git commit -m "feat: add foundation data schema"
```

### Task 3: Password and session primitives with TDD

**Files:**
- Create: `worker/auth/password.test.ts`
- Create: `worker/auth/password.ts`
- Create: `worker/auth/session.test.ts`
- Create: `worker/auth/session.ts`

**Interfaces:**
- Produces: `hashPassword(password: string): Promise<string>`
- Produces: `verifyPassword(password: string, encoded: string): Promise<boolean>`
- Produces: `createSessionToken(): string`
- Produces: `hashSessionToken(token: string): Promise<string>`
- Produces: `sessionExpiresAt(now?: Date): string`
- Password encoding: `pbkdf2_sha256$600000$<base64-salt>$<base64-hash>`

- [ ] Write password tests first: a new hash verifies the correct password, rejects a wrong password, uses two different salts, and rejects malformed encodings.
- [ ] Run `npm test -- worker/auth/password.test.ts` and confirm failure because `password.ts` does not exist.
- [ ] Implement PBKDF2-SHA-256 with 600,000 iterations, a random 16-byte salt, a 32-byte result, and a constant-time byte comparison. Passwords shorter than 8 characters are rejected for newly chosen passwords; verification still accepts the four-digit initial-password hashes in the synthetic seed.
- [ ] Rerun the password test and confirm it passes.
- [ ] Write session tests first: tokens are nonempty and distinct, only the SHA-256 digest is stable, and expiry is exactly 30 days from the supplied time.
- [ ] Run `npm test -- worker/auth/session.test.ts` and confirm failure because `session.ts` does not exist.
- [ ] Implement the session functions using `crypto.getRandomValues`, base64url encoding, SHA-256, and UTC ISO timestamps.
- [ ] Run `npm test` and confirm all tests pass.
- [ ] Commit the primitives.

```powershell
git add worker/auth
git commit -m "feat: add password and session security"
```

### Task 4: Authentication API and role guard

**Files:**
- Create: `worker/http.ts`
- Create: `worker/auth/cookies.ts`
- Create: `worker/auth/current-user.ts`
- Create: `worker/auth/routes.test.ts`
- Create: `worker/auth/routes.ts`
- Modify: `worker/index.ts`

**Interfaces:**
- `POST /api/auth/login` consumes `{ identifier, password }`
- `GET /api/auth/me` returns `{ account: { id, role, identifier, displayName } }`
- `POST /api/auth/logout` revokes the current session and clears the cookie
- `POST /api/auth/change-password` consumes `{ currentPassword, newPassword }`, revokes all other sessions, and keeps only a replacement session
- `requireRole(account, allowedRoles)` returns a 403 JSON response when disallowed

- [ ] Write HTTP primitive tests first: reject malformed/oversized JSON, serialize a secure session cookie, parse the current session cookie, and reject a student in `requireRole`.
- [ ] Run `npm test -- worker/auth/routes.test.ts` and confirm the tests fail because routes are not implemented.
- [ ] Implement the tested HTTP primitives, then connect the four authentication routes directly to `env.DB`. Do not add a repository interface solely for tests. Use generic authentication errors, session rolling renewal, Origin checking for state-changing requests, and structured JSON errors.
- [ ] Add audit events for login success/failure, logout, and password change without recording passwords, cookies, or tokens.
- [ ] Run the focused tests, then all tests.

```powershell
npm test -- worker/auth/routes.test.ts
npm test
```

Expected: HTTP/security primitives pass; the real D1 login lifecycle is verified in Task 6 rather than through a fake database.

- [ ] Commit the API.

```powershell
git add worker
git commit -m "feat: add local authentication API"
```

### Task 5: Login page and role-aware home

**Files:**
- Create: `src/api.ts`
- Create: `src/auth.tsx`
- Modify: `src/App.tsx`
- Modify: `src/styles.css`
- Test: `src/App.test.tsx`

**Interfaces:**
- Consumes: `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`
- Produces owner/teacher home cards: `今日考勤`, `进行中的任务`, `快捷布置`, `最近请假`
- Produces student home sections: `待提交`, `已提交`, `最近7天内已截止`, `修改密码`

- [ ] Add only `@testing-library/react`, `@testing-library/dom`, and `jsdom` as UI test dependencies.
- [ ] Write the UI test first: unauthenticated users see labeled identifier/password controls; an owner sees four admin cards; a student sees four student sections; logout returns to login.
- [ ] Run `npm test -- src/App.test.tsx` and confirm failure because the role-aware UI is absent.
- [ ] Implement one accessible login form, loading/error states, role-based home content, and logout. Keep the page desktop-only and use no router or component library.
- [ ] Implement the approved restrained education-office visual style in plain CSS with visible keyboard focus and readable contrast.
- [ ] Run `npm test`, `npm run typecheck`, and `npm run build`.
- [ ] Commit the local login slice.

```powershell
git add package.json package-lock.json src
git commit -m "feat: add role-aware login experience"
```

### Task 6: Local end-to-end verification

**Files:**
- Modify only if verification exposes a defect: the smallest owning file and its focused regression test
- Create: no screenshots, databases, or generated output in Git

**Interfaces:**
- Verifies the complete first-phase local slice

- [ ] Reset local-only state, apply migrations, and seed synthetic accounts.
- [ ] Start `npm run dev` and verify `/api/health` returns HTTP 200 JSON.
- [ ] In a real local browser, verify owner login, owner home, logout, student login, student home, incorrect-password error, and a page refresh retaining the session.
- [ ] Run the final automated gate.

```powershell
npm test
npm run typecheck
npm run build
git status --short
```

Expected: tests/typecheck/build exit `0`; only intentional plan or source changes remain; no remote Cloudflare resources exist.

- [ ] Commit only regression fixes discovered during verification. Do not merge into `main` yet.
