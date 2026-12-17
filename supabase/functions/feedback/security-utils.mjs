const ALLOWED_ORIGINS = new Set([
  "https://mrtzttes001-creator.github.io",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

export const MAX_REQUEST_BODY_BYTES = 8 * 1024;
export const MAX_DAILY_FEEDBACK_SUBMISSIONS = 10;

export function isAllowedOrigin(origin) {
  return !origin || ALLOWED_ORIGINS.has(origin);
}

export function createCorsHeaders(origin) {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return headers;
}

export function parseRequestBody(raw) {
  if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BODY_BYTES) {
    return { ok: false, status: 413, error: "REQUEST_BODY_TOO_LARGE" };
  }

  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: "INVALID_JSON" };
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, status: 400, error: "INVALID_REQUEST_BODY" };
  }

  return { ok: true, body: value };
}

export function createDailyFeedbackCountUrl(restUrl, firebaseUid, now = new Date()) {
  const url = new URL(restUrl);
  const startOfUtcDay = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  ));

  url.searchParams.set("select", "id");
  url.searchParams.set("firebase_uid", "eq." + firebaseUid);
  url.searchParams.set("created_at", "gte." + startOfUtcDay.toISOString());
  url.searchParams.set("limit", String(MAX_DAILY_FEEDBACK_SUBMISSIONS + 1));
  return url.toString();
}
