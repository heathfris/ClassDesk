# AGENTS.md

## Project

This repository is for **ClassDesk**, a class workflow tool for attendance, leave records, assignment collection, standardized naming, and administrator export.

## Working Agreement

- Use Simplified Chinese for user-facing communication and interface copy.
- Discussion, requirements alignment, planning, and implementation are separate stages.
- Do not create application code, scaffold frameworks, install dependencies, or choose deployment services until the user explicitly says to start implementation.
- A request to discuss, investigate, compare, design, or formally start the project is not implementation authorization.
- Before implementation, confirm the observable acceptance criteria and inspect the real attendance workbook, roster, naming examples, and expected export structure.
- Make the smallest change that satisfies the currently approved stage. Do not add speculative features.
- Do not commit, push, publish, deploy, or create a pull request unless the user explicitly requests that action.
- Treat `docs/requirements.md` as the approved V1 business baseline. If a later discussion changes it, update the document before implementation.
- Multiple Codex tasks may work on independent subsystems only when useful. Each task must read this file and `docs/requirements.md`, stay within its assigned files, and report decisions or conflicts to the main task.
- Specialist task instructions live in `docs/agents/assignments/AGENTS.md`, `docs/agents/attendance-excel/AGENTS.md`, and `docs/agents/cloudflare/AGENTS.md`.

## Current Domain Facts

- The class currently has 36 enrolled students divided into 6 groups.
- Ten students are generally exempt from assignments because of postgraduate or civil-service exam preparation.
- One additional student currently receives similar non-submission treatment for personal reasons.
- Groups 1-5 contain the current regular assignment roster of 25 students. Group 6 contains the 11 students who currently do not submit assignments.
- The class monitor handles attendance and collects assignments before sending organized results to the teacher.
- The class monitor and teacher are intended administrators.
- Typical submissions are design files or frontend-code archives and average about 20 MB each.

Do not hard-code 25 as the permanent class size. Preserve all enrolled students and model whether each student is expected for a specific attendance session or assignment. Historical expectations must not change when a student's later status changes.

## Product Boundaries

- The platform should become the single normal submission channel; exceptions must remain visible and auditable.
- Students should not control final exported filenames. Preserve the original filename as metadata and generate the teacher-facing name from the assignment and roster data.
- Batch export must follow the teacher's confirmed folder and filename conventions.
- AI image processing is optional assistance, not a source of truth. It may extract a proposed student name and leave time, but a human administrator must confirm the result before attendance data changes.
- Attendance workbook integration must use the real supplied template. Preserve its layout, formulas, styles, personal data, and original file unless the user explicitly approves a replacement.
- Do not send leave-note images, names, attendance records, or other personal data to an external service without explicit approval of that service and data flow.
- Never commit real student data, leave notes, uploaded assignments, credentials, tokens, generated archives, or local databases.

## Implementation Discipline

- Prefer a single deployable application and existing platform capabilities over custom infrastructure.
- Treat authentication, authorization, file validation, upload limits, data backup, and private file access as required before real-class use.
- Keep AI, reminders, automated messaging, multi-class support, and advanced analytics outside the first usable version unless explicitly promoted into scope.
- For behavior changes, write the smallest focused test first, confirm it fails for the intended reason, implement the minimum fix, and rerun the relevant suite.
- Test large-file upload and batch export with realistic file sizes before claiming readiness.
- Render and inspect the supported desktop interfaces on Windows and macOS before claiming UI completion.
- Reopen generated Excel and ZIP artifacts and verify their actual contents, filenames, and structure.

## Git Hygiene

- Inspect `git status` before editing and before reporting completion.
- Preserve unrelated user changes and untracked files.
- Stage only paths confirmed by the user when a commit is requested.
- A local commit is not permission to push.
