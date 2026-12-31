import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  getDocs,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  ACADEMIC_GRADE_OPTIONS,
  BTEC_GRADE_OPTIONS,
  BTEC_SPECIALIZATION_OPTIONS,
  EDUCATION_SYSTEM_OPTIONS,
  SCHOOL_ACADEMIC_GRADE_OPTIONS,
  getEducationSystemLabel,
  getGradeLabel,
  normalizeBtecSpecialization,
} from '../academic-profile';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory } from '../school-directory';
import './admin-grades.css';

type StudentProfile = {
  uid: string;
  email: string;
  name: string;
  role: string;
  username?: string;
  publicId?: string;
  legacyUid?: string;
  archived?: boolean;
  educationSystem?: string;
  gradeLevel?: string;
  specialization?: string;
  section?: string;
  schoolId?: string;
};

type Grade = {
  id: string;
  subject: string;
  title: string;
  date: string;
  mark: number;
  total: number;
  note: string;
  type: string;
};

type GradeDraft = {
  subject: string;
  title: string;
  date: string;
  mark: string;
  total: string;
  note: string;
  type: string;
};

function isPlaceholderStudentName(value: string | undefined): boolean {
  const name = (value || '').trim();
  return !name || ['غير محدد', 'اسم غير محدد', 'اسم الطالب غير محدد'].includes(name);
}

function hasCompleteStudentIdentity(student: StudentProfile): boolean {
  return !isPlaceholderStudentName(student.name)
    && (!!student.username?.trim() || !!student.publicId?.trim());
}

function isIncompleteLegacyStudent(student: StudentProfile): boolean {
  return isPlaceholderStudentName(student.name)
    && !student.username?.trim()
    && !student.publicId?.trim()
    && !student.legacyUid;
}

function findLegacyDuplicateProfiles(rows: StudentProfile[]): StudentProfile[] {
  const completeByEmail = new Set(
    rows
      .filter(hasCompleteStudentIdentity)
      .map(student => (student.email || '').trim().toLowerCase())
      .filter(Boolean),
  );
  return rows.filter(student => {
    const email = (student.email || '').trim().toLowerCase();
    return !!email
      && isIncompleteLegacyStudent(student)
      && completeByEmail.has(email);
  });
}

function formatScore(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return String(rounded);
}

// Older versions used the UID stored inside the student profile document.
// Copy any grades written under that legacy UID into the canonical Auth UID path.
// Source records are intentionally retained; existing destination records are never overwritten.
async function restoreLegacyGrades(student: StudentProfile): Promise<number> {
  const { uid: studentUid, legacyUid, email } = student;
  if (!legacyUid || legacyUid === studentUid) return 0;

  // Never copy records from a legacy UID that belongs to a different registered email.
  const legacyProfile = await getDoc(doc(db, 'studentProfiles', legacyUid));
  if (legacyProfile.exists()) {
    const legacyEmail = typeof legacyProfile.data().email === 'string'
      ? legacyProfile.data().email.trim().toLowerCase()
      : '';
    const currentEmail = (email || '').trim().toLowerCase();
    if (!legacyEmail || !currentEmail || legacyEmail !== currentEmail) {
      throw new Error('Legacy UID is linked to a different or unverifiable student profile.');
    }
  }

  const legacyRef = collection(db, 'studentRecords', legacyUid, 'grades');
  const currentRef = collection(db, 'studentRecords', studentUid, 'grades');
  const [legacySnapshot, currentSnapshot] = await Promise.all([
    getDocs(legacyRef),
    getDocs(currentRef),
  ]);

  const currentIds = new Set(currentSnapshot.docs.map(item => item.id));
  const missingGrades = legacySnapshot.docs.filter(item => !currentIds.has(item.id));

  for (let offset = 0; offset < missingGrades.length; offset += 450) {
    const batch = writeBatch(db);
    for (const item of missingGrades.slice(offset, offset + 450)) {
      batch.set(doc(db, 'studentRecords', studentUid, 'grades', item.id), {
        ...item.data(),
        restoredFromLegacyUid: legacyUid,
        restoredAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }

  return missingGrades.length;
}

const emptyDraft: GradeDraft = {
  subject: '',
  title: '',
  date: new Date().toISOString().slice(0, 10),
  mark: '',
  total: '100',
  note: '',
  type: 'امتحان',
};

export default function AdminGrades({ adminUid }: { adminUid: string }) {
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [selectedUid, setSelectedUid] = useState('');
  const [search, setSearch] = useState('');
  const [systemFilter, setSystemFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [specializationFilter, setSpecializationFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [schoolIdDraft, setSchoolIdDraft] = useState('');
  const [schoolDirectory, setSchoolDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [educationSystemDraft, setEducationSystemDraft] = useState('');
  const [gradeLevelDraft, setGradeLevelDraft] = useState('');
  const [specializationAdminDraft, setSpecializationAdminDraft] = useState('');
  const [sectionAdminDraft, setSectionAdminDraft] = useState('');
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [studentsError, setStudentsError] = useState('');
  const [grades, setGrades] = useState<Grade[]>([]);
  const [gradesLoading, setGradesLoading] = useState(false);
  const [selectedError, setSelectedError] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [draft, setDraft] = useState<GradeDraft>(emptyDraft);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const legacyMigrationStartedRef = useRef(new Set<string>());
  const legacyArchiveStartedRef = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(collection(db, 'studentProfiles'), snapshot => {
      const rows = snapshot.docs
        .map(item => {
          const data = item.data();
          const storedUid = typeof data.uid === 'string' ? data.uid.trim() : '';
          return {
            ...data,
            uid: item.id,
            legacyUid: storedUid && storedUid !== item.id ? storedUid : undefined,
          } as StudentProfile;
        })
        .filter(student => student.role === 'student' && student.uid);
      const visibleRows = rows.filter(student => student.archived !== true);
      visibleRows.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
      setStudents(visibleRows);
      setStudentsLoading(false);
      setStudentsError('');

      // Archive only an incomplete legacy profile when a complete profile with
      // the exact same normalized email exists. The archive is reversible and
      // preserves the original Firestore document and any associated student data.
      const duplicateLegacyProfiles = findLegacyDuplicateProfiles(rows)
        .filter(student => !student.archived && !legacyArchiveStartedRef.current.has(student.uid));
      for (const student of duplicateLegacyProfiles) {
        legacyArchiveStartedRef.current.add(student.uid);
        void updateDoc(doc(db, 'studentProfiles', student.uid), {
          archived: true,
          archivedAt: serverTimestamp(),
          archivedBy: adminUid,
        }).then(() => {
          if (active) setNotice('تمت أرشفة سجل الحساب التجريبي القديم المكرر مع الاحتفاظ ببياناته.');
        }).catch(error => {
          legacyArchiveStartedRef.current.delete(student.uid);
          console.error(`EduTrack legacy duplicate profile archive failed for ${student.uid}:`, error);
          if (active) setNotice('تعذّرت أرشفة السجل التجريبي القديم. تحقق من نشر قواعد Firestore.');
        });
      }

      // Restore every affected student's old records automatically when the manager opens the roster.
      const legacyStudents = rows.filter(student => student.legacyUid && student.legacyUid !== student.uid)
        .filter(student => {
          const key = `${student.uid}:${student.legacyUid}`;
          if (legacyMigrationStartedRef.current.has(key)) return false;
          legacyMigrationStartedRef.current.add(key);
          return true;
        });

      if (legacyStudents.length) {
        void (async () => {
          let restoredTotal = 0;
          let restoredStudents = 0;
          let failedStudents = 0;

          for (const student of legacyStudents) {
            const key = `${student.uid}:${student.legacyUid}`;
            try {
              const restoredCount = await restoreLegacyGrades(student);
              if (restoredCount > 0) {
                restoredTotal += restoredCount;
                restoredStudents += 1;
              }
            } catch (error) {
              console.error(`EduTrack legacy grade restoration failed for ${student.uid}:`, error);
              failedStudents += 1;
              legacyMigrationStartedRef.current.delete(key);
            }
          }

          if (!active) return;
          const messages: string[] = [];
          if (restoredTotal > 0) {
            messages.push(`تمت استعادة ${restoredTotal} علامة قديمة إلى ${restoredStudents} حسابات طلاب`);
          }
          if (failedStudents > 0) {
            messages.push(`تعذّر التحقق من ${failedStudents} حسابات بسبب اختلاف معرّف أو صلاحيات`);
          }
          if (messages.length) setNotice(messages.join(' · ') + '.');
        })();
      }
    }, error => {
      console.error('EduTrack admin roster listener failed:', error);
      setStudentsError('تعذّر تحميل قائمة الطلاب. تحقق من نشر قواعد Firestore الجديدة.');
      setStudentsLoading(false);
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  const gradeOptions = systemFilter === 'academic'
    ? SCHOOL_ACADEMIC_GRADE_OPTIONS
    : systemFilter === 'vocational_technical' ? BTEC_GRADE_OPTIONS : [];
  const specializationOptions = BTEC_SPECIALIZATION_OPTIONS;
  const sectionOptions = useMemo(() => [...new Set([
    ...schoolDirectory.sections,
    ...students.map(student => student.section || '').filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, 'ar')), [students, schoolDirectory.sections]);

  const subjectOptions = useMemo(() => schoolDirectory.subjects.filter(subject =>
    subject.educationSystem === systemFilter
    && (systemFilter !== 'vocational_technical'
      || normalizeBtecSpecialization(subject.specialization) === specializationFilter),
  ), [schoolDirectory.subjects, systemFilter, specializationFilter]);

  const selectedSubject = useMemo(
    () => subjectOptions.find(subject => subject.name === subjectFilter) || null,
    [subjectOptions, subjectFilter],
  );

  const selectionReady = Boolean(
    systemFilter
    && gradeFilter
    && (systemFilter === 'academic' ? sectionFilter : specializationFilter)
    && selectedSubject,
  );

  const filteredStudents = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!selectionReady || !selectedSubject) return [];
    return students.filter(student => {
      if (student.educationSystem !== systemFilter || student.gradeLevel !== gradeFilter) return false;
      if (systemFilter === 'academic' && student.section !== sectionFilter) return false;
      if (systemFilter === 'vocational_technical'
        && normalizeBtecSpecialization(student.specialization) !== specializationFilter) return false;
      if (selectedSubject.educationSystem !== student.educationSystem) return false;
      if (systemFilter === 'vocational_technical'
        && normalizeBtecSpecialization(selectedSubject.specialization) !== specializationFilter) return false;
      if (!needle) return true;
      return (student.name || '').toLocaleLowerCase().includes(needle)
        || (student.email || '').toLocaleLowerCase().includes(needle)
        || (student.username || '').toLocaleLowerCase().includes(needle)
        || (student.publicId || '').toLocaleLowerCase().includes(needle);
    });
  }, [students, search, systemFilter, gradeFilter, specializationFilter, sectionFilter, selectionReady, selectedSubject]);

  const selectedStudent = useMemo(
    () => filteredStudents.find(student => student.uid === selectedUid) || null,
    [filteredStudents, selectedUid],
  );

  useEffect(() => {
    return onSnapshot(doc(db, 'schoolDirectory', 'main'), snapshot => {
      if (snapshot.exists()) setSchoolDirectory(normalizeSchoolDirectory(snapshot.data()));
      else setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
    }, error => {
      console.warn('EduTrack admin academic directory read failed:', error);
      setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
    });
  }, []);

  useEffect(() => {
    if (!selectionReady || !filteredStudents.length) {
      if (selectedUid) setSelectedUid('');
      return;
    }
    if (!filteredStudents.some(student => student.uid === selectedUid)) {
      setSelectedUid(filteredStudents[0].uid);
    }
  }, [filteredStudents, selectedUid, selectionReady]);

  useEffect(() => {
    setEditingId('');
    setDraft(emptyDraft);
  }, [subjectFilter]);

  useEffect(() => {
    if (!selectedStudent) {
      setNameDraft('');
      setGrades([]);
      setGradesLoading(false);
      setSelectedError('');
      return;
    }

    setNameDraft(selectedStudent.name || '');
    setEducationSystemDraft(selectedStudent.educationSystem || '');
    setGradeLevelDraft(selectedStudent.gradeLevel || '');
    setSpecializationAdminDraft(selectedStudent.specialization || '');
    setSectionAdminDraft(selectedStudent.section || '');
    setSchoolIdDraft(selectedStudent.schoolId || '');
    setGrades([]);
    setGradesLoading(true);
    setSelectedError('');
    setEditingId('');
    setDraft(emptyDraft);

    const gradesRef = collection(db, 'studentRecords', selectedStudent.uid, 'grades');
    const unsubscribe = onSnapshot(gradesRef, snapshot => {
      const rows = snapshot.docs.map(item => {
        const data = item.data();
        return {
          id: item.id,
          subject: typeof data.subject === 'string' ? data.subject : '',
          title: typeof data.title === 'string' ? data.title : '',
          date: typeof data.date === 'string' ? data.date : '',
          mark: Number(data.mark),
          total: Number(data.total),
          note: typeof data.note === 'string' ? data.note : '',
          type: typeof data.type === 'string' ? data.type : '',
        } as Grade;
      });
      rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      setGrades(rows);
      setGradesLoading(false);
    }, error => {
      console.error('EduTrack admin grades listener failed:', error);
      setSelectedError('تعذّر تحميل علامات هذا الطالب. تحقق من صلاحيات مدير الحسابات في Firestore.');
      setGradesLoading(false);
    });

    return () => unsubscribe();
  }, [selectedStudent?.uid, selectedStudent?.name, selectedStudent?.educationSystem, selectedStudent?.gradeLevel, selectedStudent?.specialization, selectedStudent?.section, selectedStudent?.schoolId]);

  async function saveStudentName() {
    if (!selectedStudent) return;
    const cleanName = nameDraft.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      setNotice('اسم الطالب يجب أن يكون بين حرفين و80 حرفاً.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      await updateDoc(doc(db, 'studentProfiles', selectedStudent.uid), {
        name: cleanName,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      setNotice('تم حفظ اسم الطالب وتحديثه في حسابه.');
    } catch (error) {
      console.error('EduTrack student name update failed:', error);
      setNotice('تعذّر حفظ الاسم. تأكد من تسجيل الدخول بحساب مدير الحسابات ونشر القواعد الجديدة.');
    } finally {
      setSaving(false);
    }
  }

  async function saveAcademicProfile() {
    if (!selectedStudent) return;
    const gradeOptions = educationSystemDraft === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS
      : educationSystemDraft === 'vocational_technical' ? BTEC_GRADE_OPTIONS : [];
    const cleanSpecialization = specializationAdminDraft.trim();
    const cleanSection = sectionAdminDraft.trim();

    if (!gradeOptions.some(option => option.value === gradeLevelDraft)) {
      setNotice('حدد النظام والصف الصحيحين لهذا الطالب.');
      return;
    }
    if (educationSystemDraft === 'vocational_technical' && !cleanSpecialization) {
      setNotice('أدخل تخصص الطالب في المسار المهني والتقني.');
      return;
    }
    if (educationSystemDraft === 'academic' && (!cleanSection || cleanSection.length > 30)) {
      setNotice('أدخل الشعبة الأكاديمية بشكل صحيح، وبحد أقصى 30 حرفاً.');
      return;
    }
    if (educationSystemDraft === 'vocational_technical' && !BTEC_SPECIALIZATION_OPTIONS.includes(
      normalizeBtecSpecialization(cleanSpecialization) as typeof BTEC_SPECIALIZATION_OPTIONS[number],
    )) {
      setNotice('اختر أحد تخصصي BTEC المعتمدين.');
      return;
    }

    setSaving(true);
    setNotice('');
    try {
      await updateDoc(doc(db, 'studentProfiles', selectedStudent.uid), {
        educationSystem: educationSystemDraft,
        gradeLevel: gradeLevelDraft,
        specialization: educationSystemDraft === 'vocational_technical' ? normalizeBtecSpecialization(cleanSpecialization) : '',
        section: educationSystemDraft === 'academic' ? cleanSection : '',
        schoolId: schoolIdDraft,
        academicProfileUpdatedAt: serverTimestamp(),
        academicProfileUpdatedBy: adminUid,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      setNotice(educationSystemDraft === 'academic'
        ? 'تم حفظ النظام والصف والشعبة الأكاديمية لهذا الطالب.'
        : 'تم حفظ نظام BTEC والصف والتخصص دون إنشاء شعبة.');
    } catch (error) {
      console.error('EduTrack student academic profile update failed:', error);
      setNotice('تعذّر حفظ البيانات الأكاديمية. تحقق من قواعد Firestore وصلاحية مدير الحسابات.');
    } finally {
      setSaving(false);
    }
  }

  async function saveGrade(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedStudent || !selectionReady || !selectedSubject) {
      setNotice('أكمل اختيار النظام والصف والتصنيف والمادة قبل إدخال العلامة.');
      return;
    }
    const mark = Number(draft.mark);
    const total = Number(draft.total);
    if (!subjectFilter || !draft.date
      || !['واجب', 'امتحان', 'علامات مشاركة'].includes(draft.type)
      || draft.mark.trim() === '' || !Number.isFinite(mark)
      || !Number.isFinite(total) || total <= 0 || mark < 0 || mark > total) {
      setNotice('أكمل المادة والتاريخ والعلامة والدرجة الكلية بشكل صحيح.');
      return;
    }

    const gradeData = {
      subject: selectedSubject.name,
      educationSystem: selectedStudent.educationSystem,
      gradeLevel: selectedStudent.gradeLevel,
      specialization: selectedStudent.educationSystem === 'vocational_technical'
        ? normalizeBtecSpecialization(selectedStudent.specialization)
        : '',
      section: selectedStudent.educationSystem === 'academic' ? selectedStudent.section || '' : '',
      title: draft.title.trim(),
      date: draft.date,
      mark,
      total,
      note: draft.note.trim(),
      type: draft.type,
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    };

    setSaving(true);
    setNotice('');
    try {
      const gradesRef = collection(db, 'studentRecords', selectedStudent.uid, 'grades');
      if (editingId) {
        await updateDoc(doc(db, 'studentRecords', selectedStudent.uid, 'grades', editingId), gradeData);
        setNotice('تم تحديث العلامة لهذا الطالب فقط.');
      } else {
        await addDoc(gradesRef, {
          ...gradeData,
          createdAt: serverTimestamp(),
          createdBy: adminUid,
        });
        setNotice('تمت إضافة العلامة إلى سجل هذا الطالب فقط.');
      }
      setEditingId('');
      setDraft(emptyDraft);
    } catch (error) {
      console.error('EduTrack grade save failed:', error);
      setNotice('تعذّر حفظ العلامة. تحقق من صلاحيات مدير الحسابات وقواعد Firestore.');
    } finally {
      setSaving(false);
    }
  }

  function editGrade(grade: Grade) {
    setEditingId(grade.id);
    setDraft({
      subject: grade.subject || '',
      title: grade.title || '',
      date: grade.date || '',
      mark: String(grade.mark ?? ''),
      total: String(grade.total ?? 100),
      note: grade.note || '',
      type: ['واجب', 'امتحان', 'علامات مشاركة'].includes(grade.type) ? grade.type : 'امتحان',
    });
    setNotice('أنت تعدّل علامة الطالب المحدد فقط.');
  }

  async function removeGrade(gradeId: string) {
    if (!selectedStudent) return;
    if (!window.confirm('هل تريد حذف هذه العلامة من سجل هذا الطالب؟')) return;
    setSaving(true);
    setNotice('');
    try {
      await deleteDoc(doc(db, 'studentRecords', selectedStudent.uid, 'grades', gradeId));
      if (editingId === gradeId) {
        setEditingId('');
        setDraft(emptyDraft);
      }
      setNotice('تم حذف العلامة من سجل الطالب المحدد.');
    } catch (error) {
      console.error('EduTrack grade deletion failed:', error);
      setNotice('تعذّر حذف العلامة. تحقق من صلاحيات مدير الحسابات.');
    } finally {
      setSaving(false);
    }
  }

  const visibleGrades = grades.filter(grade => grade.subject === subjectFilter);
  const gradeTotals = visibleGrades.reduce((sum, grade) => {
    const mark = Number(grade.mark);
    const total = Number(grade.total);
    if (Number.isFinite(mark) && Number.isFinite(total) && mark >= 0 && total > 0 && mark <= total) {
      sum.mark += mark;
      sum.total += total;
    }
    return sum;
  }, { mark: 0, total: 0 });

  return (
    <section className="page-content admin-grades-page">
      <div className="page-intro">
        <span className="section-kicker">ACCOUNT MANAGEMENT · EDUTRACK</span>
        <h1>إدارة الطلاب والعلامات</h1>
        <p>اختر النظام والصف والتصنيف والمادة أولاً؛ ستظهر بعدها قائمة الطلاب المطابقين فقط. تُحفظ العلامات في سجل كل طالب الحالي.</p>
      </div>

      <div className="admin-overview">
        <div><span>حسابات الطلاب المسجلة</span><strong>{students.length}</strong></div>
        <div><span>الطالب المحدد</span><strong>{selectedStudent ? (selectedStudent.name || 'اسم غير محدد') : '—'}</strong></div>
        <div><span>تقييمات المادة المحددة</span><strong>{selectedStudent ? visibleGrades.length : '—'}</strong></div>
      </div>

      <div className="admin-grades-layout">
        <aside className="content-card admin-roster">
          <div className="card-heading">
            <div><span className="section-kicker">MATCHING STUDENTS</span><h3>قائمة الطلاب المطابقين</h3></div>
            <span className="record-count">{students.length}</span>
          </div>
          <label className="admin-search-label">ابحث باسم الطالب أو البريد الإلكتروني
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="اكتب اسم الطالب..." />
          </label>
          <div className="admin-academic-filters">
            <label>النظام الدراسي
              <select value={systemFilter} onChange={event => {
                setSystemFilter(event.target.value);
                setGradeFilter('');
                setSpecializationFilter('');
                setSectionFilter('');
                setSubjectFilter('');
                setSelectedUid('');
              }}>
                <option value="">اختر النظام</option>
                {EDUCATION_SYSTEM_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            {systemFilter && <label>الصف
              <select value={gradeFilter} onChange={event => {
                setGradeFilter(event.target.value);
                setSectionFilter('');
                setSpecializationFilter('');
                setSubjectFilter('');
                setSelectedUid('');
              }}>
                <option value="">اختر الصف</option>
                {gradeOptions.map(option => <option key={option.value} value={option.value}>{getGradeLabel(option.value)}</option>)}
              </select>
            </label>}
            {systemFilter === 'academic' && gradeFilter && <label>الشعبة
              <select value={sectionFilter} onChange={event => {
                setSectionFilter(event.target.value);
                setSubjectFilter('');
                setSelectedUid('');
              }}>
                <option value="">اختر الشعبة</option>
                {sectionOptions.map(option => <option key={option} value={option}>الشعبة {option}</option>)}
              </select>
            </label>}
            {systemFilter === 'vocational_technical' && gradeFilter && <label>تخصص BTEC
              <select value={specializationFilter} onChange={event => {
                setSpecializationFilter(event.target.value);
                setSubjectFilter('');
                setSelectedUid('');
              }}>
                <option value="">اختر التخصص</option>
                {specializationOptions.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>}
            {systemFilter && gradeFilter && (systemFilter === 'academic' ? sectionFilter : specializationFilter) && <label>المادة
              <select value={subjectFilter} onChange={event => {
                setSubjectFilter(event.target.value);
                setSelectedUid('');
              }}>
                <option value="">اختر المادة</option>
                {subjectOptions.map(subject => <option key={subject.id} value={subject.name}>{subject.name}</option>)}
              </select>
            </label>}
            {(systemFilter || gradeFilter || specializationFilter || sectionFilter || subjectFilter) && <button type="button" className="admin-filter-reset" onClick={() => {
              setSystemFilter('');
              setGradeFilter('');
              setSpecializationFilter('');
              setSectionFilter('');
              setSubjectFilter('');
              setSelectedUid('');
              setSearch('');
            }}>إعادة الاختيار</button>}
          </div>
          {!selectionReady && <div className="admin-empty">ابدأ باختيار النظام الدراسي، ثم الصف والتصنيف والمادة لعرض الطلاب المطابقين.</div>}
          {studentsLoading ? <div className="admin-empty">جارٍ تحميل قائمة الطلاب...</div>
            : studentsError ? <div className="admin-error">{studentsError}</div>
            : selectionReady && filteredStudents.length === 0 ? <div className="admin-empty">{students.length ? 'لا يوجد طلاب مطابقون لهذه الاختيارات.' : 'لا توجد حسابات طلاب ظاهرة بعد. ستظهر الحسابات بعد دخول الطلاب إلى النسخة المحدّثة مرة واحدة.'}</div>
            : <div className="admin-student-list">
              {filteredStudents.map(student => (
                <button type="button" key={student.uid}
                  className={`admin-student-option ${selectedUid === student.uid ? 'is-selected' : ''}`}
                  onClick={() => { setSelectedUid(student.uid); setNotice(''); }}>
                  <span className="admin-student-avatar">{(student.name || student.email || 'ط').slice(0, 1)}</span>
                  <span className="admin-student-copy">
                    <strong>{student.name || 'اسم غير محدد'}</strong>
                    <small>{student.username ? `@${student.username}` : 'اسم مستخدم غير مضاف'} · {student.email || 'بريد غير متاح'}</small>
                    <small>{student.educationSystem === 'academic'
                      ? `أكاديمي · ${getGradeLabel(student.gradeLevel)} · شعبة ${student.section || 'غير محددة'}`
                      : `BTEC · ${getGradeLabel(student.gradeLevel)} · ${normalizeBtecSpecialization(student.specialization)}`}</small>
                  </span>
                  <span className="admin-student-chevron">‹</span>
                </button>
              ))}
            </div>}
        </aside>

        <div className="admin-student-workspace">
          {!selectedStudent ? <div className="content-card admin-empty-large"><b>لم يتم اختيار طالب</b><span>ستظهر هنا أدوات إدارة الأسماء والعلامات عندما يتوفر حساب طالب.</span></div>
            : <>
              <div className="content-card admin-student-profile">
                <div className="admin-section-heading">
                  <div className="admin-student-identity">
                    <span className="section-kicker">STUDENT PROFILE</span>
                    <h2>{selectedStudent.name || 'اسم الطالب غير محدد'}</h2>
                    <div className="admin-student-meta" aria-label="معلومات الطالب">
                      <div className="admin-student-meta-row">
                        <span>البريد الإلكتروني</span>
                        <b className="admin-student-meta-value is-ltr">{selectedStudent.email || 'غير متاح'}</b>
                      </div>
                      <div className="admin-student-meta-row">
                        <span>اسم المستخدم</span>
                        <b className="admin-student-meta-value is-ltr">@{selectedStudent.username || 'غير مضاف'}</b>
                      </div>
                      <div className="admin-student-meta-row">
                        <span>المعرّف الفريد</span>
                        <b className="admin-student-meta-value is-ltr">{selectedStudent.publicId || `ET-${selectedStudent.uid}`}</b>
                      </div>
                      <div className="admin-student-meta-row">
                        <span>النظام الدراسي</span>
                        <b className="admin-student-meta-value">{getEducationSystemLabel(selectedStudent.educationSystem)}</b>
                      </div>
                      <div className="admin-student-meta-row">
                        <span>الصف</span>
                        <b className="admin-student-meta-value">{getGradeLabel(selectedStudent.gradeLevel)}</b>
                      </div>
                      {selectedStudent.educationSystem === 'academic' && <div className="admin-student-meta-row">
                        <span>الشعبة</span>
                        <b className="admin-student-meta-value">{selectedStudent.section || 'لم تحدد'}</b>
                      </div>}
                      {selectedStudent.schoolId && <div className="admin-student-meta-row"><span>المدرسة</span><b className="admin-student-meta-value">{schoolDirectory.schools.find(school => school.id === selectedStudent.schoolId)?.name || 'مدرسة مسجلة سابقاً'}</b></div>}
                      {selectedStudent.educationSystem === 'vocational_technical' && <div className="admin-student-meta-row">
                        <span>التخصص المهني</span>
                        <b className="admin-student-meta-value">{normalizeBtecSpecialization(selectedStudent.specialization) || 'لم يحدد'}</b>
                      </div>}
                    </div>
                  </div>
                  <span className="admin-student-tag">طالب مسجل</span>
                </div>
                <div className="admin-name-editor">
                  <label>اسم الطالب الظاهر في المنصة
                    <input value={nameDraft} onChange={event => setNameDraft(event.target.value)} maxLength={80} placeholder="أدخل الاسم الكامل للطالب" />
                  </label>
                  <button type="button" className="primary-btn" onClick={saveStudentName} disabled={saving}>حفظ الاسم <span>←</span></button>
                </div>
                <div className="admin-academic-editor">
                  <div><span className="section-kicker">ACADEMIC PLACEMENT</span><h3>تعديل النظام والبيانات الأكاديمية</h3></div>
                  <div className="admin-academic-editor-grid">
                    <label>النظام الدراسي
                      <select value={educationSystemDraft} onChange={event => {
                        const next = event.target.value;
                        setEducationSystemDraft(next);
                        setGradeLevelDraft('');
                        setSpecializationAdminDraft('');
                        setSectionAdminDraft('');
                      }}>
                        <option value="">اختر النظام</option>
                        {EDUCATION_SYSTEM_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label>الصف الدراسي
                      <select value={gradeLevelDraft} onChange={event => setGradeLevelDraft(event.target.value)} disabled={!educationSystemDraft}>
                        <option value="">اختر الصف</option>
                        {(educationSystemDraft === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS : BTEC_GRADE_OPTIONS).map(option => <option key={option.value} value={option.value}>{getGradeLabel(option.value)}</option>)}
                      </select>
                    </label>
                    {educationSystemDraft === 'vocational_technical' && <label>التخصص
                      <select value={normalizeBtecSpecialization(specializationAdminDraft)} onChange={event => setSpecializationAdminDraft(event.target.value)}>
                        <option value="">اختر التخصص</option>
                        {BTEC_SPECIALIZATION_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
                      </select>
                    </label>}
                    <label>المدرسة
                      <select value={schoolIdDraft} onChange={event => setSchoolIdDraft(event.target.value)}>
                        <option value="">دون مدرسة محددة</option>
                        {schoolDirectory.schools.map(school => <option key={school.id} value={school.id}>{school.name}{!school.active ? ' · غير نشطة' : ''}</option>)}
                      </select>
                    </label>
                    {educationSystemDraft === 'academic' && <label>الشعبة الأكاديمية
                      <input value={sectionAdminDraft} maxLength={30} onChange={event => setSectionAdminDraft(event.target.value)} placeholder="مثال: أ أو ب" list="admin-academic-sections" />
                      <datalist id="admin-academic-sections">{sectionOptions.map(option => <option key={option} value={option} />)}</datalist>
                    </label>}
                  </div>
                  <button type="button" className="primary-btn admin-academic-save" onClick={() => void saveAcademicProfile()} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ البيانات الأكاديمية'}</button>
                </div>
              </div>

              <div className="content-card admin-grade-form">
                <div className="card-heading"><div><span className="section-kicker">GRADE ENTRY</span><h3>{editingId ? 'تعديل علامة' : 'إضافة علامة للطالب المحدد'}</h3></div><span className="form-plus">{editingId ? '✎' : '＋'}</span></div>
                <div className="selected-grade-subject"><span>المادة المحددة</span><strong>{subjectFilter}</strong></div>
                <form onSubmit={saveGrade}>
                  <div className="admin-form-grid">
                    <label>نوع التقييم
                      <select required value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value })}>
                        <option value="واجب">واجب</option><option value="امتحان">امتحان</option><option value="علامات مشاركة">علامات مشاركة</option>
                      </select>
                    </label>
                    <label className="admin-form-wide">اسم التقييم (اختياري)
                      <input maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="مثال: امتحان الوحدة الأولى" />
                    </label>
                    <label>تاريخ التقييم
                      <input required type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} />
                    </label>
                    <label>العلامة
                      <input required type="number" min="0" step="0.5" value={draft.mark} onChange={event => setDraft({ ...draft, mark: event.target.value })} placeholder="0" />
                    </label>
                    <label>الدرجة الكلية
                      <input required type="number" min="1" step="0.5" value={draft.total} onChange={event => setDraft({ ...draft, total: event.target.value })} />
                    </label>
                    <label className="admin-form-wide">ملاحظات
                      <input maxLength={300} value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} placeholder="ملاحظات اختيارية" />
                    </label>
                  </div>
                  <div className="admin-form-actions">
                    <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة العلامة'} <span>←</span></button>
                    {editingId && <button type="button" className="outline-btn" onClick={() => { setEditingId(''); setDraft(emptyDraft); setNotice('تم إلغاء التعديل.'); }}>إلغاء التعديل</button>}
                  </div>
                </form>
              </div>

              <div className="content-card records-card admin-records-card">
                <div className="card-heading"><div><span className="section-kicker">STUDENT GRADEBOOK</span><h3>سجل مادة {subjectFilter} للطالب {selectedStudent.name || ''}</h3></div><span className="record-count">{visibleGrades.length} سجل</span></div>
                {selectedError && <p className="admin-error">{selectedError}</p>}
                {notice && <p className="admin-notice" role="status">{notice}</p>}
                {gradesLoading ? <div className="admin-empty">جارٍ تحميل العلامات...</div>
                  : visibleGrades.length === 0 ? <div className="empty-state"><span>▤</span><b>لا توجد علامات مسجلة لهذه المادة</b><small>أدخل أول تقييم للطالب من النموذج أعلاه.</small></div>
                  : <div className="admin-grade-list">
                    {visibleGrades.map(grade => (
                      <article className="admin-grade-row" key={grade.id}>
                        <div className="admin-grade-main">
                          <strong>{grade.title}</strong>
                          <span>{grade.subject} · {grade.type} · {grade.date || 'بدون تاريخ'}</span>
                          {grade.note && <small>{grade.note}</small>}
                        </div>
                        <div className="admin-grade-score"><b>{formatScore(grade.mark)} / {formatScore(grade.total)}</b></div>
                        <div className="admin-grade-actions">
                          <button type="button" className="outline-btn" onClick={() => editGrade(grade)} disabled={saving}>تعديل</button>
                          <button type="button" className="delete-btn" onClick={() => removeGrade(grade.id)} disabled={saving}>حذف</button>
                        </div>
                      </article>
                    ))}
                  </div>}
                <div className="admin-grade-footer"><span>مجموع العلامات المحصّلة / الكلية</span><strong>{gradeTotals.total > 0 ? `${formatScore(gradeTotals.mark)} / ${formatScore(gradeTotals.total)}` : '—'}</strong></div>
              </div>
            </>}
        </div>
      </div>
    </section>
  );
}
