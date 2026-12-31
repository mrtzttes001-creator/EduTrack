import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { BTEC_SPECIALIZATION_OPTIONS, normalizeBtecSpecialization } from '../academic-profile';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory, SchoolSubject } from '../school-directory';
import './admin-teachers.css';

function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function withFirestoreTimeout<T>(promise: Promise<T>, timeoutMs = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('DIRECTORY_SYNC_TIMEOUT')), timeoutMs);
    promise.then(value => { window.clearTimeout(timer); resolve(value); }, reason => { window.clearTimeout(timer); reject(reason); });
  });
}

function errorCode(reason: unknown): string {
  return reason && typeof reason === 'object' && 'code' in reason
    ? String((reason as { code?: unknown }).code || '')
    : '';
}

export default function AdminTeachers({ adminUid, emailVerified }: { adminUid: string; emailVerified: boolean }) {
  const [directory, setDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [teacherName, setTeacherName] = useState('');
  const [teacherSubject, setTeacherSubject] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [subjectSystem, setSubjectSystem] = useState<'academic' | 'vocational_technical'>('academic');
  const [subjectSpecialization, setSubjectSpecialization] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const seedStarted = useRef(false);
  const directoryRef = doc(db, 'schoolDirectory', 'main');

  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(directoryRef, snapshot => {
      if (!active) return;
      if (snapshot.exists()) {
        setDirectory(normalizeSchoolDirectory(snapshot.data()));
        setLoading(false);
        return;
      }
      if (!seedStarted.current) {
        seedStarted.current = true;
        void setDoc(directoryRef, {
          ...DEFAULT_SCHOOL_DIRECTORY,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        }).catch(reason => {
          console.error('EduTrack school directory initialization failed:', reason);
          if (active) setError('تعذّر تجهيز دليل المعلمين والمواد. تأكد من نشر قواعد Firestore المحدّثة ثم أعد المحاولة.');
        }).finally(() => { if (active) setLoading(false); });
      }
    }, reason => {
      console.error('EduTrack school directory listener failed:', reason);
      if (active) {
        setError('تعذّر تحميل دليل المعلمين والمواد. تأكد من نشر قواعد Firestore المحدّثة.');
        setLoading(false);
      }
    });
    return () => { active = false; unsubscribe(); };
  }, [adminUid]);

  function updateTeacher(id: string, patch: Partial<SchoolDirectory['teachers'][number]>) {
    setDirectory(current => ({
      ...current,
      teachers: current.teachers.map(teacher => teacher.id === id ? { ...teacher, ...patch } : teacher),
    }));
    setNotice('');
  }

  function updateSubject(id: string, name: string) {
    setDirectory(current => ({
      ...current,
      subjects: current.subjects.map(subject => subject.id === id ? { ...subject, name } : subject),
    }));
    setNotice('');
  }

  function addTeacher(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = teacherName.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setError('أدخل اسم المعلم بين حرفين و100 حرف.');
      return;
    }
    if (!teacherSubject || !directory.subjects.some(subject => subject.id === teacherSubject)) {
      setError('اختر المادة المرتبطة بالمعلم.');
      return;
    }
    setDirectory(current => ({
      ...current,
      teachers: [...current.teachers, { id: newId('teacher'), name: cleanName, subjectId: teacherSubject }],
    }));
    setTeacherName('');
    setError('');
    setNotice('أُضيف المعلم إلى القائمة. اضغط «حفظ ونشر التغييرات» لإرساله إلى Firebase.');
  }

  function updateSubjectClassification(id: string, patch: Partial<SchoolSubject>) {
    setDirectory(current => ({
      ...current,
      subjects: current.subjects.map(subject => subject.id === id ? { ...subject, ...patch } : subject),
    }));
    setNotice('');
  }

  function addSubject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = subjectName.trim();
    const cleanSpecialization = normalizeBtecSpecialization(subjectSpecialization);
    if (cleanName.length < 2 || cleanName.length > 100) {
      setError('أدخل اسم المادة بين حرفين و100 حرف.');
      return;
    }
    if (directory.subjects.some(subject => subject.name.trim().toLocaleLowerCase() === cleanName.toLocaleLowerCase())) {
      setError('هذه المادة موجودة بالفعل.');
      return;
    }
    if (subjectSystem === 'vocational_technical' && !BTEC_SPECIALIZATION_OPTIONS.includes(
      cleanSpecialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
    )) {
      setError('اختر تخصص BTEC المرتبط بالمادة.');
      return;
    }
    const id = newId('subject');
    setDirectory(current => ({
      ...current,
      subjects: [...current.subjects, {
        id,
        name: cleanName,
        educationSystem: subjectSystem,
        specialization: subjectSystem === 'vocational_technical' ? cleanSpecialization : '',
      }],
    }));
    setSubjectName('');
    setSubjectSpecialization('');
    setError('');
    setNotice('أُضيفت المادة إلى المسودة. احفظ التغييرات لنشر تصنيفها وربطها بالمعلمين.');
  }

  async function saveDirectory() {
    if (saving) return;
    const cleanSubjects = directory.subjects.map(subject => ({
      ...subject,
      name: subject.name.trim(),
      educationSystem: subject.educationSystem === 'vocational_technical' ? 'vocational_technical' as const : 'academic' as const,
      specialization: subject.educationSystem === 'vocational_technical'
        ? normalizeBtecSpecialization(subject.specialization)
        : '',
    }));
    const cleanTeachers = directory.teachers.map(teacher => ({ ...teacher, name: teacher.name.trim() }));
    if (cleanSubjects.some(subject => subject.name.length < 2)) {
      setError('أكمل أسماء المواد أو احذف المادة الفارغة.');
      return;
    }
    if (cleanSubjects.some(subject => subject.educationSystem === 'vocational_technical'
      && !BTEC_SPECIALIZATION_OPTIONS.includes(
        subject.specialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
      ))) {
      setError('توجد مادة BTEC لم يُحدد تخصصها. اختر إدارة الأعمال أو تكنولوجيا المعلومات.');
      return;
    }
    if (cleanTeachers.some(teacher => teacher.name.length < 2)) {
      setError('أكمل أسماء المعلمين أو احذف السجل الفارغ.');
      return;
    }
    const subjectIds = new Set(cleanSubjects.map(subject => subject.id));
    if (cleanTeachers.some(teacher => teacher.subjectId && !subjectIds.has(teacher.subjectId))) {
      setError('توجد مادة مرتبطة بمعلم لم تعد موجودة. اختر مادة أخرى.');
      return;
    }

    if (!emailVerified) {
      setError('جلسة المدير لا تعرض بريداً موثّقاً. افتح الإعدادات الأمنية في الحساب، ثم أعد تسجيل الدخول بعد توثيق البريد.');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('لا يوجد اتصال بالإنترنت. بقيت التعديلات في الصفحة ولم تُنشر للطلاب. اتصل بالإنترنت ثم أعد المحاولة.');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    const payload = {
      subjects: cleanSubjects,
      teachers: cleanTeachers,
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    };

    try {
      // Refresh the Firebase ID token before writing. The UI's emailVerified
      // value can be newer than the email_verified claim cached in the ID token.
      const manager = auth.currentUser;
      if (!manager || manager.uid !== adminUid) {
        throw new Error('MANAGER_SESSION_MISMATCH');
      }
      await manager.reload();
      const refreshedManager = auth.currentUser;
      if (!refreshedManager
        || refreshedManager.uid !== adminUid
        || refreshedManager.email?.trim().toLowerCase() !== 'hsamalsmwr0@gmail.com') {
        throw new Error('MANAGER_ACCOUNT_MISMATCH');
      }
      if (!refreshedManager.emailVerified) {
        throw new Error('MANAGER_EMAIL_NOT_VERIFIED');
      }
      await refreshedManager.getIdToken(true);

      // setDoc can remain pending while Firestore is offline. Bound the wait so
      // the publish control can never stay stuck in its loading state forever.
      await withFirestoreTimeout(setDoc(directoryRef, payload, { merge: true }), 15000);

      // Confirm against the server (not the local optimistic cache) before
      // telling the administrator that students can see the new directory.
      const publishedSnapshot = await withFirestoreTimeout(getDocFromServer(directoryRef), 12000);
      if (!publishedSnapshot.exists()) {
        throw new Error('DIRECTORY_SERVER_VERIFICATION_FAILED');
      }
      const published = normalizeSchoolDirectory(publishedSnapshot.data());
      const matchesTeachers = published.teachers.length === cleanTeachers.length
        && published.teachers.every((teacher, index) => {
          const expected = cleanTeachers[index];
          return teacher.id === expected.id
            && teacher.name === expected.name
            && teacher.subjectId === expected.subjectId;
        });
      const matchesSubjects = published.subjects.length === cleanSubjects.length
        && published.subjects.every((subject, index) => {
          const expected = cleanSubjects[index];
          return subject.id === expected.id
            && subject.name === expected.name
            && subject.educationSystem === expected.educationSystem
            && subject.specialization === expected.specialization;
        });
      if (!matchesTeachers || !matchesSubjects) {
        throw new Error('DIRECTORY_SERVER_VERIFICATION_FAILED');
      }

      setDirectory(current => ({ ...current, subjects: cleanSubjects, teachers: cleanTeachers }));
      setNotice('تم نشر دليل المعلمين والمواد على الخادم بنجاح. بدأت مزامنته تلقائياً لدى الطلاب.');
    } catch (reason) {
      console.error('EduTrack school directory publish failed:', reason);
      const code = errorCode(reason);
      const message = reason instanceof Error ? reason.message : '';
      if (message === 'MANAGER_SESSION_MISMATCH' || message === 'MANAGER_ACCOUNT_MISMATCH') {
        setError('حساب Firebase النشط لا يطابق حساب المدير المعتمد. سجّل الخروج ثم ادخل بحساب الإدارة الصحيح.');
      } else if (message === 'MANAGER_EMAIL_NOT_VERIFIED') {
        setError('البريد الإلكتروني لحساب المدير غير موثّق لدى Firebase. أكمل التوثيق ثم سجّل الدخول مجدداً.');
      } else if (message === 'DIRECTORY_SYNC_TIMEOUT') {
        setError('انتهت مهلة النشر دون تأكيد من Firebase. لم يتم تأكيد وصول التغييرات للطلاب؛ افحص الإنترنت ثم أعد المحاولة.');
      } else if (message === 'DIRECTORY_SERVER_VERIFICATION_FAILED') {
        setError('وصل طلب الحفظ لكن تعذّر التحقق من النسخة المنشورة على الخادم. لم نعرض العملية كنجاح.');
      } else if (code === 'permission-denied') {
        setError('Firebase رفض الكتابة حتى بعد تحديث رمز المدير. هذا يعني أن القواعد المنشورة حالياً في مشروع edutrack-13bae لا تمنح حساب hsamalsmwr0@gmail.com صلاحية الكتابة إلى schoolDirectory/main. يجب نشر ملف firestore.rules من المستودع إلى Firestore Rules ثم إعادة المحاولة.');
      } else if (['unavailable', 'deadline-exceeded', 'network-request-failed'].includes(code) || !navigator.onLine) {
        setError('تعذّر الاتصال بخادم Firebase. لم يتم تأكيد النشر؛ أعد المحاولة عند استقرار الإنترنت.');
      } else {
        setError('فشل نشر الدليل' + (code ? ' (' + code + ')' : '') + '. لم يتم تأكيد وصول التغييرات للطلاب.');
      }
    } finally {
      setSaving(false);
    }
  }

  function removeTeacher(id: string) {
    setDirectory(current => ({ ...current, teachers: current.teachers.filter(teacher => teacher.id !== id) }));
    setNotice('تم حذف المعلم من المسودة. ا«حفظ ونشر التغييرات» لتحديث دليل الطلاب.');
  }

  function removeSubject(id: string) {
    if (directory.teachers.some(teacher => teacher.subjectId === id)) {
      setError('لا يمكن حذف مادة مرتبطة بمعلم. غيّر مادة المعلم أولاً.');
      return;
    }
    setDirectory(current => ({ ...current, subjects: current.subjects.filter(subject => subject.id !== id) }));
    setNotice('تم حذف المادة من المسودة. ا«حفظ ونشر التغييرات» لتحديث دليل الطلاب.');
  }

  return <section className="page-content admin-content-page admin-teachers-page">
    <div className="page-intro"><span className="section-kicker">SCHOOL DIRECTORY · MANAGEMENT</span>
      <h1>إدارة المعلمين والمواد</h1>
      <p>نظّم دليل المعلمين والمواد وصنّف كل مادة حسب النظام الدراسي والتخصص. هذا الدليل لا ينشئ حسابات للمعلمين ولا يمنح صلاحيات إدخال العلامات.</p>
    </div>
    <div className="ac-overview ac-overview-two">
      <div><span>المعلمون</span><b>{directory.teachers.length}</b></div>
      <div><span>المواد</span><b>{directory.subjects.length}</b></div>
    </div>
    {loading ? <div className="content-card admin-empty">جارٍ تحميل دليل المعلمين والمواد...</div> : <>
      <div className="content-card at-panel">
        <div className="card-heading"><div><span className="section-kicker">TEACHER DIRECTORY</span><h3>قائمة المعلمين</h3></div></div>
        <div className="at-teacher-list">
          {directory.teachers.map((teacher, index) => <article className="at-teacher-row" key={teacher.id}>
            <span className="at-index">{String(index + 1).padStart(2, '0')}</span>
            <label>اسم المعلم<input maxLength={100} value={teacher.name} onChange={event => updateTeacher(teacher.id, { name: event.target.value })} /></label>
            <label>المادة<select value={teacher.subjectId} onChange={event => updateTeacher(teacher.id, { subjectId: event.target.value })}>
              <option value="">بدون مادة</option>
              {directory.subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </select></label>
            <button className="delete-btn" type="button" onClick={() => removeTeacher(teacher.id)}>حذف</button>
          </article>)}
          {!directory.teachers.length && <p className="admin-empty">لا يوجد معلمون. أضف أول معلم من النموذج أدناه.</p>}
        </div>
        <form className="at-add-form" onSubmit={addTeacher}>
          <h4>إضافة معلم</h4>
          <label>اسم المعلم<input required minLength={2} maxLength={100} value={teacherName} onChange={event => setTeacherName(event.target.value)} placeholder="مثال: الأستاذ أحمد" /></label>
          <label>المادة<select required value={teacherSubject} onChange={event => setTeacherSubject(event.target.value)}>
            <option value="">اختر المادة</option>
            {directory.subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
          </select></label>
          <button className="outline-btn" type="submit">＋ إضافة المعلم</button>
        </form>
      </div>
      <div className="content-card at-panel">
        <div className="card-heading"><div><span className="section-kicker">SUBJECTS</span><h3>إدارة المواد</h3></div></div>
        <div className="at-subject-list">
          {directory.subjects.map(subject => <div className="at-subject-row" key={subject.id}>
            <input aria-label="اسم المادة" maxLength={100} value={subject.name} onChange={event => updateSubject(subject.id, event.target.value)} />
            <select aria-label={`النظام الدراسي لمادة ${subject.name}`} value={subject.educationSystem || 'academic'} onChange={event => {
              const educationSystem = event.target.value as 'academic' | 'vocational_technical';
              updateSubjectClassification(subject.id, {
                educationSystem,
                specialization: educationSystem === 'vocational_technical' ? 'إدارة الأعمال' : '',
              });
            }}>
              <option value="academic">أكاديمي</option>
              <option value="vocational_technical">BTEC</option>
            </select>
            {subject.educationSystem === 'vocational_technical' && <select aria-label={`تخصص مادة ${subject.name}`} value={normalizeBtecSpecialization(subject.specialization)} onChange={event => updateSubjectClassification(subject.id, { specialization: event.target.value })}>
              <option value="">اختر التخصص</option>
              {BTEC_SPECIALIZATION_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
            </select>}
            <small>{directory.teachers.filter(teacher => teacher.subjectId === subject.id).length} معلم</small>
            <button className="delete-btn" type="button" onClick={() => removeSubject(subject.id)}>حذف</button>
          </div>)}
        </div>
        <form className="at-add-subject" onSubmit={addSubject}>
          <label>اسم المادة الجديدة<input required minLength={2} maxLength={100} value={subjectName} onChange={event => setSubjectName(event.target.value)} placeholder="اكتب اسم المادة" /></label>
          <label>النظام الدراسي<select value={subjectSystem} onChange={event => {
            const next = event.target.value as 'academic' | 'vocational_technical';
            setSubjectSystem(next);
            setSubjectSpecialization(next === 'vocational_technical' ? 'إدارة الأعمال' : '');
          }}>
            <option value="academic">المسار الأكاديمي</option>
            <option value="vocational_technical">BTEC</option>
          </select></label>
          {subjectSystem === 'vocational_technical' && <label>تخصص المادة<select required value={subjectSpecialization} onChange={event => setSubjectSpecialization(event.target.value)}>
            <option value="">اختر التخصص</option>
            {BTEC_SPECIALIZATION_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
          </select></label>}
          <button className="outline-btn" type="submit">＋ إضافة مادة</button>
        </form>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      <div className="at-save-bar"><span>التعديلات تبقى مسودة على هذه الصفحة حتى تضغط حفظ.</span>
        <button className="primary-btn" type="button" disabled={saving} onClick={() => void saveDirectory()}>{saving ? 'جارٍ النشر والتحقق من وصول البيانات...' : 'حفظ ونشر التغييرات'}</button>
      </div>
    </>}
  </section>;
}
