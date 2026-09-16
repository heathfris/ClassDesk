import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

import { handleRequest } from "./index";
import type { CloudBaseDatabase } from "./database";
import type { StorageBucket } from "./storage";

const MAX_BODY_BYTES = 16 * 1024;

async function toRequest(request: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("request body too large");
    chunks.push(buffer);
  }

  const protocol = request.headers["x-forwarded-proto"] ?? "http";
  const host = request.headers.host ?? "127.0.0.1";
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }

  return new Request(`${protocol}://${host}${request.url ?? "/"}`, {
    method: request.method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
}

async function send(response: Response, target: ServerResponse): Promise<void> {
  target.statusCode = response.status;
  response.headers.forEach((value, name) => target.setHeader(name, value));
  target.end(Buffer.from(await response.arrayBuffer()));
}

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

async function staticResponse(url: string, directory: string): Promise<Response> {
  const pathname = decodeURIComponent(new URL(url, "http://localhost").pathname);
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const root = resolve(directory);
  const path = resolve(root, relative);
  if (path !== root && !path.startsWith(`${root}${sep}`)) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(path);
    return new Response(body, { headers: { "Content-Type": CONTENT_TYPES[extname(path)] ?? "application/octet-stream" } });
  } catch {
    if (extname(relative)) return new Response("Not found", { status: 404 });
    return new Response(await readFile(resolve(root, "index.html")), {
      headers: { "Content-Type": CONTENT_TYPES[".html"] },
    });
  }
}

export function createHttpServer(
  db: CloudBaseDatabase,
  storage?: StorageBucket,
  environmentId?: string,
  staticDirectory?: string,
) {
  return createServer(async (request, response) => {
    try {
      if (staticDirectory && request.method === "GET" && !request.url?.startsWith("/api/")) {
        await send(await staticResponse(request.url ?? "/", staticDirectory), response);
        return;
      }
      await send(await handleRequest(await toRequest(request), db, storage, environmentId), response);
    } catch (error) {
      console.error(JSON.stringify({ event: "http_adapter_failed", error: String(error) }));
      response.writeHead(error instanceof Error && error.message === "request body too large" ? 413 : 500, {
        "Content-Type": "application/json; charset=utf-8",
      });
      response.end(JSON.stringify({ error: "服务器暂时无法处理请求" }));
    }
  });
}
