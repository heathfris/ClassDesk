export function handleRequest(request: Request): Response {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/api/health") {
    return Response.json({ ok: true, service: "classdesk" });
  }

  return Response.json({ error: "Not found" }, { status: 404 });
}

export default {
  fetch: handleRequest,
} satisfies ExportedHandler<Env>;
