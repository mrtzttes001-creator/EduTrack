import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory } from '../school-directory';
import './admin-teachers.css';

function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function AdminTeachers({ adminUid }: { adminUid: string }) {
  const [directory, setDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [teacherName, setTeacherName] = useState('');
  const [teacherSubject, setTeacherSubject] = useState('');
  const [subjectName, setSubjectName] = useState('');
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
    setNotice('أُضيف المعلم إلى القائمة. اضغط حفظ التغييرات لنشره للطلاب.');
  }

  function addSubject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = subjectName.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setError('أدخل اسم المادة بين حرفين و100 حرف.');
      return;
    }
    if (directory.subjects.some(subject => subject.name.trim().toLocaleLowerCase() === cleanName.toLocaleLowerCase())) {
      setError('هذه المادة موجودة بالفعل.');
      return;
    }
    const id = newId('subject');
    setDirectory(current => ({ ...current, subjects: [...current.subjects, { id, name: cleanName }] }));
    setSubjectName('');
    setError('');
    setNotice('أُضيفت المادة. يمكنك ربطها بمعلم ثم حفظ التغييرات.');
  }

  async function saveDirectory() {
    const cleanSubjects = directory.subjects.map(subject => ({ ...subject, name: subject.name.trim() }));
    const cleanTeachers = directory.teachers.map(teacher => ({ ...teacher, name: teacher.name.trim() }));
    if (cleanSubjects.some(subject => subject.name.length < 2)) {
      setError('أكمل أسماء المواد أو احذف المادة الفارغة.');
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
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await setDoc(directoryRef, {
        subjects: cleanSubjects,
        teachers: cleanTeachers,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      }, { merge: true });
      setDirectory({ subjects: cleanSubjects, teachers: cleanTeachers });
      setNotice('تم حفظ دليل المعلمين والمواد. ستظهر التغييرات تلقائياً لدى الطلاب.');
    } catch (reason) {
      console.error('EduTrack school directory save failed:', reason);
      setError('تعذّر حفظ التغييرات. تحقق من صلاحيات الإدارة ثم حاول مجدداً.');
    } finally {
      setSaving(false);
    }
  }

  function removeTeacher(id: string) {
    setDirectory(current => ({ ...current, teachers: current.teachers.filter(teacher => teacher.id !== id) }));
    setNotice('تم حذف المعلم من المسودة. احفظ التغييرات لتحديث دليل الطلاب.');
  }

  function removeSubject(id: string) {
    if (directory.teachers.some(teacher => teacher.subjectId === id)) {
      setError('لا يمكن حذف مادة مرتبطة بمعلم. غيّر مادة المعلم أولاً.');
      return;
    }
    setDirectory(current => ({ ...current, subjects: current.subjects.filter(subject => subject.id !== id) }));
    setNotice('تم حذف المادة من المسودة. احفظ التغييرات لتحديث دليل الطلاب.');
  }

  return <section className="page-content admin-content-page admin-teachers-page">
    <div className="page-intro"><span className="section-kicker">SCHOOL DIRECTORY · MANAGEMENT</span>
      <h1>إدارة المعلمين والمواد</h1>
      <p>عدّل أسماء المعلمين والمواد، وأضف سجلات جديدة. تُحدّث بيانات الطلاب تلقائياً بعد الحفظ.</p>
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
            <small>{directory.teachers.filter(teacher => teacher.subjectId === subject.id).length} معلم</small>
            <button className="delete-btn" type="button" onClick={() => removeSubject(subject.id)}>حذف</button>
          </div>)}
        </div>
        <form className="at-add-subject" onSubmit={addSubject}>
          <label>اسم المادة الجديدة<input required minLength={2} maxLength={100} value={subjectName} onChange={event => setSubjectName(event.target.value)} placeholder="اكتب اسم المادة" /></label>
          <button className="outline-btn" type="submit">＋ إضافة مادة</button>
        </form>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      <div className="at-save-bar"><span>التعديلات تبقى مسودة على هذه الصفحة حتى تضغط حفظ.</span>
        <button className="primary-btn" type="button" disabled={saving} onClick={() => void saveDirectory()}>{saving ? 'جارٍ الحفظ...' : 'حفظ ونشر التغييرات'}</button>
      </div>
    </>}
  </section>;
}
