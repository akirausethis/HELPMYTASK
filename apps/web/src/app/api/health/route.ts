import { NextResponse } from "next/server";
import { getServiceReadiness } from "@helpmytask/core";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "helpmytask-web",
    phase: "phase-1-foundation",
    readiness: getServiceReadiness(),
    timestamp: new Date().toISOString(),
  });
}
