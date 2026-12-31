import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const adminGrades = read('src/components/AdminGrades.tsx');
const adminTeachers = read('src/components/AdminTeachers.tsx');
const academicProfile = read('src/academic-profile.ts');
const schoolDirectory = read('src/school-directory.ts');
const settingsCenter = read('src/components/SettingsCenter.tsx');
const app = read('src/App.tsx');
const rules = read('firestore.rules');

test('grade entry constrains the academic and BTEC grade ranges separately', () => {
  assert.match(academicProfile, /SCHOOL_ACADEMIC_GRADE_OPTIONS = ACADEMIC_GRADE_OPTIONS\.filter\([\s\S]*?'7', '8', '9', '10', '11', '12'/);
  assert.match(adminGrades, /SCHOOL_ACADEMIC_GRADE_OPTIONS/);
  assert.match(settingsCenter, /SCHOOL_ACADEMIC_GRADE_OPTIONS/);
  assert.match(adminGrades, /systemFilter === 'vocational_technical' \? BTEC_GRADE_OPTIONS/);
  assert.match(adminGrades, /systemFilter === 'academic' && student\.section !== sectionFilter/);
  assert.match(adminGrades, /normalizeBtecSpecialization\(student\.specialization\) !== specializationFilter/);
  assert.doesNotMatch(adminGrades, /schoolFilter/);
});

test('BTEC does not require or expose a section while the academic system still does', () => {
  assert.match(academicProfile, /profile\.educationSystem === 'academic'[\s\S]*?Boolean\(profile\.section\?\.trim\(\)\)/);
  assert.match(academicProfile, /profile\.educationSystem === 'vocational_technical'[\s\S]*?BTEC_SPECIALIZATION_OPTIONS\.includes/);
  assert.match(settingsCenter, /const section = educationSystemDraft === 'academic'[\s\S]*?: '';/);
  assert.match(settingsCenter, /academicStep === 3 && <div className="academic-specialization-fields">[\s\S]*?الشعبة الأكاديمية/);
  assert.match(adminGrades, /educationSystemDraft === 'academic' \? cleanSection : ''/);
  assert.match(adminGrades, /educationSystemDraft === 'academic' && <label>الشعبة الأكاديمية/);
});

test('legacy BTEC business labels normalize without replacing student records', () => {
  assert.match(academicProfile, /'الأعمال', 'إدارة الأعمال'/);
  assert.match(app, /normalizeBtecSpecialization\(profile\.specialization\)/);
  assert.match(app, /isBusinessBtecSpecialization\(academicProfile\.specialization\)/);
  assert.match(schoolDirectory, /business-exploration[\s\S]*?educationSystem: 'vocational_technical'/);
  assert.match(schoolDirectory, /business-finance[\s\S]*?educationSystem: 'vocational_technical'/);
});

test('grade subjects are read from the live school directory, not a static subject list', () => {
  assert.match(adminGrades, /schoolDirectory\.subjects\.filter\(isSharedCoreSubject\)/);
  assert.match(adminGrades, /subject: selectedSubject\.name/);
  assert.doesNotMatch(adminGrades, /const subjects = \[/);
  assert.match(adminTeachers, /educationSystem: subjectSystem/);
  assert.match(adminTeachers, /specialization: subjectSystem === 'vocational_technical'/);
});

test('grade records keep the existing per-student path and audit identity fields', () => {
  assert.match(adminGrades, /collection\(db, 'studentRecords', selectedStudent\.uid, 'grades'\)/);
  assert.match(adminGrades, /createdBy: adminUid/);
  assert.match(adminGrades, /updatedBy: adminUid/);
  assert.match(adminGrades, /subject: selectedSubject\.name/);
});

test('students cannot self-promote, and only the account manager can write grades', () => {
  assert.match(rules, /request\.resource\.data\.role == 'student'/);
  assert.match(rules, /request\.resource\.data\.role == resource\.data\.role/);
  assert.match(rules, /match \/studentRecords\/\{studentId\}\/grades\/\{gradeId\}[\s\S]*?allow create, update, delete: if isAccountManager\(\);/);
});

test('BTEC profile rules preserve an unchanged legacy section but reject new section assignments', () => {
  assert.match(rules, /data\.educationSystem == 'academic'[\s\S]*?data\.section\.size\(\) > 0/);
  assert.match(rules, /data\.educationSystem == 'vocational_technical'[\s\S]*?data\.specialization\.size\(\) > 0/);
  assert.match(rules, /request\.resource\.data\.educationSystem != 'vocational_technical'[\s\S]*?request\.resource\.data\.section == ''[\s\S]*?request\.resource\.data\.section == resource\.data\.section/);
  assert.match(rules, /request\.resource\.data\.specialization in \[[\s\S]*?'إدارة الأعمال', 'تكنولوجيا المعلومات'/);
  assert.equal((rules.match(/request\.resource\.data\.specialization in \[/g) || []).length, 2);
  assert.equal((rules.match(/request\.resource\.data\.gradeLevel in \['7', '8', '9', '10', '11', '12'\]/g) || []).length, 2);
});

test('the teacher directory remains descriptive and does not grant login or grade-writing privileges', () => {
  assert.match(adminTeachers, /لا ينشئ حسابات للمعلمين ولا يمنح صلاحيات إدخال العلامات/);
  assert.doesNotMatch(adminTeachers, /createUserWithEmailAndPassword|setCustomUserClaims|role\s*:\s*['"]teacher/);
  assert.doesNotMatch(rules, /function isTeacher|teacherAssignments/);
});


test('grade entry offers only the six shared core subjects for academic and BTEC students', () => {
  assert.match(schoolDirectory, /functional-english/);
  assert.match(schoolDirectory, /SHARED_CORE_SUBJECT_IDS/);
  assert.match(schoolDirectory, /export function isSharedCoreSubject/);
  assert.match(adminGrades, /schoolDirectory\.subjects\.filter\(isSharedCoreSubject\)/);
  assert.match(adminGrades, /if \(!isSharedCoreSubject\(selectedSubject\)\) return false/);
  assert.doesNotMatch(adminGrades, /selectedSubject\.educationSystem !== student\.educationSystem/);
  assert.doesNotMatch(adminGrades, /normalizeBtecSpecialization\(selectedSubject\.specialization\)/);
});


test('EduTrack academic structure is single-school and does not expose school creation or editing', () => {
  const structure = read('src/components/AdminAcademicStructure.tsx');
  const settings = read('src/components/SettingsCenter.tsx');
  const app = read('src/App.tsx');
  assert.doesNotMatch(structure, /function addSchool|function updateSchool|إضافة مدرسة|دليل المدارس|tab === 'schools'/);
  assert.match(structure, /إدارة الهيكل الأكاديمي/);
  assert.match(structure, /مدرسة معدي الثانوية الشاملة للبنين/);
  assert.doesNotMatch(settings, /المدرسة \(اختياري\)|schoolIdDraft|schoolDirectory\.schools/);
  assert.match(app, /title: 'الهيكل الأكاديمي'/);
});
