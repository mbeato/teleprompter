import { DeepgramClient } from "@deepgram/sdk";
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Mints a short-lived Deepgram access token so the browser can open a
 * direct WebSocket without ever seeing the long-lived API key.
 *
 * Rate-limited per IP — tokens are cheap to mint but they consume
 * Deepgram quota, so the endpoint shouldn't be looped from a single
 * client.
 */
export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many token requests. Slow down and try again shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPGRAM_API_KEY is not configured on the server" },
      { status: 500 },
    );
  }

  try {
    const deepgram = new DeepgramClient({ apiKey });
    const result = await deepgram.auth.v1.tokens.grant();
    return NextResponse.json({
      token: result.access_token,
      expiresIn: result.expires_in,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to mint Deepgram token";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  return "unknown";
}
