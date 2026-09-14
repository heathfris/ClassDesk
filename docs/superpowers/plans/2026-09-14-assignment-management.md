# Assignment Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the local ClassDesk task-management slice: administrators can create, review, publish, edit, recycle, and restore an assignment with a frozen expected-student roster; targeted students can see published tasks.

**Architecture:** Add assignment and target-snapshot tables to D1, then expose a small role-checked Worker API. React adds one administrator task screen and replaces the student placeholder with task data. File upload, R2, submission status, ZIP, Excel, and scheduled permanent cleanup remain separate later slices.

**Tech Stack:** TypeScript, React, Vite, Cloudflare Worker, D1, Vitest, native HTML date/time controls

## Global Constraints

- Work only on `codex/assignment-management` in `.worktrees/assignments`.
- Use only synthetic local data; do not add the real roster or workbook contents.
- Do not create, modify, or deploy remote Cloudflare resources.
- Do not create local Git commits until the user explicitly authorizes second-stage commits; commit commands below remain gated checkpoints.
- A task has only `assignedOn`, `kind`, `dueAt`, and selected students; no description, attachment, or note.
- Only `owner` and `teacher` can mutate tasks. Students only receive published, non-recycled tasks that target them.
- Snapshot student name and group with each target so later roster changes cannot rewrite history.
- Every production behavior begins with a focused failing test.

---

### Task 1: Assignment schema and snapshot invariants

**Files:**
- Create: `migrations/0002_assignments.sql`
- Modify: `dev/seed.sql`

**Interfaces:**
- Produces tables `assignments` and `assignment_targets`.
- `assignments.status` is `draft | published | trashed`.
- `assignment_targets` uniquely identifies one student snapshot per assignment.

- [ ] Write `0002_assignments.sql` with foreign keys, type/status checks, Beijing-independent ISO timestamps, publish ordinal, recycle timestamps, and indexes for active task lists and student-target lookup.
- [ ] Add one synthetic draft targeting `student-local-001` to `dev/seed.sql`; use `INSERT OR IGNORE` and no real names.
- [ ] Execute both migrations and the seed in an in-memory SQLite database. Assert two task tables exist, the synthetic target count is one, and an invalid kind is rejected.
- [ ] After explicit authorization, commit with `feat: add assignment data model`.

### Task 2: Assignment input rules

**Files:**
- Create: `worker/assignments/domain.test.ts`
- Create: `worker/assignments/domain.ts`

**Interfaces:**
- Produces `readAssignmentInput(body): AssignmentInput`.
- Produces `recycleUntil(dueAt, trashedAt): string`.
- Produces `assignmentBucket(dueAt, now): "pending" | "recent" | "expired"`.

- [ ] Write failing tests proving only `练习 | 作业` is accepted, dates must be valid, target IDs must be a nonempty unique string array, recycle time is the later of due plus seven days and trash plus five days, and student visibility changes after seven days.
- [ ] Run `npm test -- worker/assignments/domain.test.ts` and confirm failure because the module is absent.
- [ ] Implement the three functions with `Date`, `Set`, and `HttpError`; add no date library.
- [ ] Rerun the focused test and then `npm test`.
- [ ] After explicit authorization, commit with `feat: add assignment domain rules`.

### Task 3: Role-checked assignment API

**Files:**
- Create: `worker/assignments/routes.test.ts`
- Create: `worker/assignments/routes.ts`
- Modify: `worker/index.ts`

**Interfaces:**
- `GET /api/assignment-options` returns active students for an administrator.
- `GET /api/assignments` returns all task summaries to administrators and targeted published tasks to students.
- `GET /api/assignments/:id` returns fields and target IDs to administrators.
- `POST /api/assignments` creates a draft.
- `PUT /api/assignments/:id` replaces editable fields and target snapshots.
- `POST /api/assignments/:id/publish|trash|restore` changes status.

- [ ] Write failing route tests proving unauthenticated requests return 401, students cannot reach the roster or mutation endpoints, and unsupported assignment routes return 405/404 without touching D1.
- [ ] Run the focused tests and confirm failure because the assignment router is absent.
- [ ] Implement the router by reusing `getCurrentAccount`, `requireRole`, `readJsonObject`, `requireSameOrigin`, and `audit_events`. Use D1 batch operations for task plus targets and record before/after JSON for create, edit, publish, trash, and restore.
- [ ] Connect the router after auth routes in `worker/index.ts`; do not add a framework.
- [ ] Run focused tests, all tests, typecheck, and build.
- [ ] After explicit authorization, commit with `feat: add assignment management API`.

### Task 4: Administrator task screen and student list

**Files:**
- Create: `src/Assignments.test.tsx`
- Create: `src/Assignments.tsx`
- Modify: `src/App.tsx`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes the assignment API from Task 3.
- Produces a native date/type/deadline form, expected-student checkboxes, task status list, and publish/edit/recycle/restore actions.
- Produces student sections `待提交` and `最近7天内已截止` from published targeted tasks.

- [ ] Write failing UI tests for: default expected students are checked; saving sends the selected IDs; draft tasks expose edit/publish/recycle actions; recycled tasks expose restore; students never see administrator controls.
- [ ] Run the focused test and confirm failure because `Assignments.tsx` is absent.
- [ ] Implement one component using native `<input type="date">`, `<input type="datetime-local">`, radio/select controls, checkboxes, and existing fetch/CSS patterns. Do not add a router, state library, form library, or component library.
- [ ] Make the administrator dashboard task cards open this screen and make the student dashboard render its assignment list.
- [ ] Run focused tests, all tests, typecheck, and build.
- [ ] After explicit authorization, commit with `feat: add assignment management screens`.

### Task 5: Local D1 and browser acceptance

**Files:**
- Modify only the smallest owning file and its focused test if verification exposes a defect.

**Interfaces:**
- Verifies the complete local task-management slice.

- [ ] Apply both migrations and seed only to local D1.
- [ ] Start the local Vite/Worker process and use synthetic accounts to create a draft, inspect its target, publish it, confirm the student can list it, edit it, recycle it, and restore it.
- [ ] In a desktop browser verify the administrator form, list states, student list, refresh persistence, and no horizontal overflow.
- [ ] Run `npm test`, `npm run typecheck`, `npm run build`, the privacy scan, `git diff --check`, and `git status --short`.
- [ ] Request a read-only code review and fix every valid Critical or Important issue with a failing regression test first.
- [ ] After explicit authorization, commit review fixes; keep the branch isolated until the user chooses merge, push, keep, or discard.
