import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  collection, deleteDoc, doc, getDocs, onSnapshot, serverTimestamp, setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import './admin-content.css';

type Student = { uid: string; name: string; email: string; username?: string; publicId?: string };
type UnitSection = { title: string; content: string };
type LearningOutcome = { id: string; title: string };
type AssessmentCriterion = {
  id: string; level: 'P' | 'M' | 'D' | 'OTHER'; number: string;
  customCode: string; description: string; learningOutcomeId: string;
};
type BusinessUnit = {
  id: string; subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomes?: unknown[]; assessmentCriteria?: unknown[]; sections?: UnitSection[];
  published: boolean; recipientUids: string[]; updatedAt?: unknown;
};
type UnitDraft = {
  subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomes: LearningOutcome[]; assessmentCriteria: AssessmentCriterion[]; sections: UnitSection[];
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
  learningOutcomes: [], assessmentCriteria: [],
  sections: [],
};

function createEntryId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readLearningOutcomes(value: unknown): LearningOutcome[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    if (typeof item === 'string') return { id: `learning-${index + 1}`, title: item };
    const row = item as { id?: unknown; title?: unknown; text?: unknown };
    return {
      id: typeof row.id === 'string' && row.id ? row.id : `learning-${index + 1}`,
      title: typeof row.title === 'string' ? row.title : typeof row.text === 'string' ? row.text : '',
    };
  }).filter(item => item.title.trim());
}

function readAssessmentCriteria(value: unknown, defaultOutcomeId = ''): AssessmentCriterion[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const row = (typeof item === 'string' ? { description: item } : item) as {
      id?: unknown; level?: unknown; number?: unknown; code?: unknown;
      customCode?: unknown; description?: unknown; learningOutcomeId?: unknown;
    };
    const rawDescription = typeof row.description === 'string' ? row.description.trim() : '';
    const rawCode = typeof row.code === 'string' ? row.code.trim() : '';
    const parsed = /^(P|M|D)\s*(\d+)\s*(?:[-–:：.)]\s*)?(.*)$/i.exec(rawCode || rawDescription);
    const level: AssessmentCriterion['level'] = row.level === 'P' || row.level === 'M' || row.level === 'D' || row.level === 'OTHER'
      ? row.level : parsed ? parsed[1].toUpperCase() as 'P' | 'M' | 'D' : 'OTHER';
    const number = typeof row.number === 'string' || typeof row.number === 'number'
      ? String(row.number) : parsed?.[2] || '';
    const description = parsed && !rawCode ? parsed[3] : rawDescription;
    const customCode = typeof row.customCode === 'string' ? row.customCode : (level === 'OTHER' && rawCode ? rawCode : '');
    return {
      id: typeof row.id === 'string' && row.id ? row.id : `criterion-${index + 1}`,
      level, number, customCode, description,
      learningOutcomeId: typeof row.learningOutcomeId === 'string' ? row.learningOutcomeId : defaultOutcomeId,
    };
  }).filter(item => item.description.trim() || item.number.trim() || item.customCode.trim());
}

function criterionCode(item: AssessmentCriterion) {
  return item.level === 'OTHER' ? item.customCode.trim() : `${item.level}${item.number.trim()}`;
}

function hasValidCriterionCode(item: AssessmentCriterion) {
  return item.level === 'OTHER' ? !!item.customCode.trim() : /^[1-9]\d*$/.test(item.number.trim());
}

function nextCriterionNumber(criteria: AssessmentCriterion[], level: 'P' | 'M' | 'D') {
  const used = new Set(criteria.filter(item => item.level === level)
    .map(item => Number(item.number)).filter(value => Number.isInteger(value) && value > 0));
  let next = 1;
  while (used.has(next)) next += 1;
  return String(next);
}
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
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [masterUnits, setMasterUnits] = useState<BusinessUnit[]>([]);
  const [studentPublishedUnits, setStudentPublishedUnits] = useState<BusinessUnit[]>([]);
  const [studentUnitsLoading, setStudentUnitsLoading] = useState(true);
  const [studentUnitsWarning, setStudentUnitsWarning] = useState('');
  const units = useMemo(() => {
    const merged = new Map<string, BusinessUnit>();
    masterUnits.forEach(unit => merged.set(unit.id, unit));
    studentPublishedUnits.forEach(unit => {
      const existing = merged.get(unit.id);
      if (existing) {
        merged.set(unit.id, {
          ...unit, ...existing,
          recipientUids: [...new Set([
            ...(existing.recipientUids || []),
            ...(unit.recipientUids || []),
          ])],
          published: existing.published || unit.published,
        });
      } else {
        merged.set(unit.id, unit);
      }
    });
    return [...merged.values()].sort((a, b) =>
      ((b.updatedAt as { seconds?: number } | undefined)?.seconds || 0)
      - ((a.updatedAt as { seconds?: number } | undefined)?.seconds || 0)
      || (a.title || '').localeCompare(b.title || '', 'ar'));
  }, [masterUnits, studentPublishedUnits]);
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
      setStudentsLoading(false);
    }, reason => { setError(messageForError(reason, 'student roster')); setStudentsLoading(false); });
    const stopUnits = onSnapshot(collection(db, 'businessUnits'), snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as BusinessUnit);
      setMasterUnits(rows);
      setLoading(false);
    }, reason => { setError(messageForError(reason, 'business units')); setLoading(false); });
    return () => { stopStudents(); stopUnits(); };
  }, []);

  useEffect(() => {
    let active = true;
    if (!students.length) {
      setStudentPublishedUnits([]);
      setStudentUnitsWarning('');
      setStudentUnitsLoading(false);
      return () => { active = false; };
    }

    setStudentUnitsLoading(true);
    setStudentUnitsWarning('');
    void (async () => {
      const allUnits: BusinessUnit[] = [];
      let failedStudents = 0;

      // Read a small batch at a time so large student lists do not create a burst of Firestore requests.
      for (let index = 0; index < students.length; index += 8) {
        const batch = students.slice(index, index + 8);
        const results = await Promise.all(batch.map(async student => {
          try {
            const snapshot = await getDocs(collection(db, 'studentUnits', student.uid, 'items'));
            return {
              failed: false,
              units: snapshot.docs.map(item => ({
                ...item.data(), id: item.id, recipientUid: student.uid,
                recipientUids: [student.uid], published: true,
              }) as unknown as BusinessUnit),
            };
          } catch (reason) {
            console.warn('EduTrack could not load published units for one student:', student.uid, reason);
            return { failed: true, units: [] as BusinessUnit[] };
          }
        }));
        if (!active) return;
        results.forEach(result => {
          if (result.failed) failedStudents += 1;
          allUnits.push(...result.units);
        });
      }

      if (!active) return;
      const unique = new Map<string, BusinessUnit>();
      allUnits.forEach(unit => {
        const existing = unique.get(unit.id);
        unique.set(unit.id, existing ? {
          ...unit, ...existing,
          recipientUids: [...new Set([...(existing.recipientUids || []), ...(unit.recipientUids || [])])],
          published: true,
        } : unit);
      });
      setStudentPublishedUnits([...unique.values()]);
      setStudentUnitsWarning(failedStudents
        ? `تعذّر تحميل الوحدات القديمة من ${failedStudents} حساب طالب. ستظهر الوحدات التي تم تحميلها بنجاح؛ تحقق من الاتصال ثم أعد فتح القسم للمحاولة مجدداً.`
        : '');
    })().catch(reason => {
      if (active) {
        console.error('EduTrack student published units lookup failed:', reason);
        setStudentUnitsWarning('تعذّر تحميل بعض الوحدات القديمة. تحقق من الاتصال ثم أعد فتح القسم للمحاولة مجدداً.');
      }
    }).finally(() => {
      if (active) setStudentUnitsLoading(false);
    });

    return () => { active = false; };
  }, [students]);

  function startEdit(unit: BusinessUnit) {
    setEditingId(unit.id);
    const learningOutcomes = readLearningOutcomes(unit.learningOutcomes);
    const assessmentCriteria = readAssessmentCriteria(unit.assessmentCriteria, learningOutcomes[0]?.id || '');
    setDraft({
      subject: unit.subject || 'استكشاف الأعمال', unitNumber: unit.unitNumber || '',
      title: unit.title || '', summary: unit.summary || '', content: unit.content || '',
      learningOutcomes, assessmentCriteria,
      sections: Array.isArray(unit.sections)
        ? unit.sections.map(section => ({ title: section.title || '', content: section.content || '' }))
        : [],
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
    if (!draft.title.trim()) {
      setError('أدخل عنوان الوحدة فقط؛ بقية الحقول اختيارية ويمكن حفظها بأي ترتيب.'); return;
    }
    // Empty optional rows are ignored; only criteria with content are included in the saved unit.
    const learningOutcomes = draft.learningOutcomes
      .filter(item => item.title.trim())
      .map(item => ({ id: item.id, title: item.title.trim() }));
    const validOutcomeIds = new Set(learningOutcomes.map(item => item.id));
    const assessmentCriteria = draft.assessmentCriteria
      .filter(item => item.description.trim() || (item.level === 'OTHER' && item.customCode.trim()))
      .map(item => ({
        ...item,
        code: criterionCode(item),
        description: item.description.trim(),
        learningOutcomeId: validOutcomeIds.has(item.learningOutcomeId)
          ? item.learningOutcomeId : (learningOutcomes[0]?.id || ''),
      }));
    if (assessmentCriteria.some(item => !hasValidCriterionCode(item) || !item.description.trim())) {
      setError('أكمل رمز ووصف كل معيار يحتوي على بيانات، أو اتركه فارغاً ليتم تجاهله.'); return;
    }
    const criterionCodes = assessmentCriteria.map(item => item.code.toLocaleUpperCase());
    if (new Set(criterionCodes).size !== criterionCodes.length) {
      setError('يوجد رمز معيار مكرر. اجعل لكل معيار رمزاً مستقلاً مثل P1 وP2 وM1.'); return;
    }
    if (learningOutcomes.length && assessmentCriteria.some(item => !learningOutcomes.some(outcome => outcome.id === item.learningOutcomeId))) {
      setError('اربط كل معيار بنتيجة التعلّم المناسبة قبل الحفظ.'); return;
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
        learningOutcomes, assessmentCriteria,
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
    if (!draft.title.trim()) {
      setError('أدخل عنوان الوحدة فقط؛ بقية الحقول اختيارية ويمكن حفظها بأي ترتيب.'); return;
    }
    if (!selectedUids.length) { setError('حدد طالباً واحداً على الأقل، أو استخدم زر تحديد الكل.'); return; }
    // Empty optional rows are ignored; only criteria with content are included in the saved unit.
    const learningOutcomes = draft.learningOutcomes
      .filter(item => item.title.trim())
      .map(item => ({ id: item.id, title: item.title.trim() }));
    const validOutcomeIds = new Set(learningOutcomes.map(item => item.id));
    const assessmentCriteria = draft.assessmentCriteria
      .filter(item => item.description.trim() || (item.level === 'OTHER' && item.customCode.trim()))
      .map(item => ({
        ...item,
        code: criterionCode(item),
        description: item.description.trim(),
        learningOutcomeId: validOutcomeIds.has(item.learningOutcomeId)
          ? item.learningOutcomeId : (learningOutcomes[0]?.id || ''),
      }));
    if (assessmentCriteria.some(item => !hasValidCriterionCode(item) || !item.description.trim())) {
      setError('أكمل رمز ووصف كل معيار يحتوي على بيانات، أو اتركه فارغاً ليتم تجاهله.'); return;
    }
    const criterionCodes = assessmentCriteria.map(item => item.code.toLocaleUpperCase());
    if (new Set(criterionCodes).size !== criterionCodes.length) {
      setError('يوجد رمز معيار مكرر. اجعل لكل معيار رمزاً مستقلاً مثل P1 وP2 وM1.'); return;
    }
    if (learningOutcomes.length && assessmentCriteria.some(item => !learningOutcomes.some(outcome => outcome.id === item.learningOutcomeId))) {
      setError('اربط كل معيار بنتيجة التعلّم المناسبة قبل النشر.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      const unitId = editingId || doc(collection(db, 'businessUnits')).id;
      const previous = units.find(unit => unit.id === unitId)?.recipientUids || [];
      const shared = {
        unitId, subject: draft.subject, unitNumber: draft.unitNumber.trim(), title: draft.title.trim(),
        summary: draft.summary.trim(), content: draft.content.trim(),
        learningOutcomes, assessmentCriteria,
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
            <div className="ac-wide ac-structured-editor">
              <div className="ac-structured-heading">
                <div><b>نتائج التعلّم</b><small>أضف أي عدد من النتائج، وسيتم ربط معايير التقييم بها.</small></div>
                <button type="button" className="outline-btn" onClick={() => setDraft(current => ({
                  ...current, learningOutcomes: [...current.learningOutcomes, { id: createEntryId('learning'), title: '' }],
                }))}>＋ إضافة نتيجة تعلّم</button>
              </div>
              {draft.learningOutcomes.length ? draft.learningOutcomes.map((outcome, index) => <div className="ac-outcome-edit" key={outcome.id}>
                <div className="ac-entry-head"><b>نتيجة التعلّم {index + 1}</b>
                  <button type="button" className="delete-btn" onClick={() => setDraft(current => ({
                    ...current, learningOutcomes: current.learningOutcomes.filter(item => item.id !== outcome.id),
                    assessmentCriteria: current.assessmentCriteria.map(item => item.learningOutcomeId === outcome.id ? { ...item, learningOutcomeId: '' } : item),
                  }))}>حذف النتيجة</button></div>
                <label>وصف نتيجة التعلّم<input value={outcome.title} onChange={e => setDraft(current => ({
                  ...current, learningOutcomes: current.learningOutcomes.map(item => item.id === outcome.id ? { ...item, title: e.target.value } : item),
                }))} placeholder="مثال: فهم طبيعة الأعمال وبيئتها" /></label>
              </div>) : <p className="ac-editor-empty">لم تُضف نتائج تعلّم بعد.</p>}
            </div>
            <div className="ac-wide ac-structured-editor">
              <div className="ac-structured-heading">
                <div><b>معايير التقييم</b><small>أضف P1 وP2 وM1 وD1 أو أي عدد تحتاجه. لا يوجد حدّ أقصى للمعايير.</small></div>
                <button type="button" className="outline-btn" onClick={() => setDraft(current => ({
                  ...current, assessmentCriteria: [...current.assessmentCriteria, {
                    id: createEntryId('criterion'), level: 'P', number: nextCriterionNumber(current.assessmentCriteria, 'P'),
                    customCode: '', description: '', learningOutcomeId: current.learningOutcomes[0]?.id || '',
                  }],
                }))}>＋ إضافة معيار</button>
              </div>
              {draft.assessmentCriteria.length ? draft.assessmentCriteria.map((criterion, index) => <div className="ac-criterion-edit" key={criterion.id}>
                <div className="ac-entry-head"><b>المعيار {index + 1} · {criterionCode(criterion) || 'رمز جديد'}</b>
                  <button type="button" className="delete-btn" onClick={() => setDraft(current => ({
                    ...current, assessmentCriteria: current.assessmentCriteria.filter(item => item.id !== criterion.id),
                  }))}>حذف المعيار</button></div>
                <div className="ac-criterion-fields">
                  <label>نوع المعيار<select value={criterion.level} onChange={e => setDraft(current => ({
                    ...current, assessmentCriteria: current.assessmentCriteria.map(item => item.id === criterion.id
                      ? { ...item, level: e.target.value as AssessmentCriterion['level'], number: e.target.value === 'OTHER' ? '' : nextCriterionNumber(current.assessmentCriteria, e.target.value as 'P' | 'M' | 'D'), customCode: '' }
                      : item),
                  }))}>
                    <option value="P">P · أساسي</option><option value="M">M · متوسط</option><option value="D">D · متقدم</option><option value="OTHER">رمز آخر</option>
                  </select></label>
                  {criterion.level === 'OTHER'
                    ? <label>رمز المعيار<input value={criterion.customCode} onChange={e => setDraft(current => ({
                        ...current, assessmentCriteria: current.assessmentCriteria.map(item => item.id === criterion.id ? { ...item, customCode: e.target.value } : item),
                      }))} placeholder="مثال: A1 أو معيار خاص" /></label>
                    : <label>رقم المعيار<input type="number" inputMode="numeric" min="1" step="1" value={criterion.number} onChange={e => setDraft(current => ({
                        ...current, assessmentCriteria: current.assessmentCriteria.map(item => item.id === criterion.id ? { ...item, number: e.target.value } : item),
                      }))} placeholder="1 أو 7 أو 15..." /></label>}
                  <label className="ac-criterion-outcome">نتيجة التعلّم المرتبطة<select value={criterion.learningOutcomeId} onChange={e => setDraft(current => ({
                    ...current, assessmentCriteria: current.assessmentCriteria.map(item => item.id === criterion.id ? { ...item, learningOutcomeId: e.target.value } : item),
                  }))}>
                    <option value="">غير مرتبط حالياً</option>
                    {draft.learningOutcomes.map((item, outcomeIndex) => <option key={item.id} value={item.id}>نتيجة {outcomeIndex + 1} · {item.title || 'نتيجة بدون عنوان'}</option>)}
                  </select></label>
                </div>
                <label>وصف المعيار<textarea rows={3} value={criterion.description} onChange={e => setDraft(current => ({
                  ...current, assessmentCriteria: current.assessmentCriteria.map(item => item.id === criterion.id ? { ...item, description: e.target.value } : item),
                }))} placeholder="اكتب ما يجب على الطالب تحقيقه لإتمام هذا المعيار..." /></label>
              </div>) : <p className="ac-editor-empty">لم تُضف معايير تقييم بعد.</p>}
            </div>
          </div>
          <div className="ac-sections-editor">
            <div className="ac-sections-heading"><div><b>الأقسام الرئيسية للوحدة</b><small>أضف أقساماً مثل الشرح، الأنشطة، التمارين التقييمية أو أي عنوان آخر.</small></div>
              <button type="button" className="outline-btn" onClick={() => setDraft(current => ({ ...current, sections: [...current.sections, { title: '', content: '' }] }))}>＋ إضافة قسم</button></div>
            {!draft.sections.length && <p className="ac-editor-empty">لم تضف أقساماً بعد، ويمكنك حفظ الوحدة دون أقسام.</p>}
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
        {studentUnitsWarning && <p className="admin-error" role="status">{studentUnitsWarning}</p>}
        {loading || studentsLoading || studentUnitsLoading ? <div className="admin-empty">جارٍ تحميل الوحدات...</div>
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
