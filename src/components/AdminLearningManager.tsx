import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  collection, deleteDoc, doc, getDocs, onSnapshot, serverTimestamp, setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import './admin-content.css';

type Student = { uid: string; name: string; email: string; username?: string; publicId?: string };
type UnitSection = { title: string; content: string };
type BusinessUnit = {
  id: string; subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomes?: string[]; assessmentCriteria?: string[]; sections?: UnitSection[];
  published: boolean; recipientUids: string[]; updatedAt?: unknown;
};
type UnitDraft = {
  subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomesText: string; assessmentCriteriaText: string; sections: UnitSection[];
};
type FinalExam = {
  id: string; subject: string; title: string; date: string; day: string; time: string;
  duration: string; details: string; published: boolean;
};
type ExamDraft = { subject: string; title: string; date: string; day: string; time: string; duration: string; details: string };

const examDays = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function dayForDate(value: string) {
  if (!value) return '';
  const parsed = new Date(value + 'T12:00:00');
  return Number.isNaN(parsed.getTime()) ? '' : examDays[parsed.getDay()];
}
function displayExamDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  return match ? `${Number(match[2])}/${Number(match[3])}` : value || '—';
}
const initialExamSchedule = [
  { id: 'schedule-2026-12-15', date: '2026-12-15', day: 'الثلاثاء', subject: 'عربي' },
  { id: 'schedule-2026-12-16', date: '2026-12-16', day: 'الأربعاء', subject: 'عربي وظيفي (ع وظيفي)' },
  { id: 'schedule-2026-12-17', date: '2026-12-17', day: 'الخميس', subject: 'دين' },
  { id: 'schedule-2026-12-19', date: '2026-12-19', day: 'السبت', subject: 'عربي (ع)' },
  { id: 'schedule-2026-12-20', date: '2026-12-20', day: 'الأحد', subject: 'تاريخ الأردن' },
  { id: 'schedule-2026-12-21', date: '2026-12-21', day: 'الإثنين', subject: 'مهارات الرقمية' },
];

const emptyUnit: UnitDraft = {
  subject: 'استكشاف الأعمال', unitNumber: '', title: '', summary: '', content: '',
  learningOutcomesText: '', assessmentCriteriaText: '',
  sections: [{ title: 'التمارين التقييمية', content: '' }],
};
const emptyExam: ExamDraft = { subject: '', title: '', date: '', day: '', time: '', duration: '', details: '' };

function messageForError(error: unknown, action: string) {
  console.error('EduTrack ' + action + ' failed:', error);
  const code = (error as { code?: string })?.code;
  return code === 'permission-denied'
    ? 'رفضت قواعد Firestore العملية. تأكد من نشر القواعد المحدّثة على مشروع edutrack-13bae.'
    : 'تعذّر إكمال العملية. تحقق من الاتصال ثم أعد المحاولة.';
}

function RecipientPicker({
  students, selected, onChange, search, setSearch,
}: {
  students: Student[]; selected: string[]; onChange: (next: string[]) => void;
  search: string; setSearch: (value: string) => void;
}) {
  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return students;
    return students.filter(student =>
      (student.name || '').toLocaleLowerCase().includes(needle)
      || (student.email || '').toLocaleLowerCase().includes(needle)
      || (student.username || '').toLocaleLowerCase().includes(needle)
      || (student.publicId || '').toLocaleLowerCase().includes(needle));
  }, [students, search]);
  const toggle = (uid: string) => onChange(selected.includes(uid)
    ? selected.filter(item => item !== uid)
    : [...selected, uid]);
  return (
    <div className="ac-recipient-box">
      <div className="ac-recipient-heading">
        <b>تحديد الطلاب الذين سيصلهم المحتوى</b>
        <span>{selected.length} من {students.length} محدد</span>
      </div>
      <input className="ac-search" value={search} onChange={event => setSearch(event.target.value)}
        placeholder="ابحث بالاسم أو البريد أو اسم المستخدم..." />
      <div className="ac-recipient-actions">
        <button type="button" className="outline-btn" onClick={() => onChange(students.map(student => student.uid))}
          disabled={!students.length}>تحديد الكل</button>
        <button type="button" className="outline-btn" onClick={() => onChange([])} disabled={!selected.length}>إلغاء التحديد</button>
        {!!search.trim() && <button type="button" className="outline-btn"
          onClick={() => onChange([...new Set([...selected, ...filtered.map(student => student.uid)])])}
          disabled={!filtered.length}>تحديد نتائج البحث</button>}
      </div>
      {filtered.length ? <div className="ac-recipient-list">
        {filtered.map(student => (
          <label className="ac-recipient-item" key={student.uid}>
            <input type="checkbox" checked={selected.includes(student.uid)} onChange={() => toggle(student.uid)} />
            <span className="ac-recipient-copy"><b>{student.name || 'اسم غير محدد'}</b>
              <small>{student.email} · {student.username ? '@' + student.username : 'بلا اسم مستخدم'}</small></span>
          </label>
        ))}
      </div> : <p className="ac-empty">لا توجد نتائج مطابقة لبحثك.</p>}
    </div>
  );
}

export function AdminBusinessUnits({ adminUid }: { adminUid: string }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [units, setUnits] = useState<BusinessUnit[]>([]);
  const [draft, setDraft] = useState<UnitDraft>(emptyUnit);
  const [editingId, setEditingId] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const stopStudents = onSnapshot(collection(db, 'studentProfiles'), snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), uid: item.id }) as Student)
        .filter(student => !!student.uid && (itemRole(student) === 'student'));
      rows.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
      setStudents(rows);
    }, reason => setError(messageForError(reason, 'student roster')));
    const stopUnits = onSnapshot(collection(db, 'businessUnits'), snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as BusinessUnit);
      rows.sort((a, b) => (b.updatedAt as { seconds?: number } | undefined)?.seconds
        ? ((b.updatedAt as { seconds: number }).seconds - ((a.updatedAt as { seconds?: number } | undefined)?.seconds || 0))
        : (a.title || '').localeCompare(b.title || '', 'ar'));
      setUnits(rows);
      setLoading(false);
      setError('');
    }, reason => { setError(messageForError(reason, 'business units')); setLoading(false); });
    return () => { stopStudents(); stopUnits(); };
  }, []);

  function startEdit(unit: BusinessUnit) {
    setEditingId(unit.id);
    setDraft({
      subject: unit.subject || 'استكشاف الأعمال', unitNumber: unit.unitNumber || '',
      title: unit.title || '', summary: unit.summary || '', content: unit.content || '',
      learningOutcomesText: (unit.learningOutcomes || []).join('\\n'),
      assessmentCriteriaText: (unit.assessmentCriteria || []).join('\\n'),
      sections: Array.isArray(unit.sections) && unit.sections.length
        ? unit.sections.map(section => ({ title: section.title || '', content: section.content || '' }))
        : [{ title: 'التمارين التقييمية', content: '' }],
    });
    setSelectedUids(Array.isArray(unit.recipientUids) ? unit.recipientUids : []);
    setNotice('تم تحميل الوحدة للتعديل. احفظها كمسودة أو أعد نشرها لتحديث الطلاب المحددين.');
    setError('');
  }
  function resetForm() {
    setEditingId(''); setDraft(emptyUnit); setSelectedUids([]); setStudentSearch(''); setNotice(''); setError('');
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.title.trim() || (!draft.content.trim() && !draft.sections.some(section => section.title.trim() || section.content.trim()))) {
      setError('أدخل عنوان الوحدة ومحتواها أو أضف قسماً دراسياً واحداً على الأقل.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      const unitId = editingId || doc(collection(db, 'businessUnits')).id;
      const previous = units.find(unit => unit.id === unitId)?.recipientUids || [];
      await Promise.all(previous.map(uid => deleteDoc(doc(db, 'studentUnits', uid, 'items', unitId))));
      const existingUnit = units.find(unit => unit.id === unitId);
      await setDoc(doc(db, 'businessUnits', unitId), {
        subject: draft.subject, unitNumber: draft.unitNumber.trim(), title: draft.title.trim(),
        summary: draft.summary.trim(), content: draft.content.trim(),
        learningOutcomes: draft.learningOutcomesText.split('\\n').map(item => item.trim()).filter(Boolean),
        assessmentCriteria: draft.assessmentCriteriaText.split('\\n').map(item => item.trim()).filter(Boolean),
        sections: draft.sections.filter(section => section.title.trim() || section.content.trim())
          .map(section => ({ title: section.title.trim(), content: section.content.trim() })),
        published: false,
        recipientUids: [], updatedAt: serverTimestamp(), updatedBy: adminUid,
        ...(!existingUnit ? { createdAt: serverTimestamp(), createdBy: adminUid } : {}),
      }, { merge: true });
      setNotice('تم حفظ الوحدة كمسودة، وأُلغي نشر النسخة السابقة للطلاب.');
      setEditingId(''); setDraft(emptyUnit); setSelectedUids([]);
    } catch (reason) { setError(messageForError(reason, 'unit draft save')); }
    finally { setSaving(false); }
  }

  async function publishUnit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.title.trim() || (!draft.content.trim() && !draft.sections.some(section => section.title.trim() || section.content.trim()))) {
      setError('أدخل عنوان الوحدة ومحتواها أو أضف قسماً دراسياً واحداً على الأقل.'); return;
    }
    if (!selectedUids.length) { setError('حدد طالباً واحداً على الأقل، أو استخدم زر تحديد الكل.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const unitId = editingId || doc(collection(db, 'businessUnits')).id;
      const previous = units.find(unit => unit.id === unitId)?.recipientUids || [];
      const shared = {
        unitId, subject: draft.subject, unitNumber: draft.unitNumber.trim(), title: draft.title.trim(),
        summary: draft.summary.trim(), content: draft.content.trim(),
        learningOutcomes: draft.learningOutcomesText.split('\\n').map(item => item.trim()).filter(Boolean),
        assessmentCriteria: draft.assessmentCriteriaText.split('\\n').map(item => item.trim()).filter(Boolean),
        sections: draft.sections.filter(section => section.title.trim() || section.content.trim())
          .map(section => ({ title: section.title.trim(), content: section.content.trim() })),
        published: true,
        publishedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: adminUid,
      };
      await Promise.all(selectedUids.map(uid => setDoc(doc(db, 'studentUnits', uid, 'items', unitId), {
        ...shared, recipientUid: uid,
      })));
      await Promise.all(previous.filter(uid => !selectedUids.includes(uid))
        .map(uid => deleteDoc(doc(db, 'studentUnits', uid, 'items', unitId))));
      const existingUnit = units.find(unit => unit.id === unitId);
      await setDoc(doc(db, 'businessUnits', unitId), {
        ...shared, recipientUids: selectedUids,
        ...(!existingUnit ? { createdAt: serverTimestamp(), createdBy: adminUid } : {}),
      }, { merge: true });
      setNotice('تم نشر الوحدة بنجاح إلى ' + selectedUids.length + ' حساب طالب.');
      setEditingId(''); setDraft(emptyUnit); setSelectedUids([]); setStudentSearch('');
    } catch (reason) { setError(messageForError(reason, 'unit publish')); }
    finally { setSaving(false); }
  }

  async function removeUnit(unit: BusinessUnit) {
    if (!window.confirm('هل تريد حذف هذه الوحدة وإزالتها من حسابات الطلاب الذين استلموها؟')) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await Promise.all((unit.recipientUids || []).map(uid => deleteDoc(doc(db, 'studentUnits', uid, 'items', unit.id))));
      await deleteDoc(doc(db, 'businessUnits', unit.id));
      if (editingId === unit.id) resetForm();
      setNotice('تم حذف الوحدة من لوحة الإدارة وحسابات الطلاب المستلمين.');
    } catch (reason) { setError(messageForError(reason, 'unit delete')); }
    finally { setSaving(false); }
  }

  return (
    <section className="page-content admin-content-page">
      <div className="page-intro"><span className="section-kicker">BUSINESS CURRICULUM · PUBLISHING</span>
        <h1>إدارة وحدات الأعمال</h1>
        <p>أنشئ محتوى وحدات استكشاف الأعمال وتمويل الأعمال، حرّره، ثم انشره للطلاب الذين تختارهم أو لجميع الحسابات.</p></div>
      <div className="ac-overview"><div><span>الوحدات المحفوظة</span><b>{units.length}</b></div>
        <div><span>الوحدات المنشورة</span><b>{units.filter(unit => unit.published).length}</b></div>
        <div><span>حسابات الطلاب</span><b>{students.length}</b></div></div>
      <div className="content-card ac-editor">
        <div className="card-heading"><div><span className="section-kicker">UNIT EDITOR</span><h3>{editingId ? 'تعديل وحدة دراسية' : 'إنشاء وحدة دراسية'}</h3></div>
          {editingId && <button type="button" className="outline-btn" onClick={resetForm}>إلغاء التعديل</button>}</div>
        <form onSubmit={saveDraft}>
          <div className="ac-form-grid">
            <label>المادة<select value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value })}>
              <option>استكشاف الأعمال</option><option>تمويل الأعمال</option></select></label>
            <label>رقم الوحدة أو رمزها<input value={draft.unitNumber} onChange={e => setDraft({ ...draft, unitNumber: e.target.value })} maxLength={40} placeholder="مثال: الوحدة الأولى" /></label>
            <label className="ac-wide">عنوان الوحدة<input required maxLength={140} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="عنوان الدرس أو الوحدة" /></label>
            <label className="ac-wide">ملخص مختصر<input maxLength={300} value={draft.summary} onChange={e => setDraft({ ...draft, summary: e.target.value })} placeholder="ملخص يظهر قبل فتح المحتوى (اختياري)" /></label>
            <label className="ac-wide">المقدمة والمحتوى الأساسي<textarea rows={7} value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} placeholder="اكتب مقدمة الوحدة والشرح العام..." /></label>
            <label className="ac-wide">نتائج التعلّم <small>اكتب كل نتيجة في سطر مستقل، ويمكنك إضافة أو حذف النتائج بحرية.</small><textarea rows={5} value={draft.learningOutcomesText} onChange={e => setDraft({ ...draft, learningOutcomesText: e.target.value })} placeholder="أن يفهم الطالب...&#10;أن يميّز الطالب..." /></label>
            <label className="ac-wide">معايير التقييم <small>اكتب كل معيار في سطر مستقل، مثل P1 أو M1 أو D1 مع وصفه.</small><textarea rows={5} value={draft.assessmentCriteriaText} onChange={e => setDraft({ ...draft, assessmentCriteriaText: e.target.value })} placeholder="P1 - ...&#10;M1 - ...&#10;D1 - ..." /></label>
          </div>
          <div className="ac-sections-editor">
            <div className="ac-sections-heading"><div><b>الأقسام الرئيسية للوحدة</b><small>أضف أقساماً مثل الشرح، الأنشطة، التمارين التقييمية أو أي عنوان آخر.</small></div>
              <button type="button" className="outline-btn" onClick={() => setDraft(current => ({ ...current, sections: [...current.sections, { title: '', content: '' }] }))}>＋ إضافة قسم</button></div>
            {draft.sections.map((section, index) => <div className="ac-section-edit" key={index}>
              <div className="ac-section-edit-head"><b>القسم {index + 1}</b>
                <button type="button" className="delete-btn" disabled={draft.sections.length <= 1} onClick={() => setDraft(current => ({ ...current, sections: current.sections.filter((_, i) => i !== index) }))}>حذف القسم</button></div>
              <label>عنوان القسم<input value={section.title} maxLength={140} onChange={e => setDraft(current => ({ ...current, sections: current.sections.map((item, i) => i === index ? { ...item, title: e.target.value } : item) }))} placeholder="مثال: التمارين التقييمية" /></label>
              <label>محتوى القسم<textarea rows={5} value={section.content} onChange={e => setDraft(current => ({ ...current, sections: current.sections.map((item, i) => i === index ? { ...item, content: e.target.value } : item) }))} placeholder="اكتب محتوى هذا القسم..." /></label>
            </div>)}
          </div>
          <RecipientPicker students={students} selected={selectedUids} onChange={setSelectedUids}
            search={studentSearch} setSearch={setStudentSearch} />
          {error && <p className="admin-error" role="alert">{error}</p>}
          {notice && <p className="admin-notice" role="status">{notice}</p>}
          <div className="ac-form-actions">
            <button type="submit" className="outline-btn" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ كمسودة'}</button>
            <button type="button" className="primary-btn" disabled={saving} onClick={() => {
              const form = document.getElementById('ac-unit-publish-form');
              if (form instanceof HTMLFormElement) form.requestSubmit();
            }}>نشر الوحدة المحددة</button>
          </div>
        </form>
        <form id="ac-unit-publish-form" className="ac-hidden-submit" onSubmit={publishUnit}><button type="submit" disabled={saving}>publish</button></form>
      </div>

      <div className="content-card ac-list-card">
        <div className="card-heading"><div><span className="section-kicker">SAVED CONTENT</span><h3>الوحدات المحفوظة</h3></div><span className="record-count">{units.length}</span></div>
        {loading ? <div className="admin-empty">جارٍ تحميل الوحدات...</div>
          : !units.length ? <div className="admin-empty">لا توجد وحدات حتى الآن. أنشئ أول وحدة من النموذج أعلاه.</div>
          : <div className="ac-saved-list">{units.map(unit => <article className="ac-saved-item" key={unit.id}>
            <div className="ac-saved-copy"><span>{unit.subject} · {unit.unitNumber || 'بدون رقم'}</span><b>{unit.title}</b>
              {unit.summary && <small>{unit.summary}</small>}<small>{unit.published ? 'منشورة إلى ' + (unit.recipientUids?.length || 0) + ' طالب' : 'مسودة غير منشورة'}</small></div>
            <div className="ac-row-actions"><button type="button" className="outline-btn" onClick={() => startEdit(unit)}>تعديل</button>
              <button type="button" className="delete-btn" disabled={saving} onClick={() => removeUnit(unit)}>حذف</button></div>
          </article>)}</div>}
      </div>
    </section>
  );
}

function itemRole(student: Student & { role?: string }) { return student.role; }

export function AdminFinalExams({ adminUid }: { adminUid: string }) {
  const [exams, setExams] = useState<FinalExam[]>([]);
  const [draft, setDraft] = useState<ExamDraft>(emptyExam);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Remove only the obsolete default record that was mistakenly shown instead of the requested first exam.
    // Then create any missing entries from the exact timetable supplied by the user.
    void (async () => {
      const current = await getDocs(collection(db, 'finalExams'));
      const obsolete = current.docs.filter(item => {
        const data = item.data();
        return data.date === '2026-12-15'
          && (data.subject === 'استكشاف الأعمال' || data.title === 'استكشاف الأعمال');
      });
      await Promise.all(obsolete.map(item => deleteDoc(item.ref)));
      const existingIds = new Set(current.docs
        .filter(item => !obsolete.some(old => old.id === item.id))
        .map(item => item.id));
      await Promise.all(initialExamSchedule.filter(item => !existingIds.has(item.id)).map(item =>
        setDoc(doc(db, 'finalExams', item.id), {
          ...item, title: item.subject, time: '', duration: '', details: '',
          published: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          createdBy: adminUid, updatedBy: adminUid,
        })
      ));
    })().catch(reason => setError(messageForError(reason, 'initial exam schedule')));
    const unsubscribe = onSnapshot(collection(db, 'finalExams'), snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as FinalExam);
      rows.sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')));
      setExams(rows); setLoading(false);
    }, reason => { setError(messageForError(reason, 'final exams')); setLoading(false); });
    return () => unsubscribe();
  }, [adminUid]);

  function edit(exam: FinalExam) {
    setEditingId(exam.id);
    setDraft({ subject: exam.subject || '', title: exam.title || '', date: exam.date || '',
      day: exam.day || dayForDate(exam.date || ''), time: exam.time || '', duration: exam.duration || '', details: exam.details || '' });
    setNotice('تم تحميل الامتحان للتعديل. أعد نشره لحفظ التغييرات للطلاب.');
    setError('');
  }
  function reset() { setEditingId(''); setDraft(emptyExam); setNotice(''); setError(''); }

  async function save(event: FormEvent<HTMLFormElement>, publish: boolean) {
    event.preventDefault();
    if (!draft.subject.trim() || !draft.date || !draft.day) {
      setError('أدخل المادة والتاريخ واليوم.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      const examId = editingId || doc(collection(db, 'finalExams')).id;
      await setDoc(doc(db, 'finalExams', examId), {
        subject: draft.subject.trim(), title: draft.title.trim() || draft.subject.trim(), date: draft.date,
        day: draft.day, time: draft.time, duration: draft.duration.trim(), details: draft.details.trim(), published: publish,
        publishedAt: publish ? serverTimestamp() : null,
        updatedAt: serverTimestamp(), updatedBy: adminUid,
        ...(!exams.some(exam => exam.id === examId) ? { createdAt: serverTimestamp(), createdBy: adminUid } : {}),
      }, { merge: true });
      setNotice(publish ? 'تم نشر موعد الامتحان على جميع حسابات الطلاب.' : 'تم حفظ الامتحان كمسودة ولم يظهر للطلاب.');
      setEditingId(''); setDraft(emptyExam);
    } catch (reason) { setError(messageForError(reason, 'final exam save')); }
    finally { setSaving(false); }
  }

  async function remove(exam: FinalExam) {
    if (!window.confirm('هل تريد حذف هذا الامتحان من جدول جميع الطلاب؟')) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await deleteDoc(doc(db, 'finalExams', exam.id));
      if (editingId === exam.id) reset();
      setNotice('تم حذف الامتحان من جدول الطلاب.');
    } catch (reason) { setError(messageForError(reason, 'final exam delete')); }
    finally { setSaving(false); }
  }

  return (
    <section className="page-content admin-content-page">
      <div className="page-intro"><span className="section-kicker">FINAL EXAMINATION · SCHEDULE</span>
        <h1>إدارة الامتحانات النهائية</h1><p>أدخل المادة واسم الامتحان وتاريخه ووقته، واحفظه كمسودة أو انشره فوراً على جميع حسابات الطلاب.</p></div>
      <div className="ac-overview ac-overview-two"><div><span>كل الامتحانات</span><b>{exams.length}</b></div>
        <div><span>الامتحانات المنشورة</span><b>{exams.filter(exam => exam.published).length}</b></div></div>
      <div className="content-card ac-editor">
        <div className="card-heading"><div><span className="section-kicker">EXAM EDITOR</span><h3>{editingId ? 'تعديل امتحان' : 'إضافة امتحان نهائي'}</h3></div>
          {editingId && <button type="button" className="outline-btn" onClick={reset}>إلغاء التعديل</button>}</div>
        <form onSubmit={event => save(event, false)}>
          <div className="ac-form-grid">
            <label>المادة<input required maxLength={100} value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value })} placeholder="اكتب اسم المادة" /></label>
            <label>تاريخ الامتحان<input required type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value, day: dayForDate(e.target.value) })} /></label>
            <label>اليوم<select required value={draft.day} onChange={e => setDraft({ ...draft, day: e.target.value })}><option value="">اختر اليوم</option>{examDays.map(day => <option key={day}>{day}</option>)}</select></label>
            <label>وقت الامتحان (اختياري)<input type="time" value={draft.time} onChange={e => setDraft({ ...draft, time: e.target.value })} /></label>
            <label>المدة (اختياري)<input value={draft.duration} onChange={e => setDraft({ ...draft, duration: e.target.value })} maxLength={40} placeholder="مثال: ساعتان" /></label>
            <label className="ac-wide">تعليمات أو ملاحظات<textarea rows={4} value={draft.details} onChange={e => setDraft({ ...draft, details: e.target.value })} maxLength={3000} placeholder="تعليمات الامتحان، القاعة أو ملاحظات للطلاب..." /></label>
          </div>
          {error && <p className="admin-error" role="alert">{error}</p>}
          {notice && <p className="admin-notice" role="status">{notice}</p>}
          <div className="ac-form-actions">
            <button type="submit" className="outline-btn" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ كمسودة'}</button>
            <button type="button" className="primary-btn" disabled={saving} onClick={() => {
              const form = document.getElementById('ac-exam-publish-form');
              if (form instanceof HTMLFormElement) form.requestSubmit();
            }}>نشر على جميع الحسابات</button>
          </div>
        </form>
        <form id="ac-exam-publish-form" className="ac-hidden-submit" onSubmit={event => save(event, true)}><button type="submit" disabled={saving}>publish</button></form>
      </div>
      <div className="content-card ac-list-card"><div className="card-heading"><div><span className="section-kicker">EXAM CALENDAR</span><h3>جدول الامتحانات</h3></div><span className="record-count">{exams.length}</span></div>
        {loading ? <div className="admin-empty">جارٍ تحميل الامتحانات...</div>
          : !exams.length ? <div className="admin-empty">لا توجد امتحانات مسجلة.</div>
          : <div className="ac-saved-list">{exams.map(exam => <article className="ac-saved-item" key={exam.id}>
            <div className="ac-saved-copy"><span>{exam.day || dayForDate(exam.date)} · {displayExamDate(exam.date)} {exam.time ? '· ' + exam.time : ''}</span><b>{exam.subject || exam.title}</b>
              {exam.duration && <small>المدة: {exam.duration}</small>}{exam.details && <small>{exam.details}</small>}
              <small>{exam.published ? 'منشور لجميع الطلاب' : 'مسودة غير منشورة'}</small></div>
            <div className="ac-row-actions"><button type="button" className="outline-btn" onClick={() => edit(exam)}>تعديل</button>
              <button type="button" className="delete-btn" disabled={saving} onClick={() => remove(exam)}>حذف</button></div>
          </article>)}</div>}
      </div>
    </section>
  );
}
