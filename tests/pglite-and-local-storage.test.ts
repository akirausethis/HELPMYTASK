import { afterAll, describe, expect, it } from "vitest";
import {
  closeDb,
  ensureDbReady,
  eq,
  users,
  workspaceMembers,
  workspaces,
} from "../packages/db/src";
import {
  buildWorkspaceObjectKey,
  completeMultipartUpload,
  createLocalSignedUrl,
  deleteStoredObject,
  getStoredObjectBuffer,
  initMultipartUpload,
  putStoredObjectBuffer,
  verifyLocalSignedUrl,
  writeLocalMultipartPart,
} from "../packages/storage/src";

describe("Zero-config local PGlite PostgreSQL & private local storage", () => {
  afterAll(async () => {
    await closeDb();
  });

  it("boots embedded PGlite PostgreSQL + pgvector, applies migrations, and persists workspaces", async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPgliteDir = process.env.PGLITE_DATA_DIR;
    delete process.env.DATABASE_URL;
    process.env.PGLITE_DATA_DIR = "memory://";

    try {
      await closeDb();
      const db = await ensureDbReady();

      const userId = "test-user-pglite-1";
      await db.insert(users).values({
        id: userId,
        name: "Siti Rahma",
        email: "siti@campus.ac.id",
        emailVerified: true,
      });

      const [createdWs] = await db
        .insert(workspaces)
        .values({
          ownerId: userId,
          title: "Pengantar Ilmu Ekonomi",
          description: "Semester 2 reading materials",
          defaultLanguage: "id",
        })
        .returning();

      expect(createdWs).toBeDefined();
      expect(createdWs!.title).toBe("Pengantar Ilmu Ekonomi");

      await db.insert(workspaceMembers).values({
        workspaceId: createdWs!.id,
        userId,
        role: "owner",
      });

      const fetched = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.ownerId, userId));

      expect(fetched).toHaveLength(1);
      expect(fetched[0]!.defaultLanguage).toBe("id");
    } finally {
      await closeDb();
      if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
      else delete process.env.DATABASE_URL;
      if (prevPgliteDir !== undefined)
        process.env.PGLITE_DATA_DIR = prevPgliteDir;
      else delete process.env.PGLITE_DATA_DIR;
    }
  });

  it("signs, verifies, and round-trips local private storage objects and multipart uploads", async () => {
    const key = buildWorkspaceObjectKey({
      workspaceId: "ws-local-test",
      category: "document-original",
      entityId: "doc-local-1",
      filename: "materi-bab-1.pdf",
    });

    const exp = Math.floor(Date.now() / 1000) + 300;
    const url = createLocalSignedUrl({
      op: "put",
      key,
      exp,
      ct: "application/pdf",
    });
    const parsed = new URL(`http://localhost:3000${url}`);
    const sig = parsed.searchParams.get("sig") ?? "";

    expect(
      verifyLocalSignedUrl({ op: "put", key, exp, ct: "application/pdf" }, sig)
    ).toBe(true);
    expect(
      verifyLocalSignedUrl(
        { op: "put", key: `${key}.tampered`, exp, ct: "application/pdf" },
        sig
      )
    ).toBe(false);
    expect(
      verifyLocalSignedUrl(
        { op: "put", key, exp: exp - 1000, ct: "application/pdf" },
        sig
      )
    ).toBe(false);

    // Direct put/get/delete round-trip
    const payload = new TextEncoder().encode("%PDF-1.4\nhello local storage");
    await putStoredObjectBuffer({
      key,
      body: payload,
      contentType: "application/pdf",
    });
    const readBack = await getStoredObjectBuffer(key);
    expect(Buffer.from(readBack).toString("utf8")).toBe(
      "%PDF-1.4\nhello local storage"
    );
    await deleteStoredObject(key);

    // Multipart upload round-trip
    const mpKey = buildWorkspaceObjectKey({
      workspaceId: "ws-local-test",
      category: "document-original",
      entityId: "doc-local-mp",
      filename: "multipart.pdf",
    });
    const { uploadId } = await initMultipartUpload({
      key: mpKey,
      contentType: "application/pdf",
    });
    const etag1 = await writeLocalMultipartPart({
      uploadId,
      partNumber: 1,
      body: Buffer.from("PART1-"),
    });
    const etag2 = await writeLocalMultipartPart({
      uploadId,
      partNumber: 2,
      body: Buffer.from("PART2"),
    });
    await completeMultipartUpload({
      key: mpKey,
      uploadId,
      parts: [
        { partNumber: 1, etag: etag1 },
        { partNumber: 2, etag: etag2 },
      ],
    });
    const assembled = await getStoredObjectBuffer(mpKey);
    expect(Buffer.from(assembled).toString("utf8")).toBe("PART1-PART2");
    await deleteStoredObject(mpKey);
  });
});
