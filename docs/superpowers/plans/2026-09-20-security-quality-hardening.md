# ClassDesk Security and Quality Hardening Implementation Plan

> **For agentic workers:** Execute task-by-task with a failing test before each production change. Do not deploy or commit during this run.

**Goal:** Fix the six approved security and quality findings without changing the production Cloudflare resources.

**Architecture:** Keep current Worker + D1 + R2 boundaries. Use D1 for durable login throttling, centralize export filename sanitization, throttle session renewal writes, and make attendance updates upsert missing records. Replace browser ZIP accumulation with chunked ZIP generation and a compatibility fallback.

**Tech Stack:** Cloudflare Worker, D1 SQL migrations, React, Vitest, Testing Library, fflate.

## Global Constraints

- Preserve existing auth roles, session revocation, private R2, and synthetic-only test data.
- Password changes require at least 8 characters; initial/reset passwords remain the separate four-digit student-number rule.
- Login throttling defaults to 5 failures per account/source within 15 minutes, then a 15-minute lock.
- Exclude `.worktrees/**` from Vitest discovery.
- Do not modify production resources, deploy, commit, or push.

### Task 1: Password policy and login throttling

**Files:** `worker/auth/routes.ts`, `src/App.tsx`, auth tests, new migration under `migrations/`.

- Add failing tests for 7-character password rejection, 8-character acceptance, successful password-change flow, throttled login, lock expiry, and successful-login reset.
- Add a D1 table keyed by normalized identifier and source address with failure count and lock timestamps.
- Return a typed 429 response for locked login attempts and avoid appending one audit row per blocked request.
- Run auth tests and migration validation.

### Task 2: Stable test discovery and attendance test

**Files:** `vite.config.ts`, `src/Attendance.test.tsx`.

- Add a deterministic system date and date-keyed mock responses.
- Configure Vitest to exclude `.worktrees/**`.
- Run the focused test and the main-worktree test suite.

### Task 3: Safe export filenames

**Files:** `worker/assignments/routes.ts`, `worker/submissions/routes.ts`, related tests.

- Add one shared sanitizer for Windows-invalid/control characters and trailing spaces/dots.
- Apply it to manifest filenames and single-download filenames.
- Add tests for slash, colon, control characters, and normal Chinese names.

### Task 4: Chunked browser ZIP export

**Files:** `src/SubmissionStatus.tsx`, related frontend tests.

- Add a testable ZIP assembly helper that feeds files incrementally to fflate's streaming `Zip` API.
- Use a stream-backed download where supported and preserve a bounded compatibility fallback.
- Ensure each fetched response is released before the next entry is fetched.

### Task 5: Session renewal and upload-size defense

**Files:** `worker/auth/current-user.ts`, `worker/submissions/routes.ts`, related tests.

- Select `last_seen_at` and renew only after the configured interval.
- Add the declared upload size to the signed request contract and verify the client sends it; retain final R2 head-size validation.
- Add tests for renewal suppression and signed-size behavior.

### Task 6: Attendance missing-record upsert and final verification

**Files:** `worker/attendance/routes.ts`, related tests.

- Add a failing test for a student with no existing record.
- Insert the missing record, audit the change, and preserve existing update behavior.
- Run focused tests, main-worktree tests excluding `.worktrees/**`, build, typecheck, and `git diff --check`.
