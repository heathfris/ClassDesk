import { handleAuthRoute } from "./auth/routes";
import { handleAssignmentRoute } from "./assignments/routes";

export async function handleRequest(
  request: Request,
  env?: Env,
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/api/health") {
    return Response.json({ ok: true, service: "classdesk" });
  }

  if (env) {
    const authResponse = await handleAuthRoute(request, env);
    if (authResponse) {
      return authResponse;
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
} satisfies ExportedHandler<Env>;
