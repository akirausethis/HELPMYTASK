import { NextResponse } from "next/server";
import {
  enforceRateLimit,
  knowledgeSearchQuerySchema,
  knowledgeSynthesizeSchema,
  ValidationError,
} from "@helpmytask/core";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import {
  searchWorkspaceKnowledge,
  synthesizeSharedKnowledge,
} from "@/lib/knowledge-service";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);

  const parsed = knowledgeSearchQuerySchema.safeParse({
    workspaceId: url.searchParams.get("workspaceId"),
    q: url.searchParams.get("q"),
    documentIds: url.searchParams.get("documentIds") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    throw new ValidationError("Invalid search parameters", parsed.error.flatten());
  }

  const { workspaceId, q, documentIds, limit } = parsed.data;
  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const searchResult = await searchWorkspaceKnowledge({
    workspaceId,
    query: q,
    documentIds,
    limit,
  });

  return NextResponse.json(searchResult);
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`knowledge:synth:${session.user.id}`, 20, 60_000);

  const input = await parseJsonBody(req, knowledgeSynthesizeSchema);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "viewer");

  const result = await synthesizeSharedKnowledge({
    workspaceId: input.workspaceId,
    userId: session.user.id,
    documentIds: input.documentIds,
    language: input.language,
    forceRefresh: input.forceRefresh,
  });

  return NextResponse.json(result);
});
