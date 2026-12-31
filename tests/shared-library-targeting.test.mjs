import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const catalog = read('src/library-catalog.ts');
const library = read('src/components/Library.tsx');
const adminLibrary = read('src/components/AdminSharedLibrary.tsx');
const app = read('src/App.tsx');
const storage = read('supabase/functions/student-library-storage/index.ts');

function quotedValues(source) {
  return [...source.matchAll(/'([^']+)'/g)].map(match => match[1]);
}

function academicSubjectsFor(grade) {
  const section = catalog.match(/export const ACADEMIC_LIBRARY_SUBJECTS:[\s\S]*?= \{([\s\S]*?)\n\};/);
  assert.ok(section, 'academic grade catalog must exist');
  const gradeEntry = section[1].match(new RegExp(`'${grade}': \\[([\\s\\S]*?)\\]`));
  assert.ok(gradeEntry, `academic grade ${grade} must have a subject list`);
  return quotedValues(gradeEntry[1]);
}

test('academic library catalog covers only grades 7 through 12 with grade-specific subjects', () => {
  for (const grade of ['7', '8', '9', '10', '11', '12']) {
    assert.ok(academicSubjectsFor(grade).length >= 8, `grade ${grade} has a useful subject list`);
  }
  assert.doesNotMatch(catalog, /'1': \[/);
  assert.doesNotMatch(catalog, /'2': \[/);
  assert.doesNotMatch(catalog, /'6': \[/);
  assert.ok(academicSubjectsFor('9').includes('الفيزياء'));
  assert.ok(academicSubjectsFor('9').includes('الكيمياء'));
  assert.ok(academicSubjectsFor('10').includes('علوم الأرض والبيئة'));
  assert.ok(academicSubjectsFor('7').includes('التربية المهنية'));
  assert.ok(academicSubjectsFor('8').includes('التربية الفنية والموسيقية والمسرحية'));
  assert.ok(academicSubjectsFor('11').includes('العلوم الحياتية'));
  assert.ok(academicSubjectsFor('11').includes('تاريخ الأردن'));
  assert.equal(academicSubjectsFor('11').includes('التاريخ'), false);
  assert.ok(academicSubjectsFor('12').includes('رياضيات الأعمال'));
  assert.ok(academicSubjectsFor('12').includes('المهارات الرقمية'));
  assert.ok(academicSubjectsFor('12').includes('اللغة العربية - الأدب'));
  assert.ok(academicSubjectsFor('12').includes('اللغة العربية - النحو والصرف وموسيقا الشعر'));
  assert.equal(academicSubjectsFor('12').includes('تاريخ الأردن'), false);
});

test('BTEC library has exactly the six shared subjects and no academic science subjects', () => {
  const btec = catalog.match(/export const BTEC_LIBRARY_SUBJECTS = \[([\s\S]*?)\] as const/);
  assert.ok(btec, 'BTEC subject catalog must exist');
  assert.deepEqual(quotedValues(btec[1]), [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنجليزية',
    'اللغة الإنجليزية الوظيفية',
    'الحاسوب',
    'تاريخ الأردن',
  ]);
  assert.doesNotMatch(btec[1], /الفيزياء|الكيمياء|العلوم الحياتية|الرياضيات/);
});

test('publishing a shared book requires one exact supported grade and subject', () => {
  assert.match(adminLibrary, /SCHOOL_ACADEMIC_GRADE_OPTIONS/);
  assert.match(adminLibrary, /getLibrarySubjectNames\(draft\.educationSystem, draft\.grade\)/);
  assert.match(adminLibrary, /isLibrarySubjectAllowed\(draft\.educationSystem, draft\.grade, draft\.subject\)/);
  assert.doesNotMatch(adminLibrary, /value="جميع الصفوف"/);
  assert.match(storage, /const academicGrades = \["7", "8", "9", "10", "11", "12"\]/);
  assert.match(storage, /if \(!isLibrarySubjectAllowed\(educationSystem, normalizedGrade, subject\)\)/);
  assert.match(storage, /if \(!validGrades\.includes\(normalizedGrade\)\)/);
});

test('student library listing derives its exact grade from the authenticated Firestore profile', () => {
  const listingBlock = storage.slice(
    storage.indexOf('if (action === "student-list" || action === "admin-list")'),
    storage.indexOf('if (action === "delete-shared-book")'),
  );
  assert.match(storage, /async function getStudentLibraryTarget\(\s*user: VerifiedUser,\s*\)/);
  assert.match(storage, /Authorization: "Bearer " \+ user\.idToken/);
  assert.match(storage, /documents\/studentProfiles\//);
  assert.match(listingBlock, /const target = await getStudentLibraryTarget\(user\)/);
  assert.doesNotMatch(listingBlock, /body\.educationSystem|body\.grade/);
  assert.match(listingBlock, /const matchingGrades = \[target\.grade\]/);
  assert.doesNotMatch(listingBlock, /const matchingGrades = \[grade, "جميع الصفوف"\]/);
  assert.match(listingBlock, /\.eq\("education_system", target\.educationSystem\)\s*\.in\("grade", matchingGrades\)/);
  assert.match(listingBlock, /book\.education_system === studentEducationSystem/);
  assert.match(listingBlock, /isLibrarySubjectAllowed\(studentEducationSystem, studentGrade, book\.subject\)/);
  assert.match(storage, /STUDENT_PROFILE_INCOMPLETE/);
});

test('the client independently filters shared books and hides stale offline copies after profile changes', () => {
  assert.match(library, /book\.education_system === educationSystem/);
  assert.match(library, /book\.grade === gradeLevel/);
  assert.match(library, /isLibrarySubjectAllowed\(educationSystem, gradeLevel, book\.subject\)/);
  assert.match(library, /sharedEducationSystem: book\.education_system/);
  assert.match(library, /sharedGrade: book\.grade/);
  assert.match(library, /book\.sharedEducationSystem === educationSystem/);
  assert.match(library, /book\.sharedGrade === gradeLevel/);
});

test('the app does not assume every student is Grade 11 and search uses the correct subject catalog', () => {
  assert.match(app, /gradeLevel=\{academicProfile\?\.gradeLevel \|\| ''\}/);
  assert.match(app, /getLibrarySubjectNames\([\s\S]*?academicProfile\?\.gradeLevel \|\| ''/);
});

test('server and client academic subject catalogs stay identical for every academic grade', () => {
  const edgeCatalog = storage.match(/const ACADEMIC_LIBRARY_SUBJECTS: Record<string, readonly string\[\]> = \{([\s\S]*?)\n\};/);
  assert.ok(edgeCatalog, 'server academic catalog must exist');
  for (const grade of ['7', '8', '9', '10', '11', '12']) {
    const serverEntry = edgeCatalog[1].match(new RegExp(`"${grade}": \\[([\\s\\S]*?)\\]`));
    assert.ok(serverEntry, `server grade ${grade} catalog must exist`);
    const serverSubjects = [...serverEntry[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(serverSubjects, academicSubjectsFor(grade), `grade ${grade} server/client catalog`);
  }
});


test('shared PDF downloads are re-authorized for the exact student target', () => {
  assert.match(storage, /select\("id,title,published,storage_path,education_system,grade,subject"\)/);
  assert.match(storage, /if \(!isAdmin\(user\)\) \{\s*const target = await getStudentLibraryTarget\(user\)/);
  assert.match(storage, /book\.education_system !== target\.educationSystem/);
  assert.match(storage, /!gradeMatches/);
  assert.match(storage, /isLibrarySubjectAllowed\(target\.educationSystem, target\.grade, book\.subject\)/);
  assert.match(storage, /return respond\(404, \{ error: "BOOK_NOT_AVAILABLE" \}, origin\)/);
});

