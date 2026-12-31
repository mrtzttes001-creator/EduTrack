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
  query,
  where,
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
      setDoc(doc(db, 'studentProfiles/legacy-student'), {
        uid: 'legacy-student',
        email: 'student.a@example.test',
        name: 'اسم غير محدد',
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

test('only the verified manager can archive an incomplete legacy duplicate profile', async () => {
  const manager = managerDb();
  const legacyProfile = doc(manager, 'studentProfiles/legacy-student');
  await assertSucceeds(setDoc(legacyProfile, {
    uid: 'legacy-student',
    email: 'student.a@example.test',
    role: 'student',
    archived: true,
    archivedAt: serverTimestamp(),
    archivedBy: 'manager-uid',
  }, { merge: true }));
});

test('manager cannot archive a complete student profile', async () => {
  const manager = managerDb();
  await assertFails(setDoc(doc(manager, 'studentProfiles/student-a'), {
    archived: true,
    archivedAt: serverTimestamp(),
    archivedBy: 'manager-uid',
  }, { merge: true }));
});

test('a student cannot archive even an incomplete legacy profile', async () => {
  const student = studentDb();
  await assertFails(setDoc(doc(student, 'studentProfiles/legacy-student'), {
    uid: 'legacy-student',
    email: 'legacy@example.test',
    role: 'student',
    name: 'اسم غير محدد',
    archived: true,
    archivedAt: serverTimestamp(),
    archivedBy: 'student-a',
  }, { merge: true }));
});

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
    phoneNumber: '+962 7X XXX XXXX',
    profileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownData, { phoneNumber: 'x'.repeat(26) }, { merge: true }));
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

test('verified students can read the school directory but only the manager can edit it', async () => {
  const student = studentDb();
  const directory = doc(student, 'schoolDirectory/main');
  await assertSucceeds(setDoc(doc(managerDb(), 'schoolDirectory/main'), {
    subjects: [{ id: 'arabic', name: 'اللغة العربية' }],
    teachers: [{ id: 'teacher-a', name: 'الأستاذ أحمد', subjectId: 'arabic' }],
  }));
  await assertSucceeds(getDoc(directory));
  await assertFails(setDoc(directory, {
    subjects: [{ id: 'arabic', name: 'مادة معدلة من طالب' }],
  }, { merge: true }));
  await assertSucceeds(setDoc(doc(managerDb(), 'schoolDirectory/main'), {
    subjects: [{ id: 'arabic', name: 'اللغة العربية المطورة' }],
    teachers: [{ id: 'teacher-a', name: 'الأستاذ أحمد', subjectId: 'arabic' }],
  }));
});

test('student profiles cannot be enumerated by student accounts', async () => {
  await assertFails(getDocs(collection(studentDb(), 'studentProfiles')));
  await assertSucceeds(getDocs(collection(managerDb(), 'studentProfiles')));
});


test('unauthenticated and unverified users cannot read protected records', async () => {
  const unauthenticated = testEnv.unauthenticatedContext().firestore();
  const unverified = testEnv.authenticatedContext('unverified-user', {
    email: 'unverified@example.test',
    email_verified: false,
  }).firestore();

  await assertFails(getDoc(doc(unauthenticated, 'studentProfiles/student-a')));
  await assertFails(getDoc(doc(unverified, 'studentProfiles/student-a')));
  await assertFails(getDoc(doc(unverified, 'studentRecords/student-a/grades/grade-a')));
  await assertFails(getDoc(doc(unverified, 'usernames/student.a')));
});

test('students cannot forge manager roles or modify protected profile identity fields', async () => {
  const student = studentDb();
  const profile = doc(student, 'studentProfiles/student-a');

  await assertFails(setDoc(profile, { role: 'admin' }, { merge: true }));
  await assertFails(setDoc(profile, { email: 'attacker@example.test' }, { merge: true }));
  await assertFails(setDoc(profile, { uid: 'manager-uid' }, { merge: true }));
  await assertFails(setDoc(profile, { publicId: 'ET-manager-uid' }, { merge: true }));
  await assertFails(setDoc(profile, { updatedBy: 'student-a', updatedAt: serverTimestamp() }, { merge: true }));
});

test('students cannot claim another user name or overwrite username ownership', async () => {
  const student = studentDb();
  await assertFails(setDoc(doc(student, 'usernames/student.b'), {
    uid: 'student-a',
    username: 'student.b',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(student, 'usernames/student.a'), {
    uid: 'student-b',
    username: 'student.a',
    createdAt: serverTimestamp(),
  }, { merge: true }));
  await assertFails(setDoc(doc(student, 'usernames/student.a'), {
    uid: 'student-a',
    username: 'student.a',
  }));
});

test('student workspace records are private to their owner and validated', async () => {
  const studentA = studentDb('student-a');
  const studentB = studentDb('student-b');
  const eventRef = doc(studentA, 'studentWorkspace/student-a/plannerEvents/event-1');
  const event = {
    title: 'مراجعة الوحدة الأولى',
    kind: 'study',
    subject: 'استكشاف الأعمال',
    date: '2026-12-15',
    time: '16:30',
    notes: 'مراجعة الملاحظات',
    completed: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await assertSucceeds(setDoc(eventRef, event));
  await assertSucceeds(getDoc(eventRef));
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/plannerEvents/event-1')));
  await assertFails(setDoc(doc(studentB, 'studentWorkspace/student-a/plannerEvents/forged'), event));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/plannerEvents/invalid'), {
    ...event,
    kind: 'admin',
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/plannerEvents/extra'), {
    ...event,
    role: 'admin',
  }));

  const assignmentRef = doc(studentA, 'studentWorkspace/student-a/assignments/assignment-1');
  await assertSucceeds(setDoc(assignmentRef, {
    title: 'تقرير تحليل بيئة الأعمال',
    subject: 'استكشاف الأعمال',
    unit: 'الوحدة الأولى',
    dueDate: '2026-12-20',
    notes: 'تقرير مدعوم بالأدلة',
    criteria: ['P1', 'P2', 'M1', 'D1'],
    completedCriteria: ['P1'],
    status: 'in-progress',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(assignmentRef));
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/assignments/assignment-1')));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/assignments/invalid'), {
    title: 'Invalid assignment',
    subject: 'Business',
    unit: '',
    dueDate: '',
    notes: '',
    criteria: [],
    completedCriteria: [],
    status: 'not-started',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('cloud library metadata is private and accepts only bounded PDF references', async () => {
  const studentA = studentDb('student-a');
  const studentB = studentDb('student-b');
  const bookRef = doc(studentA, 'studentWorkspace/student-a/libraryBooks/book-1');
  await assertSucceeds(setDoc(bookRef, {
    title: 'كتاب اللغة العربية.pdf',
    subject: 'اللغة العربية',
    savedAt: Date.now(),
    lastPage: 12,
    storagePath: 'student-a/book-1.pdf',
    storageProvider: 'supabase',
    size: 1024,
    contentType: 'application/pdf',
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(bookRef));
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/libraryBooks/book-1')));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/libraryBooks/forged'), {
    title: 'book.pdf',
    subject: 'Business',
    savedAt: Date.now(),
    lastPage: 1,
    storagePath: 'student-b/book.pdf',
    storageProvider: 'supabase',
    size: 100,
    contentType: 'application/pdf',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/libraryBooks/too-large'), {
    title: 'large.pdf',
    subject: 'Business',
    savedAt: Date.now(),
    lastPage: 1,
    storagePath: 'student-a/too-large.pdf',
    storageProvider: 'supabase',
    size: 51 * 1024 * 1024,
    contentType: 'application/pdf',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/libraryBooks/legacy-firebase'), {
    title: 'legacy.pdf',
    subject: 'Business',
    savedAt: Date.now(),
    lastPage: 1,
    storagePath: 'studentLibraries/student-a/legacy-firebase.pdf',
    storageProvider: 'firebase',
    size: 1024,
    contentType: 'application/pdf',
    updatedAt: serverTimestamp(),
  }));
});

test('alarm preferences are private to the owner and bounded', async () => {
  const studentA = studentDb('student-a');
  const studentB = studentDb('student-b');
  const alarmsRef = doc(studentA, 'studentWorkspace/student-a/settings/alarms');
  await assertSucceeds(setDoc(alarmsRef, {
    alarms: [{
      id: 12345,
      title: 'مذاكرة',
      subject: 'استكشاف الأعمال',
      time: '16:30:00',
      days: [0, 1, 2, 3, 4],
      enabled: true,
    }],
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(alarmsRef));
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/settings/alarms')));
  await assertFails(setDoc(doc(studentB, 'studentWorkspace/student-a/settings/alarms'), {
    alarms: [],
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/settings/alarms'), {
    alarms: Array.from({ length: 31 }, (_, index) => ({
      id: index + 1,
      title: 'alarm',
      subject: 'Business',
      time: '16:00:00',
      days: [0],
      enabled: true,
    })),
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/settings/private'), {
    alarms: [],
    updatedAt: serverTimestamp(),
  }));
});

test('parent access is limited to explicitly linked student data and can be revoked', async () => {
  const parentOne = testEnv.authenticatedContext('parent-one', {
    email: 'parent.one@example.test',
    email_verified: true,
  }).firestore();
  const parentLimited = testEnv.authenticatedContext('parent-limited', {
    email: 'parent.limited@example.test',
    email_verified: true,
  }).firestore();

  await testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'parentLinks/student-a_parent-one'), {
        studentUid: 'student-a',
        parentUid: 'parent-one',
        parentEmail: 'parent.one@example.test',
        status: 'active',
        scopes: ['grades', 'planner', 'assignments'],
      }),
      setDoc(doc(db, 'parentLinks/student-a_parent-limited'), {
        studentUid: 'student-a',
        parentUid: 'parent-limited',
        parentEmail: 'parent.limited@example.test',
        status: 'active',
        scopes: ['grades'],
      }),
      setDoc(doc(db, 'studentWorkspace/student-a/plannerEvents/event-1'), {
        title: 'Study session',
        kind: 'study',
        subject: 'Business',
        date: '2026-12-15',
        time: '16:00',
        notes: '',
        completed: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      setDoc(doc(db, 'studentWorkspace/student-a/assignments/assignment-1'), {
        title: 'BTEC report',
        subject: 'Business',
        unit: 'Unit 1',
        dueDate: '2026-12-20',
        notes: '',
        criteria: ['P1', 'M1'],
        completedCriteria: ['P1'],
        status: 'in-progress',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ]);
  });

  await assertSucceeds(getDoc(doc(parentOne, 'studentRecords/student-a/grades/grade-a')));
  await assertSucceeds(getDoc(doc(parentOne, 'studentWorkspace/student-a/plannerEvents/event-1')));
  await assertSucceeds(getDoc(doc(parentOne, 'studentWorkspace/student-a/assignments/assignment-1')));
  await assertSucceeds(getDoc(doc(parentOne, 'parentLinks/student-a_parent-one')));
  const parentLinks = await getDocs(query(
    collection(parentOne, 'parentLinks'),
    where('parentUid', '==', 'parent-one'),
  ));
  assert.equal(parentLinks.size, 1);
  const studentLinks = await getDocs(query(
    collection(studentDb('student-a'), 'parentLinks'),
    where('studentUid', '==', 'student-a'),
  ));
  assert.equal(studentLinks.size, 2);
  await assertFails(getDoc(doc(parentOne, 'studentRecords/student-b/grades/grade-b')));
  await assertFails(getDoc(doc(parentOne, 'users/student-a/private/studentData')));
  await assertFails(setDoc(doc(parentOne, 'studentWorkspace/student-a/plannerEvents/event-1'), {
    title: 'Parent edit',
    kind: 'study',
    subject: 'Business',
    date: '2026-12-15',
    time: '',
    notes: '',
    completed: true,
    createdAt: new Date(),
    updatedAt: serverTimestamp(),
  }));

  await assertSucceeds(getDoc(doc(parentLimited, 'studentRecords/student-a/grades/grade-a')));
  await assertFails(getDoc(doc(parentLimited, 'studentWorkspace/student-a/plannerEvents/event-1')));
  await assertFails(getDoc(doc(parentLimited, 'studentWorkspace/student-a/assignments/assignment-1')));

  await testEnv.withSecurityRulesDisabled(async context => {
    await context.firestore().doc('parentLinks/student-a_parent-one').update({ status: 'revoked' });
  });
  await assertFails(getDoc(doc(parentOne, 'studentRecords/student-a/grades/grade-a')));
  await assertFails(getDoc(doc(parentOne, 'studentWorkspace/student-a/plannerEvents/event-1')));
});

test('focus timer state and completed sessions sync only to the verified owner', async () => {
  const studentA = studentDb('student-a');
  const studentB = studentDb('student-b');
  const stateRef = doc(studentA, 'studentWorkspace/student-a/focusState/main');
  const active = {
    mode: 'focus',
    subject: 'اللغة العربية',
    durationSeconds: 1500,
    remainingSeconds: 1200,
    endAt: 1800000000000,
    startedAt: 1799998800000,
    paused: false,
  };

  await assertSucceeds(setDoc(stateRef, {
    dailyGoalMinutes: 90,
    active,
    migrationComplete: true,
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(stateRef));
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/focusState/main')));
  await assertFails(setDoc(doc(studentB, 'studentWorkspace/student-a/focusState/main'), {
    dailyGoalMinutes: 90,
    active,
    migrationComplete: true,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(stateRef, {
    dailyGoalMinutes: 900,
    active: null,
    migrationComplete: true,
    updatedAt: serverTimestamp(),
  }));

  const session = {
    id: 'focus-1799998800000',
    subject: 'اللغة العربية',
    seconds: 1500,
    completedAt: 1800000300000,
  };
  const sessionRef = doc(studentA, 'studentWorkspace/student-a/focusSessions/focus-1799998800000');
  await assertSucceeds(setDoc(sessionRef, session));
  const ownSessions = await getDocs(collection(studentA, 'studentWorkspace/student-a/focusSessions'));
  assert.equal(ownSessions.size, 1);
  await assertFails(getDoc(doc(studentB, 'studentWorkspace/student-a/focusSessions/focus-1799998800000')));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/focusSessions/forged-session'), {
    ...session,
    id: 'focus-1799998800000',
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-a/focusSessions/oversized-session'), {
    id: 'oversized-session',
    subject: 'اللغة العربية',
    seconds: 14401,
    completedAt: 1800000300000,
  }));
  await assertFails(setDoc(doc(studentA, 'studentWorkspace/student-b/focusSessions/foreign-session'), {
    id: 'foreign-session',
    subject: 'اللغة العربية',
    seconds: 25,
    completedAt: 1800000300000,
  }));
});

test('student feedback reports are readable only by the verified manager account without an extra password session', async () => {
  const student = studentDb();
  const manager = managerDb();
  const report = doc(student, 'feedbackReports/report-1');

  await assertFails(setDoc(report, {
    studentUid: 'student-a',
    studentName: 'Student A',
    category: 'bug',
    rating: 2,
    title: 'Login issue',
    details: 'The login button does not respond.',
    status: 'new',
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDocs(collection(manager, 'feedbackReports')));

  await testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'feedbackReports/report-1'), {
      studentUid: 'student-a',
      studentName: 'Student A',
      category: 'bug',
      rating: 2,
      title: 'Login issue',
      details: 'The login button does not respond.',
      status: 'new',
      createdAt: new Date(),
    });
  });

  await assertSucceeds(getDocs(collection(manager, 'feedbackReports')));
  await assertFails(getDocs(collection(student, 'feedbackReports')));
  await assertFails(getDoc(doc(manager, 'feedbackAdminSessions/manager-uid')));
  await assertSucceeds(setDoc(doc(manager, 'feedbackReports/report-1'), {
    status: 'resolved',
    updatedAt: serverTimestamp(),
  }, { merge: true }));
  await assertFails(setDoc(doc(student, 'feedbackReports/report-1'), {
    status: 'resolved',
    updatedAt: serverTimestamp(),
  }, { merge: true }));
});

test('feedback access does not depend on a manager session document', async () => {
  const manager = managerDb();
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'feedbackReports/persistent-report'), {
      studentUid: 'student-a',
      studentName: 'Student A',
      category: 'suggestion',
      rating: 5,
      title: 'More resources',
      details: 'Please add more books to the library.',
      status: 'new',
      createdAt: new Date(),
    });
  });
  await assertSucceeds(getDocs(collection(manager, 'feedbackReports')));
  await assertFails(getDocs(collection(studentDb(), 'feedbackReports')));
  await assertFails(getDocs(collection(testEnv.unauthenticatedContext().firestore(), 'feedbackReports')));
});

test('unpublished final exams and unknown collections remain private', async () => {
  const student = studentDb();
  await assertFails(getDoc(doc(student, 'finalExams/unpublished-exam')));
  await assertFails(getDoc(doc(student, 'internalSecrets/config')));
  await assertFails(setDoc(doc(student, 'internalSecrets/config'), {
    secret: 'must-never-be-writable',
  }));
});


test('students can save only their own valid academic pathway profile', async () => {
  const student = studentDb();
  const ownProfile = doc(student, 'studentProfiles/student-a');

  await assertSucceeds(setDoc(ownProfile, {
    educationSystem: 'academic',
    gradeLevel: '8',
    specialization: '',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownProfile, {
    educationSystem: 'vocational_technical',
    gradeLevel: '9',
    specialization: 'الهندسة',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownProfile, {
    educationSystem: 'vocational_technical',
    gradeLevel: '11',
    specialization: '',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownProfile, {
    educationSystem: 'academic',
    gradeLevel: '13',
    specialization: '',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(ownProfile, {
    educationSystem: 'academic',
    gradeLevel: '8',
    specialization: '',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
    academicProfileUpdatedBy: 'forged-manager',
  }, { merge: true }));

  await assertFails(setDoc(doc(student, 'studentProfiles/student-b'), {
    educationSystem: 'academic',
    gradeLevel: '8',
    specialization: '',
    section: 'أ',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));
});

test('BTEC students can select grades ten through twelve without creating sections', async () => {
  const student = studentDb();
  const profile = doc(student, 'studentProfiles/student-a');

  await assertSucceeds(setDoc(profile, {
    educationSystem: 'vocational_technical',
    gradeLevel: '11',
    specialization: 'تكنولوجيا المعلومات',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(profile, {
    section: 'ب',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(profile, {
    specialization: 'الهندسة',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));

  await assertFails(setDoc(profile, {
    gradeLevel: '9',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));
});

test('only the verified account manager can assign academic profiles to any student', async () => {
  const manager = managerDb();
  await assertSucceeds(setDoc(doc(manager, 'studentProfiles/student-b'), {
    educationSystem: 'vocational_technical',
    gradeLevel: '12',
    specialization: 'إدارة الأعمال',
    academicProfileUpdatedAt: serverTimestamp(),
    academicProfileUpdatedBy: 'manager-uid',
    updatedAt: serverTimestamp(),
    updatedBy: 'manager-uid',
  }, { merge: true }));

  await assertFails(setDoc(doc(studentDb(), 'studentProfiles/student-b'), {
    educationSystem: 'academic',
    gradeLevel: '6',
    specialization: '',
    section: 'ج',
    academicProfileUpdatedAt: serverTimestamp(),
  }, { merge: true }));
});


test('only the verified account manager can publish the shared school and academic directory', async () => {
  const manager = managerDb();
  const directory = doc(manager, 'schoolDirectory/main');

  await assertSucceeds(setDoc(directory, {
    schools: [{ id: 'school-1', name: 'مدرسة الاختبار', governorate: 'البلقاء', active: true }],
    specializations: ['الهندسة', 'تكنولوجيا المعلومات'],
    sections: ['أ', 'ب'],
    updatedBy: 'manager-uid',
    updatedAt: serverTimestamp(),
  }, { merge: true }));

  const student = studentDb();
  const studentRead = await assertSucceeds(getDoc(doc(student, 'schoolDirectory/main')));
  assert.equal(studentRead.exists(), true);

  await assertFails(setDoc(doc(student, 'schoolDirectory/main'), {
    schools: [{ id: 'school-2', name: 'مدرسة غير مصرح بها', governorate: '', active: true }],
  }, { merge: true }));

  const unverifiedManager = testEnv.authenticatedContext('unverified-manager', {
    email: 'hsamalsmwr0@gmail.com',
    email_verified: false,
  }).firestore();
  await assertFails(setDoc(doc(unverifiedManager, 'schoolDirectory/main'), {
    specializations: ['تخصص غير مصرح به'],
  }, { merge: true }));
});
