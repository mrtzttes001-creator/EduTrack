import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const FIREBASE_PROJECT_ID = "edutrack-13bae";
const BUCKET = "student-library";
const MAX_BOOK_ID_LENGTH = 128;
const ALLOWED_ORIGINS = new Set([
  "https://mrtzttes001-creator.github.io",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function respond(status: number, body: Record<string, unknown>, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

function getServiceKey(): string {
  const managedKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (managedKeys) {
    try {
      const parsed = JSON.parse(managedKeys);
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch {
      console.error("Could not read managed Supabase server key configuration.");
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}

async function verifyFirebaseUser(request: Request): Promise<{ uid: string }> {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new Error("AUTH_REQUIRED");

  const verified = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: "https://securetoken.google.com/" + FIREBASE_PROJECT_ID,
    audience: FIREBASE_PROJECT_ID,
    algorithms: ["RS256"],
  });

  const claims = verified.payload;
  if (
    typeof claims.sub !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub)
    || claims.email_verified !== true
  ) {
    throw new Error("VERIFIED_USER_REQUIRED");
  }
  return { uid: claims.sub };
}

async function readBoundedJson(request: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("REQUEST_TOO_LARGE");
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof Error && error.message === "REQUEST_TOO_LARGE") throw error;
    return null;
  }
}

function validateBookId(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_BOOK_ID_LENGTH) {
    throw new Error("INVALID_BOOK_ID");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("INVALID_BOOK_ID");
  return value;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return new Response("Forbidden", { status: 403, headers: corsHeaders(origin) });
  }
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (request.method !== "POST") return respond(405, { error: "METHOD_NOT_ALLOWED" }, origin);

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 4096) {
    return respond(413, { error: "REQUEST_TOO_LARGE" }, origin);
  }

  let body: Record<string, unknown> | null;
  try {
    body = await readBoundedJson(request, 4096);
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEST_TOO_LARGE") {
      return respond(413, { error: "REQUEST_TOO_LARGE" }, origin);
    }
    return respond(400, { error: "INVALID_JSON" }, origin);
  }
  if (!body) return respond(400, { error: "INVALID_REQUEST" }, origin);

  try {
    const user = await verifyFirebaseUser(request);
    const bookId = validateBookId(body.bookId);
    const action = typeof body.action === "string" ? body.action : "";

    const projectUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = getServiceKey();
    if (!projectUrl || !serviceKey) {
      return respond(503, { error: "STORAGE_SERVER_CONFIG_MISSING" }, origin);
    }

    const supabase = createClient(projectUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data: withinDailyLimit, error: limitError } = await supabase.rpc(
      "consume_student_library_api_limit",
      {
        p_firebase_uid: user.uid,
        p_utc_day: new Date().toISOString().slice(0, 10),
        p_daily_limit: 300,
      },
    );
    if (limitError) {
      console.error("Could not enforce the student-library daily limit.", limitError.message);
      return respond(503, { error: "STORAGE_RATE_LIMIT_CHECK_FAILED" }, origin);
    }
    if (withinDailyLimit !== true) {
      return respond(429, { error: "STORAGE_DAILY_LIMIT_EXCEEDED" }, origin);
    }

    const objectPath = user.uid + "/" + bookId + ".pdf";
    const storage = supabase.storage.from(BUCKET);

    if (action === "create-upload-url") {
      const { data, error } = await storage.createSignedUploadUrl(objectPath, { upsert: true });
      if (error || !data?.token) {
        console.error("Could not create a private student-library upload URL.", error?.message);
        return respond(503, { error: "UPLOAD_URL_UNAVAILABLE" }, origin);
      }
      return respond(200, { path: objectPath, token: data.token }, origin);
    }

    if (action === "create-download-url") {
      const { data, error } = await storage.createSignedUrl(objectPath, 120);
      if (error || !data?.signedUrl) {
        console.error("Could not create a private student-library download URL.", error?.message);
        return respond(404, { error: "BOOK_FILE_NOT_FOUND" }, origin);
      }
      return respond(200, { signedUrl: data.signedUrl }, origin);
    }

    if (action === "delete") {
      const { error } = await storage.remove([objectPath]);
      if (error) {
        console.error("Could not delete a private student-library object.", error.message);
        return respond(503, { error: "BOOK_DELETE_FAILED" }, origin);
      }
      return respond(200, { success: true }, origin);
    }

    return respond(400, { error: "UNKNOWN_ACTION" }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "AUTH_REQUIRED" ? 401
      : message === "VERIFIED_USER_REQUIRED" ? 403
      : message === "INVALID_BOOK_ID" ? 400
      : 401;
    return respond(status, {
      error: status === 401 ? "AUTHENTICATION_FAILED" : message,
    }, origin);
  }
});
