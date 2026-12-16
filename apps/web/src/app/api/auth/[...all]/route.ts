import { serializeError } from "@helpmytask/core";
import { ensureDbReady } from "@helpmytask/db";
import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";

export async function GET(req: Request) {
  try {
    await ensureDbReady();
    const handler = toNextJsHandler(getAuth());
    return await handler.GET(req);
  } catch (error) {
    console.error("[AUTH_GET_ERROR]", error);
    const { status, body } = serializeError(error);
    return NextResponse.json(body, { status });
  }
}

export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const handler = toNextJsHandler(getAuth());
    return await handler.POST(req);
  } catch (error) {
    console.error("[AUTH_POST_ERROR]", error);
    const { status, body } = serializeError(error);
    return NextResponse.json(body, { status });
  }
}
