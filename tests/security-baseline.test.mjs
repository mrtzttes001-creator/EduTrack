import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const html = readFileSync("index.html", "utf8");
const androidCi = readFileSync(".github/workflows/android-apk.yml", "utf8");
const androidRelease = readFileSync(".github/workflows/android-release.yml", "utf8");

function directive(name) {
  const match = html.match(/Content-Security-Policy" content="([^"]+)"/i);
  assert.ok(match, "Content-Security-Policy meta tag must exist");
  const value = match[1].split(";").map(item => item.trim()).find(item => item.startsWith(name + " "));
  assert.ok(value, `CSP directive ${name} must exist`);
  return value;
}

test("CSP connection and frame destinations are explicit allowlists", () => {
  const connect = directive("connect-src");
  const frames = directive("frame-src");

  assert.ok(!/(^|\\s)https:(\\s|$)/.test(connect), "connect-src must not allow every HTTPS host");
  assert.ok(!/(^|\\s)wss:(\\s|$)/.test(connect), "connect-src must not allow every secure WebSocket host");
  assert.ok(!/(^|\\s)https:(\\s|$)/.test(frames), "frame-src must not allow every HTTPS host");

  for (const host of [
    "https://*.googleapis.com",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    "https://mrtzttes001-creator.github.io",
    "https://github.com",
  ]) assert.ok(connect.includes(host), `connect-src must allow ${host}`);

  for (const host of [
    "https://accounts.google.com",
    "https://www.google.com",
    "https://recaptcha.google.com",
  ]) assert.ok(frames.includes(host), `frame-src must allow ${host}`);
});

test("Debug Android builds are CI artifacts, never public releases", () => {
  assert.match(androidCi, /assembleDebug/);
  assert.match(androidCi, /edutrack-android-debug-qa/);
  assert.doesNotMatch(androidCi, /softprops\\/action-gh-release/);
  assert.doesNotMatch(androidCi, /Publish standalone APK for everyone/);
  assert.match(androidCi, /retire-legacy-debug-release/);
});

test("the public Android release workflow signs and verifies a non-debug APK", () => {
  assert.match(androidRelease, /assembleRelease/);
  assert.match(androidRelease, /verify --verbose --print-certs/);
  assert.match(androidRelease, /application-debuggable/);
});

test("CI workflows never auto-repair dependencies during deployment", () => {
  const paths = readdirSync(".github/workflows").filter(path => path.endsWith(".yml"));
  for (const path of paths) {
    const workflow = readFileSync(`.github/workflows/${path}`, "utf8");
    assert.equal(workflow.includes("npm audit fix"), false, `${path} must not mutate dependencies with npm audit fix`);
  }
});
