import { handleAuthRoute } from "./auth/routes";
import { cleanupExpiredAssignments, handleAssignmentRoute } from "./assignments/routes";
import { handleStudentRoute } from "./students/routes";
import { cleanupExpiredSubmissions, handleSubmissionRoute } from "./submissions/routes";
import { handleAttendanceRoute } from "./attendance/routes";
import { completeExpiredAttendance } from "./attendance/completion";
import { handleLedgerRoute, materializeCompletionLedger } from "./ledger/routes";
import { handleFeedbackRoute } from "./feedback/routes";
import { handleFeedbackReviewRoute } from "./feedback/review";
import { handleFeedbackTasks, processFeedbackQueue } from "./feedback/triage";

export async function handleRequest(
  request: Request,
  env?: Env,
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/api/health") {
    return Response.json({ ok: true, service: "classdesk" });
  }

  if (env) {
    const feedbackReviewResponse = await handleFeedbackReviewRoute(request, env);
    if (feedbackReviewResponse) return feedbackReviewResponse;
    const feedbackResponse = await handleFeedbackRoute(request, env);
    if (feedbackResponse) return feedbackResponse;
    const authResponse = await handleAuthRoute(request, env);
    if (authResponse) {
      return authResponse;
    }
    const studentResponse = await handleStudentRoute(request, env);
    if (studentResponse) {
      return studentResponse;
    }
    const attendanceResponse = await handleAttendanceRoute(request, env);
    if (attendanceResponse) {
      return attendanceResponse;
    }
    const ledgerResponse = await handleLedgerRoute(request, env);
    if (ledgerResponse) {
      return ledgerResponse;
    }
    const submissionResponse = await handleSubmissionRoute(request, env);
    if (submissionResponse) {
      return submissionResponse;
    }
    const assignmentResponse = await handleAssignmentRoute(request, env);
    if (assignmentResponse) {
      return assignmentResponse;
    }
  }

  return Response.json({ error: "Not found" }, { status: 404 });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
  queue(batch, env) {
    return handleFeedbackTasks(batch, env);
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(completeExpiredAttendance(env.DB).catch((error) => {
      console.error("attendance automatic completion failed", error);
    }));
    ctx.waitUntil(processFeedbackQueue(env).catch(() => {
      console.error(JSON.stringify({ event: "feedback_processing_failed" }));
    }));
    ctx.waitUntil(cleanupExpiredAssignments(env).catch((error) => {
      console.error("assignment cleanup failed", error);
    }));
    ctx.waitUntil(cleanupExpiredSubmissions(env).catch((error) => {
      console.error("submission cleanup failed", error);
    }));
    ctx.waitUntil(materializeCompletionLedger(env.DB).catch((error) => {
      console.error("completion ledger materialization failed", error);
    }));
  },
} satisfies ExportedHandler<Env>;
