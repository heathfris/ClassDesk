interface StorageResult<T> { data: T | null; error: unknown }

export interface StorageBucket {
  createSignedUploadUrl(path: string): Promise<StorageResult<{
    fullSignedURL: string;
    token: string;
    path: string;
  }>>;
  info(path: string): Promise<StorageResult<{ size?: number | null; etag?: string | null }>>;
  remove(paths: string[]): Promise<StorageResult<unknown[]>>;
}

async function data<T>(result: Promise<StorageResult<T>>): Promise<T> {
  const { data, error } = await result;
  if (error) throw error;
  if (!data) throw new Error("CloudBase storage returned no data");
  return data;
}

export async function createUploadAuthorization(bucket: StorageBucket, objectKey: string) {
  const signed = await data(bucket.createSignedUploadUrl(objectKey));
  return { uploadUrl: signed.fullSignedURL, uploadToken: signed.token, objectKey };
}

export async function objectInfo(bucket: StorageBucket, objectKey: string) {
  const info = await data(bucket.info(objectKey));
  if (!Number.isInteger(info.size) || !info.size || !info.etag) {
    throw new Error("CloudBase storage metadata is incomplete");
  }
  return { size: info.size, etag: info.etag };
}

export async function removeObject(bucket: StorageBucket, objectKey: string): Promise<void> {
  await data(bucket.remove([objectKey]));
}
