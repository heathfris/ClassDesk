import { describe, expect, it, vi } from "vitest";

import { createUploadAuthorization, objectInfo, removeObject } from "./storage";

function bucket() {
  return {
    createSignedUploadUrl: vi.fn().mockResolvedValue({
      data: { fullSignedURL: "https://storage.test/upload", token: "temporary-token", path: "objects/file.zip" },
      error: null,
    }),
    info: vi.fn().mockResolvedValue({ data: { size: 123, etag: "etag-1" }, error: null }),
    remove: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
}

describe("CloudBase private storage", () => {
  it("authorizes only the requested random object path", async () => {
    const client = bucket();
    await expect(createUploadAuthorization(client, "assignments/a/s/random.zip")).resolves.toEqual({
      uploadUrl: "https://storage.test/upload",
      uploadToken: "temporary-token",
      objectKey: "assignments/a/s/random.zip",
    });
    expect(client.createSignedUploadUrl).toHaveBeenCalledWith("assignments/a/s/random.zip");
  });

  it("uses cloud metadata for completion and removes by exact path", async () => {
    const client = bucket();
    await expect(objectInfo(client, "objects/file.zip")).resolves.toEqual({ size: 123, etag: "etag-1" });
    await removeObject(client, "objects/file.zip");
    expect(client.remove).toHaveBeenCalledWith(["objects/file.zip"]);
  });
});
