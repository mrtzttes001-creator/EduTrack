import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';

const projectId = 'demo-edutrack-security-rules';
let testEnv;

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();

    await Promise.all([
      setDoc(doc(db, 'usernames/student.a'), {
        uid: 'student-a',
        username: 'student.a',
      }),
      setDoc(doc(db, 'usernames/student.b'), {
        uid: 'student-b',
        username: 'student.b',
      }),
      setDoc(doc(db, 'studentProfiles/student-a'), {
        uid: 'student-a',
        email: 'student.a@example.test',
        name: 'Student A',
        username: 'student.a',
        publicId: 'ET-student-a',
        role: 'student',
      }),
      setDoc(doc(db, 'studentProfiles/student-b'), {
        uid: 'student-b',
        email: 'student.b@example.test',
        name: 'Student B',
        username: 'student.b',
        publicId: 'ET-student-b',
        role: 'student',
      }),
      setDoc(doc(db, 'studentRecords/student-a/grades/grade-a'), {
        subject: 'Business',
        title: 'Assessment',
        mark: 80,
        total: 100,
      }),
      setDoc(doc(db, 'studentRecords/student-b/grades/grade-b'), {
        subject: 'Business',
        title: 'Assessment',
        mark: 90,
        total: 100,
      }),
      setDoc(doc(db, 'users/student-a/private/studentData'), {
        taskState: { '1': 'done' },
        updatedAt: new Date(),
      }),
    ]);
  });
});

function studentDb(uid = 'student-a') {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@example.test`,
    email_verified: true,
  }).firestore();
}

function managerDb() {
  return testEnv.authenticatedContext('manager-uid', {
    email: 'hsamalsmwr0@gmail.com',
    email_verified: true,
  }).firestore();
}

test('username claim documents are readable only by their owner or manager', async () => {
  const studentA = studentDb();
  await assertSucceeds(getDoc(doc(studentA, 'usernames/student.a')));
  await assertFails(getDoc(doc(studentA, 'usernames/student.b')));
  await assertSucceeds(getDoc(doc(managerDb(), 'usernames/student.b')));
});

test('students can read and update only the validated private student data document', async () => {
  const studentA = studentDb();
  const ownData = doc(studentA, 'users/student-a/private/studentData');

  await assertSucceeds(getDoc(ownData));
  await assertSucceeds(setDoc(ownData, {
    taskState: { '1': 'done', '2': 'in-progress' },
    updatedAt: serverTimestamp(),
    profileName: 'Student A',
    birthDate: '2010-02-20',
    profileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownData, { role: 'admin' }, { merge: true }));
  await assertFails(setDoc(doc(studentA, 'users/student-a/private/extraSecrets'), {
    apiKey: 'not-allowed',
  }));
  await assertFails(getDoc(doc(studentA, 'users/student-b/private/studentData')));
  await assertFails(setDoc(doc(studentA, 'users/student-b/private/studentData'), {
    taskState: {},
  }));
});

test('students cannot read or modify another student grade records', async () => {
  const studentA = studentDb();
  await assertSucceeds(getDoc(doc(studentA, 'studentRecords/student-a/grades/grade-a')));
  await assertFails(getDoc(doc(studentA, 'studentRecords/student-b/grades/grade-b')));
  await assertFails(setDoc(doc(studentA, 'studentRecords/student-a/grades/grade-a'), {
    mark: 100,
    total: 100,
  }, { merge: true }));
  await assertSucceeds(getDoc(doc(managerDb(), 'studentRecords/student-b/grades/grade-b')));
});

test('manager-only collections reject student writes and allow verified manager writes', async () => {
  const studentA = studentDb();
  await assertFails(setDoc(doc(studentA, 'businessUnits/unit-1'), {
    title: 'Unauthorized unit',
    published: true,
  }));
  await assertFails(setDoc(doc(studentA, 'finalExams/exam-1'), {
    title: 'Unauthorized exam',
    published: true,
  }));

  const manager = managerDb();
  await assertSucceeds(setDoc(doc(manager, 'businessUnits/unit-1'), {
    title: 'Manager unit',
    published: false,
  }));
  await assertSucceeds(setDoc(doc(manager, 'finalExams/exam-1'), {
    title: 'Manager exam',
    published: false,
  }));
});

test('student profiles cannot be enumerated by student accounts', async () => {
  await assertFails(getDocs(collection(studentDb(), 'studentProfiles')));
  await assertSucceeds(getDocs(collection(managerDb(), 'studentProfiles')));
});
