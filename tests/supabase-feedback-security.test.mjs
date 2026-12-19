import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCorsHeaders,
  createDailyFeedbackCountUrl,
  isAllowedOrigin,
  isValidFeedbackRating,
  MAX_DAILY_FEEDBACK_SUBMISSIONS,
  MAX_REQUEST_BODY_BYTES,
  parseRequestBody,
  readBoundedRequestBody,
} from "../supabase/functions/feedback/security-utils.mjs";

test("CORS permits only EduTrack production and local Capacitor development origins", () => {
  assert.equal(isAllowedOrigin("https://mrtzttes001-creator.github.io"), true);
  assert.equal(isAllowedOrigin("https://localhost"), true);
  assert.equal(isAllowedOrigin("capacitor://localhost"), true);
  assert.equal(isAllowedOrigin("https://attacker.example"), false);

  const allowed = createCorsHeaders("https://mrtzttes001-creator.github.io");
  assert.equal(allowed.get("Access-Control-Allow-Origin"), "https://mrtzttes001-creator.github.io");
  assert.equal(allowed.get("Access-Control-Allow-Origin"), "https://mrtzttes001-creator.github.io");
  assert.equal(allowed.get("Vary"), "Origin");
  assert.equal(allowed.get("Cache-Control"), "no-store");

  const blocked = createCorsHeaders("https://attacker.example");
  assert.equal(blocked.get("Access-Control-Allow-Origin"), null);
  assert.notEqual(blocked.get("Access-Control-Allow-Origin"), "*");
  assert.equal(isAllowedOrigin(null), true);
});

test("request body parser rejects malformed, non-object, and oversized input", () => {
  assert.deepEqual(parseRequestBody("{"), {
    ok: false,
    status: 400,
    error: "INVALID_JSON",
  });
  assert.deepEqual(parseRequestBody("[]"), {
    ok: false,
    status: 400,
    error: "INVALID_REQUEST_BODY",
  });
  assert.deepEqual(parseRequestBody("null"), {
    ok: false,
    status: 400,
    error: "INVALID_REQUEST_BODY",
  });
  assert.deepEqual(parseRequestBody("x".repeat(MAX_REQUEST_BODY_BYTES + 1)), {
    ok: false,
    status: 413,
    error: "REQUEST_BODY_TOO_LARGE",
  });
  assert.deepEqual(parseRequestBody('{"action":"submit"}'), {
    ok: true,
    body: { action: "submit" },
  });
  assert.ok(MAX_REQUEST_BODY_BYTES >= 4096);
});

test("feedback daily quota query is scoped to one Firebase UID and UTC day", () => {
  const url = new URL(createDailyFeedbackCountUrl(
    "https://project.example/rest/v1/feedback_reports",
    "student/123",
    new Date("2026-12-17T16:45:00.000Z"),
  ));

  assert.equal(url.searchParams.get("select"), "id");
  assert.equal(url.searchParams.get("firebase_uid"), "eq.student/123");
  assert.equal(url.searchParams.get("created_at"), "gte.2026-12-17T00:00:00.000Z");
  assert.equal(url.searchParams.get("limit"), String(MAX_DAILY_FEEDBACK_SUBMISSIONS + 1));
  assert.equal(MAX_DAILY_FEEDBACK_SUBMISSIONS, 10);
});


test("streaming body reader rejects oversized chunked requests before full buffering", async () => {
  const encoder = new TextEncoder();
  const chunks = [
    encoder.encode('{"action":"submit","details":"'),
    encoder.encode("x".repeat(MAX_REQUEST_BODY_BYTES)),
    encoder.encode('"}'),
  ];
  let reads = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (reads < chunks.length) controller.enqueue(chunks[reads++]);
      else controller.close();
    },
  });
  const result = await readBoundedRequestBody(new Request("https://example.test", {
    method: "POST",
    body: stream,
    // Deliberately omit Content-Length to exercise chunked requests.
    duplex: "half",
  }));
  assert.deepEqual(result, {
    ok: false,
    status: 413,
    error: "REQUEST_BODY_TOO_LARGE",
  });
  assert.ok(reads < chunks.length, "reader should cancel before consuming every chunk");
});

test("streaming body reader accepts valid UTF-8 JSON and rejects invalid UTF-8", async () => {
  const valid = await readBoundedRequestBody(new Request("https://example.test", {
    method: "POST",
    body: '{"action":"submit"}',
  }));
  assert.deepEqual(valid, { ok: true, body: { action: "submit" } });

  const invalid = new Request("https://example.test", {
    method: "POST",
    body: new Uint8Array([0x7b, 0xff, 0x7d]),
  });
  const rejected = await readBoundedRequestBody(invalid);
  assert.deepEqual(rejected, {
    ok: false,
    status: 400,
    error: "INVALID_REQUEST_BODY",
  });
});

test("standalone notes accept zero stars only with the other category", () => {
  assert.equal(isValidFeedbackRating("other", 0), true);
  assert.equal(isValidFeedbackRating("bug", 0), false);
  assert.equal(isValidFeedbackRating("suggestion", 0), false);
  assert.equal(isValidFeedbackRating("experience", 0), false);
  assert.equal(isValidFeedbackRating("other", 1), true);
  assert.equal(isValidFeedbackRating("bug", 5), true);
  assert.equal(isValidFeedbackRating("experience", 6), false);
  assert.equal(isValidFeedbackRating("other", -1), false);
  assert.equal(isValidFeedbackRating("other", 2.5), false);
});
