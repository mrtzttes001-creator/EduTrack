import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import plistDefault, { build, parse, parseBinary } from 'plist';

const require = createRequire(import.meta.url);
const commonJsPlist = require('plist');

function rawBinaryPlist(objects, topObject = 0) {
  const bytes = [...'bplist00'].map((character) => character.charCodeAt(0));
  const offsets = [];

  for (const object of objects) {
    offsets.push(bytes.length);
    bytes.push(...object);
  }

  const offsetTableOffset = bytes.length;
  bytes.push(...offsets);

  const uint64 = (value) => [0, 0, 0, 0, 0, 0, 0, value];
  bytes.push(
    0, 0, 0, 0, 0, 0, // unused trailer bytes
    1, // offset table entry size
    1, // object reference size
    ...uint64(objects.length),
    ...uint64(topObject),
    ...uint64(offsetTableOffset),
  );

  return new Uint8Array(bytes);
}

test('plist adapter preserves CommonJS and ESM-compatible exports', () => {
  assert.equal(typeof commonJsPlist.parse, 'function');
  assert.equal(typeof commonJsPlist.build, 'function');
  assert.strictEqual(commonJsPlist.default, commonJsPlist);
  assert.equal(typeof plistDefault.parse, 'function');
  assert.equal(typeof parse, 'function');
  assert.equal(typeof build, 'function');
  assert.equal(typeof parseBinary, 'function');
});

test('plist adapter still parses and builds XML property lists', () => {
  const source = { name: 'EduTrack', version: 1, enabled: true };
  const xml = build(source);
  assert.deepEqual(parse(xml), source);
});

test('binary parser caches shared references instead of exponential expansion', () => {
  // Each array references the next object twice. Without memoization this
  // 40-object chain causes exponential parsing work.
  const objectCount = 40;
  const objects = [];

  for (let index = 0; index < objectCount - 1; index += 1) {
    objects.push([0xa2, index + 1, index + 1]);
  }
  objects.push([0x00]); // null

  const startedAt = Date.now();
  let value = parseBinary(rawBinaryPlist(objects));

  assert.ok(Date.now() - startedAt < 3000, 'shared references were not parsed efficiently');

  for (let index = 0; index < objectCount - 1; index += 1) {
    assert.ok(Array.isArray(value));
    assert.strictEqual(value[0], value[1]);
    value = value[0];
  }

  assert.equal(value, null);
});

test('binary parser rejects circular object references', () => {
  assert.throws(
    () => parseBinary(rawBinaryPlist([[0xa1, 0]])),
    /circular object reference/i,
  );
  assert.throws(
    () => parseBinary(rawBinaryPlist([[0xa1, 1], [0xa1, 0]])),
    /circular object reference/i,
  );
});

test('binary parser rejects object references outside the object table', () => {
  assert.throws(
    () => parseBinary(rawBinaryPlist([[0xa1, 5]])),
    /out of range/i,
  );
});
