import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const PROJECT_ID = "edutrack-13bae";
const MANAGER_EMAIL = "hsamalsmwr0@gmail.com";
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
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
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond(405, { error: "METHOD_NOT_ALLOWED" });
  try {
    const user = await verifyFirebaseUser(request);
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = getServerKey();
    if (!supabaseUrl || !serviceKey) return respond(503, { error: "SUPABASE_SERVER_CONFIG_MISSING" });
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
      if (!["bug", "suggestion", "experience", "other"].includes(category)) return respond(400, { error: "INVALID_CATEGORY" });
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return respond(400, { error: "INVALID_RATING" });
      if (title.length < 3 || title.length > 100 || details.length < 10 || details.length > 2000) return respond(400, { error: "INVALID_CONTENT" });
      const studentName = user.name || (user.email.includes("@") ? user.email.split("@")[0] : "طالب");
      const result = await fetch(restUrl, {
        method: "POST", headers,
        body: JSON.stringify({ firebase_uid: user.uid, student_name: studentName.slice(0, 80), category, rating, title, details, status: "new" }),
      });
      if (!result.ok) {
        console.error("Supabase feedback insert failed", result.status, (await result.text()).slice(0, 500));
        return respond(502, { error: "FEEDBACK_SAVE_FAILED" });
      }
      const rows = await result.json();
      return respond(200, { id: rows?.[0]?.id || null });
    }

    if (user.email !== MANAGER_EMAIL) return respond(403, { error: "MANAGER_ONLY" });
    if (action === "list") {
      const result = await fetch(restUrl + "?select=id,student_name,category,rating,title,details,status,created_at&order=created_at.desc&limit=100", { method: "GET", headers });
      if (!result.ok) {
        console.error("Supabase feedback list failed", result.status, (await result.text()).slice(0, 500));
        return respond(502, { error: "FEEDBACK_LIST_FAILED" });
      }
      const rows = await result.json();
      return respond(200, { reports: rows.map((row: Record<string, unknown>) => ({
        id: row.id, studentName: row.student_name, category: row.category, rating: row.rating,
        title: row.title, details: row.details, status: row.status, createdAt: row.created_at,
      })) });
    }
    if (action === "update-status") {
      const reportId = typeof body.reportId === "string" ? body.reportId : "";
      const status = body.status;
      if (!/^[0-9a-f-]{36}$/i.test(reportId) || !["new", "in-progress", "resolved"].includes(status)) return respond(400, { error: "INVALID_UPDATE" });
      const result = await fetch(restUrl + "?id=eq." + encodeURIComponent(reportId), {
        method: "PATCH", headers, body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
      });
      if (!result.ok) {
        console.error("Supabase feedback update failed", result.status, (await result.text()).slice(0, 500));
        return respond(502, { error: "FEEDBACK_UPDATE_FAILED" });
      }
      return respond(200, { success: true });
    }
    return respond(400, { error: "UNKNOWN_ACTION" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "AUTH_REQUIRED" ? 401 : message === "VERIFIED_EMAIL_REQUIRED" ? 403 : 401;
    return respond(status, { error: status === 401 ? "AUTHENTICATION_FAILED" : message });
  }
});