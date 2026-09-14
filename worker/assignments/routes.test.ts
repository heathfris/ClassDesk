import { describe, expect, it } from "vitest";

import { handleAssignmentRoute } from "./routes";

function studentDatabase(): D1Database {
  const statement = {
    bind() { return this; },
    first() {
      return Promise.resolve({
        id: "account-student-local",
        role: "student",
        identifier: "20230001",
        display_name: "学生甲",
        session_id: "session-local",
      });
    },
    run() { return Promise.resolve({ success: true }); },
  };
  return { prepare: () => statement } as unknown as D1Database;
}

describe("assignment route boundaries", () => {
  it("requires login before returning assignment options", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignment-options"),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(401);
  });

  it("rejects state changes without a same-origin request", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignments", { method: "POST" }),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(403);
  });

  it("does not let a student read the administrator roster", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignment-options", {
        headers: { Cookie: "classdesk_session=student-token" },
      }),
      { DB: studentDatabase() } as Env,
    );
    expect(response?.status).toBe(403);
  });

  it("returns 404 for an unknown assignment action", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignments/id/unknown"),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(404);
  });
});
