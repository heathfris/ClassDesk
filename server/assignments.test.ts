import { describe, expect, it, vi } from "vitest";

import { handleAssignmentRequest } from "./assignments";
import type { CloudBaseDatabase, LoginAccount } from "./database";

const owner: LoginAccount = {
  id: "owner-1",
  role: "owner",
  identifier: "owner@example.invalid",
  displayName: "测试管理员",
  passwordHash: "hash",
};

function database(results: Record<string, unknown>) {
  return {
    from: vi.fn(),
    rpc: vi.fn((name: string) => Promise.resolve({ data: results[name] ?? null, error: null })),
  } as unknown as CloudBaseDatabase;
}

describe("CloudBase assignment routes", () => {
  it("lists assignments using the current account", async () => {
    const assignments = [{ id: "assignment-1", title: "9.15练习", status: "draft" }];
    const db = database({ assignment_list: { assignments } });

    const response = await handleAssignmentRequest(
      new Request("https://classdesk.test/api/assignments"),
      db,
      owner,
    );

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ assignments });
    expect(db.rpc).toHaveBeenCalledWith("assignment_list", {
      p_account_id: "owner-1",
      p_now: expect.any(String),
    });
  });

  it("creates a draft through one atomic PostgreSQL function", async () => {
    const assignment = { id: "assignment-1", title: "9.15练习", status: "draft" };
    const db = database({ assignment_create: assignment });
    const response = await handleAssignmentRequest(new Request(
      "https://classdesk.test/api/assignments",
      {
        method: "POST",
        headers: { Origin: "https://classdesk.test", "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "9.15练习",
          assignedOn: "2026-09-15",
          kind: "练习",
          dueAt: "2026-09-16T08:00:00.000Z",
          note: "",
          targetStudentIds: ["student-1"],
        }),
      },
    ), db, owner);

    expect(response?.status).toBe(201);
    await expect(response?.json()).resolves.toEqual({ assignment });
    expect(db.rpc).toHaveBeenCalledWith("assignment_create", expect.objectContaining({
      p_actor_id: "owner-1",
      p_target_student_ids: ["student-1"],
    }));
  });

  it("publishes a draft through one atomic PostgreSQL function", async () => {
    const assignment = { id: "assignment-1", title: "9.15练习", status: "published" };
    const db = database({ assignment_publish: assignment });
    const response = await handleAssignmentRequest(new Request(
      "https://classdesk.test/api/assignments/assignment-1/publish",
      { method: "POST", headers: { Origin: "https://classdesk.test" } },
    ), db, owner);

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ assignment });
    expect(db.rpc).toHaveBeenCalledWith("assignment_publish", expect.objectContaining({
      p_actor_id: "owner-1",
      p_assignment_id: "assignment-1",
    }));
  });

  it("returns administrator submission status without file metadata", async () => {
    const payload = { assignments: [{
      id: "assignment-1",
      groups: [{ groupNumber: 1, members: [{ studentId: "student-1", name: "学生甲", submittedAt: null }] }],
    }] };
    const db = database({ assignment_submission_status: payload });
    const response = await handleAssignmentRequest(
      new Request("https://classdesk.test/api/assignment-submissions"),
      db,
      owner,
    );

    const json = await response?.json();
    expect(json).toEqual(payload);
    expect(JSON.stringify(json)).not.toContain("object_key");
  });

  it("blocks students from administrator operations", async () => {
    const db = database({});
    const response = await handleAssignmentRequest(
      new Request("https://classdesk.test/api/assignment-submissions"),
      db,
      { ...owner, role: "student" },
    );

    expect(response?.status).toBe(403);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
