import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/runners/background.js', import.meta.url), 'utf8');
const VERSION = 'a'.repeat(40);
const INSTALLED = 'b'.repeat(40);
const CHECKSUM = 'c'.repeat(64);
const RELEASE_URL = `https://github.com/mrtzttes001-creator/EduTrack/releases/download/ota-${VERSION}/bundle-${VERSION}.zip`;

function createRunner({ fetchImpl, preferences = {}, connectionType = 'wifi' } = {}) {
  const handlers = {};
  const values = new Map();
  const notifications = [];
  let fetchCalls = 0;
  const context = {
    addEventListener: (name, callback) => { handlers[name] = callback; },
    CapacitorKV: {
      get: key => ({ value: values.has(key) ? values.get(key) : null }),
      set: (key, value) => { values.set(key, value); },
      remove: key => values.delete(key),
    },
    CapacitorDevice: { getNetworkStatus: () => ({ connected: true, connectionType }) },
    CapacitorNotifications: { schedule: items => { notifications.push(...items); } },
    fetch: async (...args) => {
      fetchCalls += 1;
      if (!fetchImpl) throw new Error('fetch mock missing');
      return fetchImpl(...args);
    },
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Date, JSON, Math, String, Number, Array, Object, RegExp, Error,
  };
  runInNewContext(source, context);
  const invoke = (name, args = {}) => new Promise((resolve, reject) => {
    assert.equal(typeof handlers[name], 'function', `handler ${name} exists`);
    handlers[name](resolve, reject, args);
  });
  const syncPreferences = ({ checkImmediately = false } = {}) => invoke('syncUpdatePreferences', {
    preferences: {
      backgroundEnabled: true,
      notificationsEnabled: true,
      intervalMinutes: 60,
      securityOnly: false,
      wifiOnly: false,
      ...preferences,
    },
    currentBuildVersion: INSTALLED,
    checkImmediately,
  });
  return {
    invoke, syncPreferences, notifications, values,
    get fetchCalls() { return fetchCalls; },
  };
}

function response(value) { return { status: 200, json: async () => value }; }
function manifest(overrides = {}) {
  return {
    version: VERSION,
    url: RELEASE_URL,
    checksum: CHECKSUM,
    changeType: 'feature',
    releaseNotes: 'إصدار جديد',
    ...overrides,
  };
}

test('temporary network failure does not suppress the next scheduled retry', async () => {
  let attempts = 0;
  const runner = createRunner({
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('temporary offline');
      return response(manifest());
    },
  });
  await runner.syncPreferences();
  await assert.rejects(runner.invoke('checkForUpdates'));
  const failedState = JSON.parse(runner.values.get('edutrack.update-background.state.v1') || '{}');
  assert.equal(failedState.lastCheckAt, undefined);
  await runner.invoke('checkForUpdates');
  assert.equal(runner.notifications.length, 1);
  assert.equal(runner.fetchCalls, 2);
});

test('a release triggers one notification and is not repeatedly announced', async () => {
  const runner = createRunner({ fetchImpl: async () => response(manifest()) });
  await runner.syncPreferences();
  await runner.invoke('checkForUpdates');
  await runner.invoke('checkForUpdates');
  assert.equal(runner.notifications.length, 1);
  assert.equal(runner.fetchCalls, 1);
  assert.equal(runner.notifications[0].actionTypeId, 'open-updates');
  assert.equal(runner.notifications[0].channelId, 'edutrack-updates-v2');
  assert.equal(runner.notifications[0].smallIcon, 'ic_stat_edutrack');
});

test('security-only preference suppresses ordinary feature releases', async () => {
  const runner = createRunner({
    fetchImpl: async () => response(manifest()),
    preferences: { securityOnly: true },
  });
  await runner.syncPreferences();
  await runner.invoke('checkForUpdates');
  assert.equal(runner.notifications.length, 0);
  assert.equal(runner.fetchCalls, 1);
});

test('untrusted bundle URLs are rejected without notification or successful-check timestamp', async () => {
  const runner = createRunner({
    fetchImpl: async () => response(manifest({ url: 'https://attacker.example/payload.zip' })),
  });
  await runner.syncPreferences();
  await assert.rejects(runner.invoke('checkForUpdates'));
  assert.equal(runner.notifications.length, 0);
  const state = JSON.parse(runner.values.get('edutrack.update-background.state.v1') || '{}');
  assert.equal(state.lastCheckAt, undefined);
});

test('background checks remain disabled until the user enables them', async () => {
  const runner = createRunner({
    fetchImpl: async () => response(manifest()),
    preferences: { backgroundEnabled: false },
  });
  await runner.syncPreferences();
  await runner.invoke('checkForUpdates');
  assert.equal(runner.fetchCalls, 0);
  assert.equal(runner.notifications.length, 0);
});


test('five-minute update interval is accepted by the background runner', async () => {
  const runner = createRunner({
    fetchImpl: async () => response(manifest()),
    preferences: { intervalMinutes: 5 },
  });
  runner.values.set(
    'edutrack.update-background.state.v1',
    JSON.stringify({ lastCheckAt: Date.now() - (5 * 60 * 1000) - 1000 }),
  );
  await runner.syncPreferences();
  await runner.invoke('checkForUpdates');
  assert.equal(runner.fetchCalls, 1);
});

test('Wi-Fi-only preference skips background checks on mobile data', async () => {
  const runner = createRunner({
    fetchImpl: async () => response(manifest()),
    preferences: { wifiOnly: true },
    connectionType: 'cellular',
  });
  await runner.syncPreferences();
  await runner.invoke('checkForUpdates');
  assert.equal(runner.fetchCalls, 0);
  assert.equal(runner.notifications.length, 0);
});


test('enabling update alerts performs an immediate check and schedules the notification', async () => {
  const runner = createRunner({ fetchImpl: async () => response(manifest()) });
  const startedAt = Date.now();
  await runner.syncPreferences({ checkImmediately: true });
  assert.equal(runner.fetchCalls, 1);
  assert.equal(runner.notifications.length, 1);
  assert.equal(runner.notifications[0].actionTypeId, 'open-updates');
  assert.ok(runner.notifications[0].scheduleAt.getTime() > startedAt);
});
