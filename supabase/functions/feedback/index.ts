import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import {
  createCorsHeaders,
  createDailyFeedbackCountUrl,
  isAllowedOrigin,
  MAX_DAILY_FEEDBACK_SUBMISSIONS,
  MAX_REQUEST_BODY_BYTES,
  parseRequestBody,
} from "./security-utils.mjs";

const PROJECT_ID = "edutrack-13bae";
const MANAGER_EMAIL = "hsamalsmwr0@gmail.com";
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

function respond(status: number, body: Record<string, unknown>, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: createCorsHeaders(origin),
  });
}

async function verifyFirebaseUser(request: Request) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new Error("AUTH_REQUIRED");
  const verified = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: "https://securetoken.google.com/" + PROJECT_ID,
    audience: PROJECT_ID,
    algorithms: ["RS256"],
  });
  const claims = verified.payload;
  if (typeof claims.sub !== "string" || !claims.sub || claims.email_verified !== true) throw new Error("VERIFIED_EMAIL_REQUIRED");
  return {
    uid: claims.sub,
    email: typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "",
    name: typeof claims.name === "string" ? claims.name.trim() : "",
  };
}

function getServerKey(): string {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const parsed = JSON.parse(secretKeys);
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch (error) {
      console.error("Could not parse managed Supabase secret keys", error);
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  const send = (status: number, body: Record<string, unknown>) => respond(status, body, origin);

  if (!isAllowedOrigin(origin)) {
    return new Response("Forbidden", { status: 403, headers: createCorsHeaders(origin) });
  }
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: createCorsHeaders(origin) });
  }
  if (request.method !== "POST") return send(405, { error: "METHOD_NOT_ALLOWED" });

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
    return send(413, { error: "REQUEST_BODY_TOO_LARGE" });
  }

  const rawBody = await request.text();
  const parsedBody = parseRequestBody(rawBody);
  if (!parsedBody.ok) return send(parsedBody.status, { error: parsedBody.error });
  const body = parsedBody.body;

  try {
    const user = await verifyFirebaseUser(request);
    const action = typeof body.action === "string" ? body.action : "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = getServerKey();
    if (!supabaseUrl || !serviceKey) return send(503, { error: "SUPABASE_SERVER_CONFIG_MISSING" });
    const restUrl = supabaseUrl.replace(/\/+$/, "") + "/rest/v1/feedback_reports";
    const headers = {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    };

    if (action === "submit") {
      const category = body.category;
      const rating = Number(body.rating);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const details = typeof body.details === "string" ? body.details.trim() : "";
      if (!["bug", "suggestion", "experience", "other"].includes(category)) return send(400, { error: "INVALID_CATEGORY" });
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return send(400, { error: "INVALID_RATING" });
      if (title.length < 3 || title.length > 100 || details.length < 10 || details.length > 2000) return send(400, { error: "INVALID_CONTENT" });

      const dailyCountResponse = await fetch(createDailyFeedbackCountUrl(restUrl, user.uid), {
        method: "GET",
        headers: { ...headers, Prefer: "count=exact" },
      });
      if (!dailyCountResponse.ok) {
        logger.error("Supabase feedback rate-limit check failed", {
          status: dailyCountResponse.status,
          uid: user.uid,
        });
        return send(502, { error: "FEEDBACK_RATE_CHECK_FAILED" });
      }
      const dailyReports = await dailyCountResponse.json();
      if (!Array.isArray(dailyReports)) {
        logger.error("Supabase feedback rate-limit check returned an invalid response", { uid: user.uid });
        return send(502, { error: "FEEDBACK_RATE_CHECK_FAILED" });
      }
      if (dailyReports.length >= MAX_DAILY_FEEDBACK_SUBMISSIONS) {
        return send(429, { error: "RATE_LIMIT_EXCEEDED" });
      }

      const studentName = user.name || (user.email.includes("@") ? user.email.split("@")[0] : "طالب");
      const result = await fetch(restUrl, {
        method: "POST", headers,
        body: JSON.stringify({ firebase_uid: user.uid, student_name: studentName.slice(0, 80), category, rating, title, details, status: "new" }),
      });
      if (!result.ok) {
        const errorBody = (await result.text()).slice(0, 500);
        if (errorBody.includes("FEEDBACK_DAILY_LIMIT_EXCEEDED")) {
          return send(429, { error: "RATE_LIMIT_EXCEEDED" });
        }
        console.error("Supabase feedback insert failed", result.status, errorBody);
        return send(502, { error: "FEEDBACK_SAVE_FAILED" });
      }
      const rows = await result.json();
      return send(200, { id: rows?.[0]?.id || null });
    }

    if (user.email !== MANAGER_EMAIL) return send(403, { error: "MANAGER_ONLY" });
    if (action === "list") {
      const result = await fetch(restUrl + "?select=id,student_name,category,rating,title,details,status,created_at&order=created_at.desc&limit=100", { method: "GET", headers });
      if (!result.ok) {
        console.error("Supabase feedback list failed", result.status, (await result.text()).slice(0, 500));
        return send(502, { error: "FEEDBACK_LIST_FAILED" });
      }
      const rows = await result.json();
      return send(200, { reports: rows.map((row: Record<string, unknown>) => ({
        id: row.id, studentName: row.student_name, category: row.category, rating: row.rating,
        title: row.title, details: row.details, status: row.status, createdAt: row.created_at,
      })) });
    }
    if (action === "update-status") {
      const reportId = typeof body.reportId === "string" ? body.reportId : "";
      const status = body.status;
      if (!/^[0-9a-f-]{36}$/i.test(reportId) || !["new", "in-progress", "resolved"].includes(status)) return send(400, { error: "INVALID_UPDATE" });
      const result = await fetch(restUrl + "?id=eq." + encodeURIComponent(reportId), {
        method: "PATCH", headers, body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
      });
      if (!result.ok) {
        console.error("Supabase feedback update failed", result.status, (await result.text()).slice(0, 500));
        return send(502, { error: "FEEDBACK_UPDATE_FAILED" });
      }
      const updatedRows = await result.json().catch(() => []);
      if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
        return send(404, { error: "REPORT_NOT_FOUND" });
      }
      return send(200, { success: true });
    }
    return send(400, { error: "UNKNOWN_ACTION" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "AUTH_REQUIRED" ? 401 : message === "VERIFIED_EMAIL_REQUIRED" ? 403 : 401;
    return send(status, { error: status === 401 ? "AUTHENTICATION_FAILED" : message });
  }
});