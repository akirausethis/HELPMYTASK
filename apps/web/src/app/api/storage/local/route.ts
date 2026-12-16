import { createHash } from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";
import { getStorageMode } from "@helpmytask/core";
import {
  getStoredObjectBuffer,
  putStoredObjectBuffer,
  readLocalObjectMeta,
  verifyLocalSignedUrl,
  writeLocalMultipartPart,
} from "@helpmytask/storage";

const MAX_UPLOAD_BYTES = 150 * 1024 * 1024; // 150 MB safeguard

function inferContentType(key: string): string {
  const ext = path.extname(key).toLowerCase();
  switch (ext) {
    case ".pdf":
      return "application/pdf";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".wav":
      return "audio/wav";
    case ".mp3":
      return "audio/mpeg";
    case ".webm":
      return "audio/webm";
    case ".ogg":
      return "audio/ogg";
    case ".mp4":
      return "video/mp4";
    case ".vtt":
      return "text/vtt; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

export async function PUT(req: Request) {
  if (getStorageMode() !== "local-disk") {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Local storage endpoint is disabled" } },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const op = url.searchParams.get("op");
  const key = url.searchParams.get("key") ?? "";
  const exp = Number(url.searchParams.get("exp") ?? "0");
  const sig = url.searchParams.get("sig") ?? "";
  const ct = url.searchParams.get("ct") ?? undefined;
  const uploadId = url.searchParams.get("uploadId") ?? undefined;
  const partStr = url.searchParams.get("part");
  const part = partStr !== null ? Number(partStr) : undefined;

  if (op !== "put" && op !== "part") {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid upload operation" } },
      { status: 400 }
    );
  }

  const valid = verifyLocalSignedUrl(
    { op, key, exp, ct, uploadId, part },
    sig
  );
  if (!valid) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid or expired upload signature" } },
      { status: 401 }
    );
  }

  const arrayBuffer = await req.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "File exceeds upload size limit" } },
      { status: 413 }
    );
  }

  const body = new Uint8Array(arrayBuffer);

  if (op === "part" && uploadId && part !== undefined) {
    const etag = await writeLocalMultipartPart({
      uploadId,
      partNumber: part,
      body,
    });
    return new NextResponse(null, {
      status: 200,
      headers: { ETag: `"${etag}"` },
    });
  }

  const contentType =
    ct || req.headers.get("content-type") || inferContentType(key);

  await putStoredObjectBuffer({
    key,
    body,
    contentType,
  });

  const etag = createHash("md5").update(body).digest("hex");
  return new NextResponse(null, {
    status: 200,
    headers: { ETag: `"${etag}"` },
  });
}

export async function GET(req: Request) {
  if (getStorageMode() !== "local-disk") {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Local storage endpoint is disabled" } },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const op = url.searchParams.get("op");
  const key = url.searchParams.get("key") ?? "";
  const exp = Number(url.searchParams.get("exp") ?? "0");
  const sig = url.searchParams.get("sig") ?? "";
  const dl = url.searchParams.get("dl") ?? undefined;

  if (op !== "get") {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid download operation" } },
      { status: 400 }
    );
  }

  const valid = verifyLocalSignedUrl({ op: "get", key, exp, dl }, sig);
  if (!valid) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid or expired download link" } },
      { status: 401 }
    );
  }

  try {
    const bytes = await getStoredObjectBuffer(key);
    const meta = await readLocalObjectMeta(key);
    const contentType = meta?.contentType || inferContentType(key);

    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    });

    if (dl) {
      headers.set("Content-Disposition", `attachment; filename="${dl}"`);
    }

    return new NextResponse(Buffer.from(bytes), { status: 200, headers });
  } catch {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "Stored file not found" } },
      { status: 404 }
    );
  }
}
