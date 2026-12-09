import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { getBytes, ref, uploadBytes } from 'firebase/storage';

let testEnv;

before(async () => {
  const rules = await readFile(new URL('../storage.rules', import.meta.url), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-edutrack-security-rules',
    storage: { rules },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('verified students can upload and read only their own valid evidence files', async () => {
  const studentA = testEnv.authenticatedContext('student-a', {
    email: 'student.a@example.test',
    email_verified: true,
  }).storage();
  const studentB = testEnv.authenticatedContext('student-b', {
    email: 'student.b@example.test',
    email_verified: true,
  }).storage();

  const evidence = new Blob(['%PDF-1.7\nEduTrack evidence'], { type: 'application/pdf' });
  const ownRef = ref(studentA, 'studentEvidence/student-a/assignment-1/evidence-1');
  await assertSucceeds(uploadBytes(ownRef, evidence));
  await assertSucceeds(getBytes(ownRef));
  await assertFails(getBytes(ref(studentB, 'studentEvidence/student-a/assignment-1/evidence-1')));
  await assertFails(uploadBytes(
    ref(studentA, 'studentEvidence/student-b/assignment-1/forged'),
    evidence,
  ));
  await assertFails(uploadBytes(
    ref(studentA, 'studentEvidence/student-a/assignment-1/not-a-pdf'),
    new Blob(['plain text'], { type: 'text/plain' }),
  ));
});

test('students can sync only their own PDF library files', async () => {
  const studentA = testEnv.authenticatedContext('student-a', {
    email: 'student.a@example.test',
    email_verified: true,
  }).storage();
  const studentB = testEnv.authenticatedContext('student-b', {
    email: 'student.b@example.test',
    email_verified: true,
  }).storage();

  const pdf = new Blob(['%PDF-1.7\nEduTrack book'], { type: 'application/pdf' });
  const ownRef = ref(studentA, 'studentLibraries/student-a/book-1.pdf');
  await assertSucceeds(uploadBytes(ownRef, pdf));
  await assertSucceeds(getBytes(ownRef));
  await assertFails(getBytes(ref(studentB, 'studentLibraries/student-a/book-1.pdf')));
  await assertFails(uploadBytes(ref(studentA, 'studentLibraries/student-b/book.pdf'), pdf));
  await assertFails(uploadBytes(
    ref(studentA, 'studentLibraries/student-a/wrong-type.pdf'),
    new Blob(['not a PDF'], { type: 'text/plain' }),
  ));
});

test('unverified and unauthenticated accounts cannot access evidence storage', async () => {
  const unverified = testEnv.authenticatedContext('unverified-user', {
    email: 'unverified@example.test',
    email_verified: false,
  }).storage();
  const unauthenticated = testEnv.unauthenticatedContext().storage();
  const file = new Blob(['%PDF-1.7\nEvidence'], { type: 'application/pdf' });

  await assertFails(uploadBytes(ref(unverified, 'studentEvidence/unverified-user/a/file'), file));
  await assertFails(uploadBytes(ref(unauthenticated, 'studentEvidence/anonymous/a/file'), file));
});
