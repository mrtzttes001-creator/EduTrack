import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory, SchoolRecord } from '../school-directory';
import './admin-academic-structure.css';

type Tab = 'overview' | 'schools' | 'specializations' | 'sections';

function makeId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sameStrings(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function withFirestoreTimeout<T>(promise: Promise<T>, timeoutMs: number, code: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(code)), timeoutMs);
    promise.then(value => { window.clearTimeout(timer); resolve(value); }, reason => {
      window.clearTimeout(timer);
      reject(reason);
    });
  });
}

export default function AdminAcademicStructure({ adminUid, emailVerified }: { adminUid: string; emailVerified: boolean }) {
  const directoryRef = doc(db, 'schoolDirectory', 'main');
  const [directory, setDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [schoolName, setSchoolName] = useState('');
  const [governorate, setGovernorate] = useState('');
  const [specializationName, setSpecializationName] = useState('');
  const [sectionName, setSectionName] = useState('');

  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(directoryRef, snapshot => {
      if (!active) return;
      if (snapshot.exists()) setDirectory(normalizeSchoolDirectory(snapshot.data()));
      else setDirectory(DEFAULT_SCHOOL_DIRECTORY);
      setLoading(false);
      setError('');
    }, reason => {
      console.error('EduTrack academic structure listener failed:', reason);
      if (active) {
        setError('تعذّر تحميل إعدادات المدارس والمسارات. تحقق من اتصال Firebase وصلاحيات حساب الإدارة.');
        setLoading(false);
      }
    });
    return () => { active = false; unsubscribe(); };
  }, [adminUid]);

  const activeSchools = useMemo(() => directory.schools.filter(school => school.active), [directory.schools]);

  function addSchool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = schoolName.trim();
    const cleanGovernorate = governorate.trim();
    if (cleanName.length < 3 || cleanName.length > 120) {
      setError('اسم المدرسة يجب أن يكون بين 3 و120 حرفاً.');
      return;
    }
    if (directory.schools.some(school => school.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) {
      setError('هذه المدرسة مسجلة بالفعل.');
      return;
    }
    setDirectory(current => ({
      ...current,
      schools: [...current.schools, {
        id: makeId('school'), name: cleanName, governorate: cleanGovernorate, active: true,
      }],
    }));
    setSchoolName('');
    setGovernorate('');
    setError('');
    setNotice('أُضيفت المدرسة إلى المسودة. اضغط «حفظ ونشر» لإتاحتها للطلاب.');
  }

  function updateSchool(id: string, patch: Partial<SchoolRecord>) {
    setDirectory(current => ({
      ...current,
      schools: current.schools.map(school => school.id === id ? { ...school, ...patch } : school),
    }));
    setNotice('');
  }

  function addOption(kind: 'specializations' | 'sections', event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = (kind === 'specializations' ? specializationName : sectionName).trim();
    const minimum = kind === 'specializations' ? 2 : 1;
    const maximum = kind === 'specializations' ? 80 : 30;
    const current = directory[kind];
    if (value.length < minimum || value.length > maximum) {
      setError(`تحقق من طول الاسم؛ الحد المسموح من ${minimum} إلى ${maximum} حرفاً.`);
      return;
    }
    if (current.some(item => item.toLocaleLowerCase() === value.toLocaleLowerCase())) {
      setError('هذا الخيار موجود بالفعل.');
      return;
    }
    setDirectory(previous => ({ ...previous, [kind]: [...previous[kind], value] }));
    if (kind === 'specializations') setSpecializationName('');
    else setSectionName('');
    setError('');
    setNotice('أُضيف الخيار إلى المسودة. احفظ وانشر لتحديث قوائم الاختيار لدى الطلاب.');
  }

  function renameOption(kind: 'specializations' | 'sections', index: number, value: string) {
    setDirectory(current => ({
      ...current,
      [kind]: current[kind].map((item, itemIndex) => itemIndex === index ? value : item),
    }));
    setNotice('');
  }

  function removeOption(kind: 'specializations' | 'sections', value: string) {
    const label = kind === 'specializations' ? 'التخصص' : 'الشعبة';
    if (!window.confirm(`إزالة خيار «${value}» من قائمة الاختيار؟ لن تُحذف بيانات الطلاب الذين اختاروه سابقاً.`)) return;
    setDirectory(current => ({ ...current, [kind]: current[kind].filter(item => item !== value) }));
    setNotice(`أُزيل ${label} من الخيارات الجديدة. بقيت بيانات الطلاب السابقة كما هي.`);
  }

  async function publishDirectory() {
    if (saving) return;
    const cleanSchools = directory.schools.map(school => ({
      ...school,
      name: school.name.trim(),
      governorate: school.governorate.trim(),
      active: school.active !== false,
    }));
    const cleanSpecializations = [...new Set(directory.specializations.map(value => value.trim()).filter(Boolean))];
    const cleanSections = [...new Set(directory.sections.map(value => value.trim()).filter(Boolean))];

    if (cleanSchools.some(school => school.name.length < 3 || school.name.length > 120)) {
      setError('أكمل أسماء المدارس بشكل صحيح قبل النشر.');
      return;
    }
    if (new Set(cleanSchools.map(school => school.name.toLocaleLowerCase())).size !== cleanSchools.length) {
      setError('توجد أسماء مدارس مكررة. اجعل كل اسم مدرسة فريداً.');
      return;
    }
    if (cleanSpecializations.some(value => value.length > 80) || cleanSections.some(value => value.length > 30)) {
      setError('يوجد تخصص أو شعبة يتجاوز الحد المسموح لطول الاسم.');
      return;
    }
    if (new Set(cleanSpecializations.map(value => value.toLocaleLowerCase())).size !== cleanSpecializations.length
      || new Set(cleanSections.map(value => value.toLocaleLowerCase())).size !== cleanSections.length) {
      setError('توجد أسماء تخصصات أو شعب مكررة. اجعل كل خيار فريداً.');
      return;
    }
    if (cleanSchools.length > 200 || cleanSpecializations.length > 60 || cleanSections.length > 60) {
      setError('تجاوزت إحدى القوائم الحد الأعلى المسموح به.');
      return;
    }
    if (!emailVerified) {
      setError('يجب توثيق بريد حساب الإدارة ثم تسجيل الدخول مجدداً قبل النشر.');
      return;
    }
    if (!navigator.onLine) {
      setError('لا يوجد اتصال بالإنترنت. بقيت التعديلات محلياً ولم تُنشر.');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    try {
      const manager = auth.currentUser;
      if (!manager || manager.uid !== adminUid) throw new Error('MANAGER_SESSION_MISMATCH');
      await manager.reload();
      const refreshed = auth.currentUser;
      if (!refreshed || refreshed.uid !== adminUid
        || refreshed.email?.trim().toLowerCase() !== 'hsamalsmwr0@gmail.com') {
        throw new Error('MANAGER_ACCOUNT_MISMATCH');
      }
      if (!refreshed.emailVerified) throw new Error('MANAGER_EMAIL_NOT_VERIFIED');
      await refreshed.getIdToken(true);

      await withFirestoreTimeout(setDoc(directoryRef, {
        schools: cleanSchools,
        specializations: cleanSpecializations,
        sections: cleanSections,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      }, { merge: true }), 15000, 'DIRECTORY_SYNC_TIMEOUT');

      const snapshot = await withFirestoreTimeout(getDocFromServer(directoryRef), 12000, 'DIRECTORY_VERIFY_TIMEOUT');
      if (!snapshot.exists()) throw new Error('DIRECTORY_VERIFY_FAILED');
      const published = normalizeSchoolDirectory(snapshot.data());
      const schoolsMatch = JSON.stringify(published.schools) === JSON.stringify(cleanSchools);
      if (!schoolsMatch || !sameStrings(published.specializations, cleanSpecializations)
        || !sameStrings(published.sections, cleanSections)) {
        throw new Error('DIRECTORY_VERIFY_FAILED');
      }
      setDirectory({ ...published, schools: cleanSchools, specializations: cleanSpecializations, sections: cleanSections });
      setNotice('تم حفظ ونشر المدارس والتخصصات والشعب. ستتحدث قوائم الطلاب تلقائياً.');
    } catch (reason) {
      console.error('EduTrack academic structure publish failed:', reason);
      const message = reason instanceof Error ? reason.message : '';
      const code = reason && typeof reason === 'object' && 'code' in reason ? String((reason as { code?: unknown }).code) : '';
      if (message === 'MANAGER_SESSION_MISMATCH' || message === 'MANAGER_ACCOUNT_MISMATCH') {
        setError('جلسة Firebase لا تطابق حساب مدير الحسابات المعتمد. سجّل الخروج ثم ادخل بحساب الإدارة الصحيح.');
      } else if (message === 'MANAGER_EMAIL_NOT_VERIFIED') {
        setError('بريد حساب الإدارة غير موثّق. أكمل التوثيق ثم أعد تسجيل الدخول.');
      } else if (message === 'DIRECTORY_SYNC_TIMEOUT') {
        setError('انتهت مهلة الحفظ دون تأكيد من Firebase. تحقق من الاتصال ثم أعد المحاولة.');
      } else if (message === 'DIRECTORY_VERIFY_TIMEOUT' || message === 'DIRECTORY_VERIFY_FAILED') {
        setError('وصل طلب الحفظ لكن تعذّر التحقق من النسخة الموجودة على الخادم. لم يتم عرض العملية كنجاح.');
      } else if (code === 'permission-denied') {
        setError('رفضت قواعد Firestore النشر. تأكد من أن حساب الإدارة الموثّق هو المستخدم الحالي.');
      } else {
        setError('تعذّر نشر التغييرات. تحقق من الاتصال ثم أعد المحاولة.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="page-content admin-academic-structure" dir="rtl">
      <div className="page-intro">
        <span className="section-kicker">ACADEMIC DIRECTORY · EDUTRACK</span>
        <h1>إدارة المدارس والمسارات</h1>
        <p>اختر القسم الذي تريد إدارته. تظهر أدوات كل قسم في صفحة مستقلة لتبقى الإدارة واضحة ومنظمة.</p>
      </div>

      {tab === 'overview' && <div className="academic-directory-summary">
        <article><span>المدارس النشطة</span><strong>{activeSchools.length}</strong></article>
        <article><span>التخصصات</span><strong>{directory.specializations.length}</strong></article>
        <article><span>الشعب المتاحة</span><strong>{directory.sections.length}</strong></article>
      </div>}

      <div className="academic-directory-card">
        {loading ? null : tab === 'overview' ? <div className="academic-directory-hub" role="navigation" aria-label="أقسام إدارة المدارس">
          <button type="button" className="academic-directory-hub-card" onClick={() => setTab('schools')}>
            <span className="academic-directory-hub-icon">01</span>
            <span className="academic-directory-hub-copy"><b>دليل المدارس</b><small>إضافة المدارس وتعديل أسمائها ومحافظاتها وحالة نشاطها.</small></span>
            <strong>{directory.schools.length}</strong>
          </button>
          <button type="button" className="academic-directory-hub-card" onClick={() => setTab('specializations')}>
            <span className="academic-directory-hub-icon">02</span>
            <span className="academic-directory-hub-copy"><b>التخصصات المهنية والتقنية</b><small>تنظيم التخصصات التي تظهر لطلاب المسار المهني والتقني.</small></span>
            <strong>{directory.specializations.length}</strong>
          </button>
          <button type="button" className="academic-directory-hub-card" onClick={() => setTab('sections')}>
            <span className="academic-directory-hub-icon">03</span>
            <span className="academic-directory-hub-copy"><b>الشعب الدراسية</b><small>إدارة تسميات الشعب المستخدمة في تسجيل الطلاب.</small></span>
            <strong>{directory.sections.length}</strong>
          </button>
        </div> : <button type="button" className="academic-directory-back" onClick={() => setTab('overview')}>← العودة إلى أقسام الإدارة</button>}

        {loading ? <div className="academic-directory-empty">جارٍ تحميل الهيكل الأكاديمي…</div> : <>
          {tab === 'schools' && <div className="academic-directory-panel">
            <div className="academic-directory-panel-heading"><div><h2>دليل المدارس</h2><p>تعطيل المدرسة يمنع اختيارها في التسجيل الجديد دون حذف ربط الطلاب السابقين.</p></div><span>{directory.schools.length} مدرسة</span></div>
            <form className="academic-directory-add-form" onSubmit={addSchool}>
              <label>اسم المدرسة<input value={schoolName} onChange={event => setSchoolName(event.target.value)} maxLength={120} placeholder="مثال: مدرسة دير علا الثانوية" required /></label>
              <label>المحافظة<input value={governorate} onChange={event => setGovernorate(event.target.value)} maxLength={60} placeholder="المحافظة (اختياري)" /></label>
              <button className="primary-btn" type="submit">إضافة مدرسة</button>
            </form>
            <div className="academic-directory-list">
              {directory.schools.map(school => <article className="academic-directory-row" key={school.id}>
                <div className="academic-directory-row-fields">
                  <label>اسم المدرسة<input value={school.name} onChange={event => updateSchool(school.id, { name: event.target.value })} maxLength={120} /></label>
                  <label>المحافظة<input value={school.governorate} onChange={event => updateSchool(school.id, { governorate: event.target.value })} maxLength={60} /></label>
                </div>
                <button type="button" className={school.active ? 'directory-status is-active' : 'directory-status'} onClick={() => updateSchool(school.id, { active: !school.active })}>{school.active ? 'نشطة' : 'معطّلة'}</button>
              </article>)}
              {!directory.schools.length && <div className="academic-directory-empty">لم تتم إضافة مدارس بعد. يمكنك إضافة أول مدرسة من النموذج أعلاه.</div>}
            </div>
          </div>}

          {tab === 'specializations' && <div className="academic-directory-panel">
            <div className="academic-directory-panel-heading"><div><h2>التخصصات المهنية والتقنية</h2><p>هذه قائمة عامة حالياً، وتظهر لطلاب المسار المهني والتقني في جميع المدارس.</p></div><span>{directory.specializations.length} تخصص</span></div>
            <form className="academic-directory-add-form academic-directory-single-add" onSubmit={event => addOption('specializations', event)}>
              <label>اسم التخصص<input value={specializationName} onChange={event => setSpecializationName(event.target.value)} maxLength={80} placeholder="مثال: الهندسة" required /></label>
              <button className="primary-btn" type="submit">إضافة تخصص</button>
            </form>
            <div className="academic-directory-list">
              {directory.specializations.map((value, index) => <article className="academic-directory-option-row" key={value + index}>
                <label><span>التخصص {index + 1}</span><input value={value} onChange={event => renameOption('specializations', index, event.target.value)} maxLength={80} /></label>
                <button type="button" className="directory-remove" onClick={() => removeOption('specializations', value)}>إزالة</button>
              </article>)}
            </div>
          </div>}

          {tab === 'sections' && <div className="academic-directory-panel">
            <div className="academic-directory-panel-heading"><div><h2>الشعب الدراسية</h2><p>هذه قائمة عامة حالياً لكل المدارس والصفوف. يمكنك إضافة تسميات الشعب المستخدمة في مدرستك.</p></div><span>{directory.sections.length} شعبة</span></div>
            <form className="academic-directory-add-form academic-directory-single-add" onSubmit={event => addOption('sections', event)}>
              <label>اسم الشعبة<input value={sectionName} onChange={event => setSectionName(event.target.value)} maxLength={30} placeholder="مثال: أ" required /></label>
              <button className="primary-btn" type="submit">إضافة شعبة</button>
            </form>
            <div className="academic-directory-chip-list">
              {directory.sections.map((value, index) => <div className="academic-directory-chip" key={value + index}>
                <input aria-label={`اسم الشعبة ${index + 1}`} value={value} onChange={event => renameOption('sections', index, event.target.value)} maxLength={30} />
                <button type="button" className="directory-remove" onClick={() => removeOption('sections', value)}>إزالة</button>
              </div>)}
            </div>
          </div>}
        </>}
      </div>

      {error && <p className="academic-directory-message is-error" role="alert">{error}</p>}
      {notice && <p className="academic-directory-message is-notice" role="status">{notice}</p>}
      <div className="academic-directory-footer">
        <span>تُحفظ التغييرات بعد التحقق من خادم Firestore.</span>
        <button type="button" className="primary-btn" onClick={() => void publishDirectory()} disabled={loading || saving}>
          {saving ? 'جارٍ النشر والتحقق…' : 'حفظ ونشر الهيكل الأكاديمي'}
        </button>
      </div>
    </section>
  );
}
