import { describe, expect, it } from "vitest";

import { handleRequest } from "./index";

describe("health endpoint", () => {
  it("identifies the ClassDesk service", async () => {
    const response = await handleRequest(
      new Request("http://localhost/api/health"),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      service: "classdesk",
    });
  });
});
