import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getR2Env, getStorageMode } from "@helpmytask/core";
import { getAuthEnv, getLocalDataPath } from "@helpmytask/core/server";

let cachedClient: S3Client | null = null;

export function getR2Client(): { client: S3Client; bucket: string } {
  const env = getR2Env();
  if (!cachedClient) {
    cachedClient = new S3Client({
      region: "auto",
      endpoint: `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID,
        secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return { client: cachedClient, bucket: env.CLOUDFLARE_R2_BUCKET_NAME };
}

export type StorageAssetCategory =
  | "document-original"
  | "document-page"
  | "document-asset"
  | "recall-recording"
  | "podcast-audio"
  | "visual-scene"
  | "visual-render"
  | "export";

export function sanitizeStorageSegment(segment: string): string {
  return segment.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

export function buildWorkspaceObjectKey(params: {
  workspaceId: string;
  category: StorageAssetCategory;
  entityId: string;
  filename: string;
}): string {
  const safeFile = sanitizeStorageSegment(params.filename);
  const { workspaceId, category, entityId } = params;

  switch (category) {
    case "document-original":
      return `workspaces/${workspaceId}/documents/${entityId}/original/${safeFile}`;
    case "document-page":
      return `workspaces/${workspaceId}/documents/${entityId}/pages/${safeFile}`;
    case "document-asset":
      return `workspaces/${workspaceId}/documents/${entityId}/assets/${safeFile}`;
    case "recall-recording":
      return `workspaces/${workspaceId}/recall/${entityId}/${safeFile}`;
    case "podcast-audio":
      return `workspaces/${workspaceId}/podcasts/${entityId}/${safeFile}`;
    case "visual-scene":
      return `workspaces/${workspaceId}/visuals/${entityId}/scenes/${safeFile}`;
    case "visual-render":
      return `workspaces/${workspaceId}/visuals/${entityId}/renders/${safeFile}`;
    case "export":
      return `workspaces/${workspaceId}/exports/${entityId}/${safeFile}`;
  }
}

// ---------------------------------------------------------------------------
// Local Private Storage Helpers (used when Cloudflare R2 env vars are unset)
// ---------------------------------------------------------------------------

function getLocalStorageRoot(): string {
  const root = getLocalDataPath("storage");
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

export function resolveLocalStoragePath(key: string): string {
  const cleanKey = key.replace(/^\/+/, "").replace(/\\/g, "/");
  if (!cleanKey || cleanKey.includes("..")) {
    throw new Error("Invalid storage object key");
  }
  const root = path.resolve(getLocalStorageRoot());
  const resolved = path.resolve(root, cleanKey);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("Storage key resolves outside private storage directory");
  }
  return resolved;
}

function getMultipartPartPath(uploadId: string, partNumber: number): string {
  const safeUploadId = sanitizeStorageSegment(uploadId);
  return resolveLocalStoragePath(
    `.multipart/${safeUploadId}/part-${String(partNumber).padStart(6, "0")}`
  );
}

function getLocalSigningSecret(): string {
  return getAuthEnv().BETTER_AUTH_SECRET;
}

export interface LocalSignedUrlPayload {
  op: "put" | "get" | "part";
  key: string;
  exp: number;
  ct?: string;
  dl?: string;
  uploadId?: string;
  part?: number;
}

function computeLocalSignature(payload: LocalSignedUrlPayload): string {
  const canonical = [
    payload.op,
    payload.key,
    String(payload.exp),
    payload.ct ?? "",
    payload.dl ?? "",
    payload.uploadId ?? "",
    payload.part !== undefined ? String(payload.part) : "",
  ].join("\n");

  return createHmac("sha256", getLocalSigningSecret())
    .update(canonical)
    .digest("hex");
}

export function createLocalSignedUrl(payload: LocalSignedUrlPayload): string {
  const sig = computeLocalSignature(payload);
  const params = new URLSearchParams({
    op: payload.op,
    key: payload.key,
    exp: String(payload.exp),
    sig,
  });
  if (payload.ct) params.set("ct", payload.ct);
  if (payload.dl) params.set("dl", payload.dl);
  if (payload.uploadId) params.set("uploadId", payload.uploadId);
  if (payload.part !== undefined) params.set("part", String(payload.part));
  return `/api/storage/local?${params.toString()}`;
}

export function verifyLocalSignedUrl(
  payload: LocalSignedUrlPayload,
  signature: string
): boolean {
  if (!signature || payload.exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = computeLocalSignature(payload);
  const actualBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

export async function writeLocalMultipartPart(params: {
  uploadId: string;
  partNumber: number;
  body: Uint8Array | Buffer;
}): Promise<string> {
  const partPath = getMultipartPartPath(params.uploadId, params.partNumber);
  await fsp.mkdir(path.dirname(partPath), { recursive: true });
  await fsp.writeFile(partPath, params.body);
  return createHash("md5").update(params.body).digest("hex");
}

export async function readLocalObjectMeta(
  key: string
): Promise<{ contentType?: string } | null> {
  try {
    const metaPath = `${resolveLocalStoragePath(key)}.meta.json`;
    const raw = await fsp.readFile(metaPath, "utf8");
    return JSON.parse(raw) as { contentType?: string };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public Storage API (automatically selects Cloudflare R2 or Local Disk)
// ---------------------------------------------------------------------------

export async function createPresignedPutUrl(params: {
  key: string;
  contentType: string;
  expiresInSeconds?: number;
}): Promise<string> {
  if (getStorageMode() === "local-disk") {
    return createLocalSignedUrl({
      op: "put",
      key: params.key,
      ct: params.contentType,
      exp: Math.floor(Date.now() / 1000) + (params.expiresInSeconds ?? 600),
    });
  }

  const { client, bucket } = getR2Client();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: params.key,
    ContentType: params.contentType,
  });
  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 600,
  });
}

export async function createPresignedGetUrl(params: {
  key: string;
  expiresInSeconds?: number;
  downloadFilename?: string;
}): Promise<string> {
  if (getStorageMode() === "local-disk") {
    return createLocalSignedUrl({
      op: "get",
      key: params.key,
      dl: params.downloadFilename
        ? sanitizeStorageSegment(params.downloadFilename)
        : undefined,
      exp: Math.floor(Date.now() / 1000) + (params.expiresInSeconds ?? 300),
    });
  }

  const { client, bucket } = getR2Client();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: params.key,
    ...(params.downloadFilename
      ? {
          ResponseContentDisposition: `attachment; filename="${sanitizeStorageSegment(
            params.downloadFilename
          )}"`,
        }
      : {}),
  });
  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 300,
  });
}

export async function initMultipartUpload(params: {
  key: string;
  contentType: string;
}): Promise<{ uploadId: string; key: string }> {
  if (getStorageMode() === "local-disk") {
    const uploadId = randomUUID();
    const dir = resolveLocalStoragePath(`.multipart/${uploadId}`);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, "manifest.json"),
      JSON.stringify({ key: params.key, contentType: params.contentType })
    );
    return { uploadId, key: params.key };
  }

  const { client, bucket } = getR2Client();
  const res = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: params.key,
      ContentType: params.contentType,
    })
  );
  if (!res.UploadId) {
    throw new Error("R2 did not return an UploadId for multipart upload");
  }
  return { uploadId: res.UploadId, key: params.key };
}

export async function createPresignedPartUrl(params: {
  key: string;
  uploadId: string;
  partNumber: number;
  expiresInSeconds?: number;
}): Promise<string> {
  if (getStorageMode() === "local-disk") {
    return createLocalSignedUrl({
      op: "part",
      key: params.key,
      uploadId: params.uploadId,
      part: params.partNumber,
      exp: Math.floor(Date.now() / 1000) + (params.expiresInSeconds ?? 600),
    });
  }

  const { client, bucket } = getR2Client();
  const command = new UploadPartCommand({
    Bucket: bucket,
    Key: params.key,
    UploadId: params.uploadId,
    PartNumber: params.partNumber,
  });
  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 600,
  });
}

export async function completeMultipartUpload(params: {
  key: string;
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string }>;
}): Promise<void> {
  if (getStorageMode() === "local-disk") {
    const sorted = [...params.parts].sort(
      (a, b) => a.partNumber - b.partNumber
    );
    const chunks: Buffer[] = [];
    for (const part of sorted) {
      const partPath = getMultipartPartPath(params.uploadId, part.partNumber);
      chunks.push(await fsp.readFile(partPath));
    }
    const uploadDir = resolveLocalStoragePath(
      `.multipart/${sanitizeStorageSegment(params.uploadId)}`
    );
    let contentType = "application/octet-stream";
    try {
      const manifest = JSON.parse(
        await fsp.readFile(path.join(uploadDir, "manifest.json"), "utf8")
      ) as { contentType?: string };
      if (manifest.contentType) contentType = manifest.contentType;
    } catch {
      // ignore missing manifest
    }
    await putStoredObjectBuffer({
      key: params.key,
      body: Buffer.concat(chunks),
      contentType,
    });
    await fsp.rm(uploadDir, { recursive: true, force: true });
    return;
  }

  const { client, bucket } = getR2Client();
  await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: params.key,
      UploadId: params.uploadId,
      MultipartUpload: {
        Parts: [...params.parts]
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((part) => ({
            PartNumber: part.partNumber,
            ETag: part.etag.replace(/"/g, ""),
          })),
      },
    })
  );
}

export async function abortMultipartUpload(params: {
  key: string;
  uploadId: string;
}): Promise<void> {
  if (getStorageMode() === "local-disk") {
    const uploadDir = resolveLocalStoragePath(
      `.multipart/${sanitizeStorageSegment(params.uploadId)}`
    );
    await fsp.rm(uploadDir, { recursive: true, force: true });
    return;
  }

  const { client, bucket } = getR2Client();
  await client.send(
    new AbortMultipartUploadCommand({
      Bucket: bucket,
      Key: params.key,
      UploadId: params.uploadId,
    })
  );
}

export async function headStoredObject(key: string) {
  if (getStorageMode() === "local-disk") {
    const absPath = resolveLocalStoragePath(key);
    const stat = await fsp.stat(absPath);
    return {
      ContentLength: stat.size,
      LastModified: stat.mtime,
    };
  }

  const { client, bucket } = getR2Client();
  return client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
}

export async function deleteStoredObject(key: string): Promise<void> {
  if (getStorageMode() === "local-disk") {
    const absPath = resolveLocalStoragePath(key);
    await fsp.rm(absPath, { force: true });
    await fsp.rm(`${absPath}.meta.json`, { force: true });
    return;
  }

  const { client, bucket } = getR2Client();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function getStoredObjectBuffer(key: string): Promise<Uint8Array> {
  if (getStorageMode() === "local-disk") {
    const absPath = resolveLocalStoragePath(key);
    const buf = await fsp.readFile(absPath);
    return new Uint8Array(buf);
  }

  const { client, bucket } = getR2Client();
  const res = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
  if (!res.Body) {
    throw new Error(`Empty response body for R2 key: ${key}`);
  }
  return res.Body.transformToByteArray();
}

export async function putStoredObjectBuffer(params: {
  key: string;
  body: Uint8Array | Buffer;
  contentType: string;
}): Promise<void> {
  if (getStorageMode() === "local-disk") {
    const absPath = resolveLocalStoragePath(params.key);
    await fsp.mkdir(path.dirname(absPath), { recursive: true });
    await fsp.writeFile(absPath, params.body);
    await fsp.writeFile(
      `${absPath}.meta.json`,
      JSON.stringify({ contentType: params.contentType })
    );
    return;
  }

  const { client, bucket } = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: params.key,
      Body: params.body,
      ContentType: params.contentType,
    })
  );
}

export async function listStoredObjectsByPrefix(
  prefix: string
): Promise<Array<{ key: string; lastModified: Date | null }>> {
  if (getStorageMode() === "local-disk") {
    const root = path.resolve(getLocalStorageRoot());
    const cleanPrefix = prefix.replace(/^\/+/, "").replace(/\\/g, "/");
    const results: Array<{ key: string; lastModified: Date | null }> = [];

    async function walk(dir: string) {
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name === ".multipart") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (!entry.name.endsWith(".meta.json")) {
          const relKey = path.relative(root, full).replace(/\\/g, "/");
          if (relKey.startsWith(cleanPrefix)) {
            const stat = await fsp.stat(full);
            results.push({ key: relKey, lastModified: stat.mtime });
          }
        }
      }
    }

    await walk(root);
    return results.slice(0, 500);
  }

  const { client, bucket } = getR2Client();
  const res = await client.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      MaxKeys: 500,
    })
  );

  return (res.Contents ?? [])
    .filter((item): item is { Key: string; LastModified?: Date } =>
      Boolean(item.Key)
    )
    .map((item) => ({
      key: item.Key,
      lastModified: item.LastModified ?? null,
    }));
}
