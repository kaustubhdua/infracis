import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/lib/distributed-rate-limit";

export const fail = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** Returns a response when the caller must stop, or null to continue. */
export async function guard(request: NextRequest, name: string, perMinute: number): Promise<NextResponse | null> {
  const ip = request.headers.get("x-real-ip")?.trim() || "unknown-client";
  const limit = await enforceRateLimit(`${name}:${ip}`, perMinute);
  if (!limit) return fail(503, "This service needs its shared rate limiter configured before it can call public data providers.");
  return limit.allowed ? null : fail(429, "Too many requests. Wait a minute and try again.");
}
