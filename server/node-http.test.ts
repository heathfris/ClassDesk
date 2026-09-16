import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createHttpServer } from "./node-http";

describe("CloudBase HTTP function server", () => {
  const servers: ReturnType<typeof createHttpServer>[] = [];
  const directories: string[] = [];

  afterEach(async () => {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => {
      server.close(() => resolve());
    })));
    await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("serves the Fetch handler through Node HTTP", async () => {
    const db = {
      from: vi.fn(),
      rpc: vi.fn(),
    };
    const server = createHttpServer(db);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing port");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      service: "classdesk",
    });
  });

  it("serves the built website and keeps API routes on the same origin", async () => {
    const directory = await mkdtemp(join(tmpdir(), "classdesk-static-"));
    directories.push(directory);
    await writeFile(join(directory, "index.html"), "<h1>ClassDesk</h1>");
    const server = createHttpServer({ from: vi.fn(), rpc: vi.fn() }, undefined, undefined, directory);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing port");

    const page = await fetch(`http://127.0.0.1:${address.port}/`);
    const api = await fetch(`http://127.0.0.1:${address.port}/api/health`);

    expect(page.headers.get("Content-Type")).toContain("text/html");
    expect(await page.text()).toBe("<h1>ClassDesk</h1>");
    await expect(api.json()).resolves.toEqual({ ok: true, service: "classdesk" });
  });
});
