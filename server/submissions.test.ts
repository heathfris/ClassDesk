import { describe, expect, it, vi } from "vitest";

import { handleSubmissionRequest } from "./submissions";
import type { CloudBaseDatabase, LoginAccount } from "./database";
import type { StorageBucket } from "./storage";

const student: LoginAccount = {
  id: "account-1",
  role: "student",
  identifier: "20230001",
  displayName: "学生甲",
  passwordHash: "hash",
};

function dependencies(results: Record<string, unknown>) {
  const db = {
    from: vi.fn(),
    rpc: vi.fn((name: string) => Promise.resolve({ data: results[name] ?? null, error: null })),
  } as unknown as CloudBaseDatabase;
  const storage = {
    createSignedUploadUrl: vi.fn().mockResolvedValue({
      data: { fullSignedURL: "https://storage.test/upload", token: "temporary-token", path: "object.zip" },
      error: null,
    }),
    info: vi.fn().mockResolvedValue({ data: { size: 3, etag: "etag-1" }, error: null }),
    remove: vi.fn().mockResolvedValue({ data: [], error: null }),
  } as StorageBucket;
  return { db, storage };
}

describe("CloudBase submission routes", () => {
  it("creates a one-object temporary upload authorization", async () => {
    const { db, storage } = dependencies({ submission_create_upload: { ok: true } });
    const response = await handleSubmissionRequest(new Request(
      "https://classdesk.test/api/assignments/assignment-1/submission-uploads",
      {
        method: "POST",
        headers: { Origin: "https://classdesk.test", "Content-Type": "application/json" },
        body: JSON.stringify({ originalFilename: "作品.zip", fileSize: 3 }),
      },
    ), db, storage, student, "classdesk-v1-d9gtkc50f24a347e9");

    expect(response?.status).toBe(201);
    const body = await response?.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      uploadToken: "temporary-token",
      objectKey: expect.stringMatching(/^assignments\/assignment-1\/account-1\/[0-9a-f-]+\.zip$/),
      bucket: "classdesk-submissions",
      environmentId: "classdesk-v1-d9gtkc50f24a347e9",
    });
    expect(body).not.toHaveProperty("apiKey");
    expect(storage.createSignedUploadUrl).toHaveBeenCalledWith(body.objectKey);
    expect(db.rpc).toHaveBeenCalledWith("submission_create_upload", expect.objectContaining({
      p_actor_id: "account-1",
      p_assignment_id: "assignment-1",
      p_object_key: body.objectKey,
    }));
  });

  it("completes from cloud metadata and removes the replaced object afterward", async () => {
    const { db, storage } = dependencies({
      submission_get_upload: { objectKey: "new.zip", declaredSize: 3 },
      submission_complete: {
        submission: { originalFilename: "作品.zip", fileSize: 3, submittedAt: "2026-09-16T00:00:00.000Z" },
        replacedObjectKey: "old.zip",
      },
      submission_cleanup_complete: { ok: true },
    });
    const response = await handleSubmissionRequest(new Request(
      "https://classdesk.test/api/submission-uploads/upload-1/complete",
      { method: "POST", headers: { Origin: "https://classdesk.test" }, body: "{}" },
    ), db, storage, student, "env-1");

    expect(response?.status).toBe(200);
    expect(storage.info).toHaveBeenCalledWith("new.zip");
    expect(db.rpc).toHaveBeenCalledWith("submission_complete", expect.objectContaining({
      p_actual_size: 3,
      p_etag: "etag-1",
    }));
    expect(storage.remove).toHaveBeenCalledWith(["old.zip"]);
    await expect(response?.json()).resolves.toEqual({
      submission: { originalFilename: "作品.zip", fileSize: 3, submittedAt: "2026-09-16T00:00:00.000Z" },
    });
  });
});
