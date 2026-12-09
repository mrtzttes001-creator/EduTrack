import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { addDoc, arrayUnion, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebase';
import './student-suite.css';

type GradeRecord = { id: string; subject: string; title: string; date: string; mark: number; total: number };
type PlannerKind = 'study' | 'assignment' | 'exam' | 'lesson' | 'other';
type PlannerEvent = { id: string; title: string; kind: PlannerKind; subject: string; date: string; time: string; notes: string; completed: boolean };
type EvidenceFile = { id: string; name: string; contentType: string; size: number; storagePath: string; createdAt: string };
type Assignment = { id: string; title: string; subject: string; unit: string; dueDate: string; notes: string; criteria: string[]; completedCriteria: string[]; evidence?: EvidenceFile[]; status: 'not-started' | 'in-progress' | 'completed' };
type Props = { userId: string; grades: GradeRecord[] };

const kinds: Record<PlannerKind, string> = { study: 'مذاكرة', assignment: 'تسليم واجب', exam: 'امتحان', lesson: 'حصة', other: 'موعد آخر' };
const statuses = { 'not-started': 'لم يبدأ', 'in-progress': 'قيد الإنجاز', completed: 'مكتمل' } as const;
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const dateLabel = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return value || 'بدون تاريخ';
  const d = new Date(value + 'T12:00:00');
  return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat('ar-JO', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
};
const validGrade = (g: GradeRecord) => Number.isFinite(Number(g.mark)) && Number.isFinite(Number(g.total)) && Number(g.mark) >= 0 && Number(g.total) > 0 && Number(g.mark) <= Number(g.total);

export default function StudentSuite({ userId, grades }: Props) {
  const [section, setSection] = useState<'planner' | 'btec' | 'analytics' | 'future'>('planner');
  const [events, setEvents] = useState<PlannerEvent[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventKind, setEventKind] = useState<PlannerKind>('study');
  const [eventDate, setEventDate] = useState(today());
  const [eventTime, setEventTime] = useState('');
  const [eventSubject, setEventSubject] = useState('');
  const [eventNotes, setEventNotes] = useState('');
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [assignmentSubject, setAssignmentSubject] = useState('');
  const [assignmentUnit, setAssignmentUnit] = useState('');
  const [assignmentDueDate, setAssignmentDueDate] = useState('');
  const [assignmentNotes, setAssignmentNotes] = useState('');
  const [criteriaDraft, setCriteriaDraft] = useState('P1 — معيار النجاح الأول\nP2 — معيار النجاح الثاني\nM1 — معيار التفوق\nD1 — معيار الامتياز');
  const [targetPercent, setTargetPercent] = useState('85');
  const [nextTotal, setNextTotal] = useState('100');
  const [parentLinks, setParentLinks] = useState<Array<{ id: string; parentUid: string; parentEmail: string; status: string }>>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [assistantPrompt, setAssistantPrompt] = useState('');
  const [assistantAnswer, setAssistantAnswer] = useState('');
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [uploadingAssignmentId, setUploadingAssignmentId] = useState('');

  useEffect(() => {
    setLoading(true);
    const unsub = onSnapshot(collection(db, 'studentWorkspace', userId, 'plannerEvents'), snap => {
      const rows = snap.docs.map(item => ({ ...item.data(), id: item.id }) as PlannerEvent);
      rows.sort((a, b) => ((a.date || '') + ' ' + (a.time || '')).localeCompare((b.date || '') + ' ' + (b.time || '')));
      setEvents(rows); setLoading(false); setError('');
    }, reason => { console.error('[EduTrack] Planner subscription failed:', reason); setError('تعذّر تحميل الخطة. تحقق من الاتصال وقواعد Firestore المنشورة.'); setLoading(false); });
    return () => unsub();
  }, [userId]);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'studentWorkspace', userId, 'assignments'), snap => {
      const rows = snap.docs.map(item => ({ ...item.data(), id: item.id }) as Assignment);
      rows.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
      setAssignments(rows); setError('');
    }, reason => { console.error('[EduTrack] Assignment subscription failed:', reason); setError('تعذّر تحميل واجبات BTEC. تحقق من الاتصال وقواعد Firestore المنشورة.'); });
    return () => unsub();
  }, [userId]);

  useEffect(() => {
    const linksQuery = query(collection(db, 'parentLinks'), where('studentUid', '==', userId));
    const unsub = onSnapshot(linksQuery, snapshot => {
      setParentLinks(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as { id: string; parentUid: string; parentEmail: string; status: string }));
    }, reason => console.error('[EduTrack] Parent link subscription failed:', reason));
    return () => unsub();
  }, [userId]);

  const upcoming = useMemo(() => events.filter(e => !e.completed && (e.date || '') >= today()), [events]);
  const summary = useMemo(() => {
    const bySubject = new Map<string, { mark: number; total: number; count: number }>();
    let mark = 0; let total = 0;
    grades.filter(validGrade).forEach(g => {
      const m = Number(g.mark); const t = Number(g.total); mark += m; total += t;
      const subject = g.subject || 'غير محدد'; const row = bySubject.get(subject) || { mark: 0, total: 0, count: 0 };
      row.mark += m; row.total += t; row.count += 1; bySubject.set(subject, row);
    });
    return { mark, total, percentage: total ? mark / total * 100 : 0, subjects: Array.from(bySubject.entries()).map(([subject, row]) => ({ subject, ...row, percentage: row.total ? row.mark / row.total * 100 : 0 })).sort((a, b) => a.percentage - b.percentage) };
  }, [grades]);
  const needed = useMemo(() => {
    const goal = Number(targetPercent); const next = Number(nextTotal);
    if (!summary.total || !Number.isFinite(goal) || goal < 0 || goal > 100 || !Number.isFinite(next) || next <= 0) return null;
    return goal / 100 * (summary.total + next) - summary.mark;
  }, [summary, targetPercent, nextTotal]);

  async function addEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!eventTitle.trim() || !eventDate) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await addDoc(collection(db, 'studentWorkspace', userId, 'plannerEvents'), {
        title: eventTitle.trim(), kind: eventKind, subject: eventSubject.trim(), date: eventDate, time: eventTime,
        notes: eventNotes.trim(), completed: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      setEventTitle(''); setEventTime(''); setEventNotes(''); setNotice('تمت إضافة الموعد ومزامنته سحابياً.');
    } catch (reason) { console.error('[EduTrack] Save planner event failed:', reason); setError('لم نتمكن من حفظ الموعد. تحقق من الاتصال ثم حاول مجدداً.'); }
    finally { setSaving(false); }
  }

  async function toggleEvent(item: PlannerEvent) {
    try { await updateDoc(doc(db, 'studentWorkspace', userId, 'plannerEvents', item.id), { completed: !item.completed, updatedAt: serverTimestamp() }); }
    catch (reason) { console.error(reason); setError('تعذّر تحديث حالة الموعد.'); }
  }
  async function removeEvent(item: PlannerEvent) {
    if (!window.confirm('حذف الموعد «' + item.title + '»؟')) return;
    try { await deleteDoc(doc(db, 'studentWorkspace', userId, 'plannerEvents', item.id)); }
    catch (reason) { console.error(reason); setError('تعذّر حذف الموعد.'); }
  }
  async function addAssignment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const criteria = criteriaDraft.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 30);
    if (!assignmentTitle.trim() || !assignmentSubject.trim() || !criteria.length) { setError('أدخل اسم المهمة والمادة ومعيار تقييم واحد على الأقل.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      await addDoc(collection(db, 'studentWorkspace', userId, 'assignments'), {
        title: assignmentTitle.trim(), subject: assignmentSubject.trim(), unit: assignmentUnit.trim(),
        dueDate: assignmentDueDate, notes: assignmentNotes.trim(), criteria, completedCriteria: [],
        status: 'not-started', evidence: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      setAssignmentTitle(''); setAssignmentUnit(''); setAssignmentDueDate(''); setAssignmentNotes('');
      setNotice('تم حفظ المهمة ومعايير التقييم في حسابك.');
    } catch (reason) { console.error('[EduTrack] Save assignment failed:', reason); setError('تعذّر حفظ المهمة. تحقق من الاتصال وقواعد Firestore.'); }
    finally { setSaving(false); }
  }
  async function toggleCriterion(item: Assignment, criterion: string) {
    const previous = Array.isArray(item.completedCriteria) ? item.completedCriteria : [];
    const completedCriteria = previous.includes(criterion) ? previous.filter(x => x !== criterion) : [...previous, criterion];
    const status = completedCriteria.length === 0 ? 'not-started' : completedCriteria.length >= item.criteria.length ? 'completed' : 'in-progress';
    try { await updateDoc(doc(db, 'studentWorkspace', userId, 'assignments', item.id), { completedCriteria, status, updatedAt: serverTimestamp() }); }
    catch (reason) { console.error(reason); setError('تعذّر تحديث معيار التقييم.'); }
  }
  async function addEvidence(item: Assignment, file: File) {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
    if (!allowed.includes(file.type) || file.size < 1 || file.size > 10 * 1024 * 1024) {
      setError('ارفع ملف PDF أو صورة JPG/PNG لا يتجاوز حجمها 10 MB.');
      return;
    }
    const existing = Array.isArray(item.evidence) ? item.evidence : [];
    if (existing.length >= 10) { setError('الحد الأقصى للأدلة لكل مهمة هو 10 ملفات.'); return; }
    const evidenceId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID() : 'evidence-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const storagePath = 'studentEvidence/' + userId + '/' + item.id + '/' + evidenceId;
    const storageRef = ref(getStorage(db.app), storagePath);
    setUploadingAssignmentId(item.id); setError(''); setNotice('');
    try {
      await uploadBytes(storageRef, file, { contentType: file.type });
      try {
        await updateDoc(doc(db, 'studentWorkspace', userId, 'assignments', item.id), {
          evidence: arrayUnion({ id: evidenceId, name: file.name.slice(0, 180), contentType: file.type,
            size: file.size, storagePath, createdAt: new Date().toISOString() }),
          updatedAt: serverTimestamp(),
        });
      } catch (reason) { await deleteObject(storageRef).catch(() => undefined); throw reason; }
      setNotice('تم رفع الدليل وربطه بالمهمة.');
    } catch (reason) {
      console.error('[EduTrack] Assignment evidence upload failed:', reason);
      setError('تعذّر رفع الملف. تحقق من قواعد Firebase Storage واتصالك.');
    } finally { setUploadingAssignmentId(''); }
  }

  async function openEvidence(file: EvidenceFile) {
    try {
      const url = await getDownloadURL(ref(getStorage(db.app), file.storagePath));
      const anchor = document.createElement('a'); anchor.href = url;
      anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; anchor.click();
    } catch (reason) {
      console.error('[EduTrack] Evidence download failed:', reason);
      setError('تعذّر فتح الدليل. ربما حُذف الملف أو لم تعد صلاحية الوصول متاحة.');
    }
  }

  async function removeAssignment(item: Assignment) {
    if (!window.confirm('حذف المهمة «' + item.title + '» وجميع أدلتها؟')) return;
    try {
      if ((item.evidence || []).length) {
        const storage = getStorage(db.app);
        for (const file of item.evidence || []) {
          await deleteObject(ref(storage, file.storagePath)).catch(reason => console.warn('[EduTrack] Evidence cleanup skipped:', reason));
        }
      }
      await deleteDoc(doc(db, 'studentWorkspace', userId, 'assignments', item.id));
    } catch (reason) { console.error(reason); setError('تعذّر حذف المهمة.'); }
  }
  async function createParentInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(''); setNotice(''); setInviteCode('');
    try {
      const callable = httpsCallable<{ email: string }, { inviteCode: string; expiresAt: string }>(
        getFunctions(db.app, 'us-central1'), 'createParentInvitation',
      );
      const result = await callable({ email: inviteEmail.trim() });
      setInviteCode(result.data.inviteCode);
      setInviteEmail('');
      setNotice('أنشأنا رمز دعوة صالحاً لمدة 24 ساعة. أرسله فقط إلى البريد الذي حددته.');
    } catch (reason) {
      console.error('[EduTrack] Parent invite failed:', reason);
      setError('تعذّر إنشاء الدعوة. تأكد من نشر Cloud Functions وأن بريدك موثّق.');
    } finally { setSaving(false); }
  }

  async function revokeParent(parentUid: string) {
    if (!window.confirm('إلغاء مشاركة بياناتك مع ولي الأمر هذا؟')) return;
    try {
      const callable = httpsCallable<{ parentUid: string }, { success: boolean }>(
        getFunctions(db.app, 'us-central1'), 'revokeParentLink',
      );
      await callable({ parentUid });
      setNotice('تم إلغاء مشاركة الحساب. لن يستطيع ولي الأمر قراءة البيانات بعد تحديث الصلاحيات.');
    } catch (reason) {
      console.error('[EduTrack] Parent link revoke failed:', reason);
      setError('تعذّر إلغاء المشاركة. تحقق من اتصالك ونشر Cloud Functions.');
    }
  }

  async function askAssistant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assistantPrompt.trim()) return;
    setAssistantBusy(true); setError(''); setAssistantAnswer('');
    try {
      const callable = httpsCallable<{ prompt: string }, { answer: string }>(
        getFunctions(db.app, 'us-central1'), 'askEduTrackAI',
      );
      const result = await callable({ prompt: assistantPrompt.trim() });
      setAssistantAnswer(result.data.answer);
    } catch (reason) {
      console.error('[EduTrack] AI assistant request failed:', reason);
      setError('لم يعمل المساعد حالياً. تأكد من نشر askEduTrackAI وإعداد OPENAI_API_KEY وOPENAI_MODEL.');
    } finally { setAssistantBusy(false); }
  }

  async function importBackup(file: File) {
    if (file.size < 1 || file.size > 5 * 1024 * 1024) {
      setError('يجب أن يكون ملف النسخة الاحتياطية أقل من 5 MB.');
      return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      const parsed = JSON.parse(await file.text()) as {
        format?: string; version?: number; plannerEvents?: unknown[]; assignments?: unknown[];
      };
      if (parsed.format !== 'EduTrack-student-workspace' || parsed.version !== 1
        || !Array.isArray(parsed.plannerEvents) || !Array.isArray(parsed.assignments)) {
        throw new Error('INVALID_BACKUP_FORMAT');
      }
      if (parsed.plannerEvents.length > 200 || parsed.assignments.length > 200
        || parsed.plannerEvents.length + parsed.assignments.length > 400) {
        throw new Error('BACKUP_ITEM_LIMIT');
      }

      const batch = writeBatch(db);
      const knownEvents = new Set(events.map(item => item.id));
      const knownAssignments = new Set(assignments.map(item => item.id));
      let addedEvents = 0;
      let addedAssignments = 0;
      let skipped = 0;

      for (const raw of parsed.plannerEvents) {
        if (!raw || typeof raw !== 'object') { skipped += 1; continue; }
        const item = raw as Record<string, unknown>;
        const title = typeof item.title === 'string' ? item.title.trim().slice(0, 120) : '';
        const kind = item.kind;
        const subject = typeof item.subject === 'string' ? item.subject.trim().slice(0, 80) : '';
        const date = typeof item.date === 'string' ? item.date : '';
        const time = typeof item.time === 'string' ? item.time : '';
        const notes = typeof item.notes === 'string' ? item.notes.slice(0, 1000) : '';
        const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(item.id) ? item.id : '';
        if (!title || !['study', 'assignment', 'exam', 'lesson', 'other'].includes(String(kind))
          || !/^\d{4}-\d{2}-\d{2}$/.test(date)
          || (time !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
          skipped += 1; continue;
        }
        if (id && knownEvents.has(id)) { skipped += 1; continue; }
        const eventRef = id
          ? doc(db, 'studentWorkspace', userId, 'plannerEvents', id)
          : doc(collection(db, 'studentWorkspace', userId, 'plannerEvents'));
        batch.set(eventRef, {
          title, kind, subject, date, time, notes,
          completed: item.completed === true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (id) knownEvents.add(id);
        addedEvents += 1;
      }

      for (const raw of parsed.assignments) {
        if (!raw || typeof raw !== 'object') { skipped += 1; continue; }
        const item = raw as Record<string, unknown>;
        const title = typeof item.title === 'string' ? item.title.trim().slice(0, 160) : '';
        const subject = typeof item.subject === 'string' ? item.subject.trim().slice(0, 80) : '';
        const unit = typeof item.unit === 'string' ? item.unit.trim().slice(0, 40) : '';
        const dueDate = typeof item.dueDate === 'string' ? item.dueDate : '';
        const notes = typeof item.notes === 'string' ? item.notes.slice(0, 1500) : '';
        const criteria = Array.isArray(item.criteria)
          ? item.criteria.filter((value): value is string => typeof value === 'string')
            .map(value => value.trim().slice(0, 500)).filter(Boolean).slice(0, 30)
          : [];
        const requestedDone = Array.isArray(item.completedCriteria)
          ? item.completedCriteria.filter((value): value is string => typeof value === 'string')
          : [];
        const completedCriteria = requestedDone.filter(value => criteria.includes(value));
        const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(item.id) ? item.id : '';
        if (!title || !subject || !criteria.length
          || (dueDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))) {
          skipped += 1; continue;
        }
        if (id && knownAssignments.has(id)) { skipped += 1; continue; }
        const status = completedCriteria.length === 0
          ? 'not-started'
          : completedCriteria.length >= criteria.length ? 'completed' : 'in-progress';
        const assignmentRef = id
          ? doc(db, 'studentWorkspace', userId, 'assignments', id)
          : doc(collection(db, 'studentWorkspace', userId, 'assignments'));
        batch.set(assignmentRef, {
          title, subject, unit, dueDate, notes, criteria, completedCriteria,
          evidence: [],
          status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (id) knownAssignments.add(id);
        addedAssignments += 1;
      }

      if (addedEvents + addedAssignments > 0) await batch.commit();
      setNotice('تم الاستيراد: ' + addedEvents + ' موعد و' + addedAssignments
        + ' مهمة. العناصر المتكررة أو غير الصالحة التي تم تجاوزها: ' + skipped
        + '. لم تُستورد مرفقات الأدلة أو ملفات PDF.');
    } catch (reason) {
      console.error('[EduTrack] Student backup import failed:', reason);
      setError(reason instanceof Error && reason.message === 'BACKUP_ITEM_LIMIT'
        ? 'تحتوي النسخة على عناصر أكثر من الحد المسموح (400 عنصر).'
        : 'ملف النسخة الاحتياطية غير صالح أو تعذّر استيراده. استخدم ملف JSON صادر من EduTrack.');
    } finally { setSaving(false); }
  }

  function exportBackup() {
    const backup = {
      format: 'EduTrack-student-workspace', version: 1, exportedAt: new Date().toISOString(),
      plannerEvents: events.map(({ id, title, kind, subject, date, time, notes, completed }) => ({ id, title, kind, subject, date, time, notes, completed })),
      assignments: assignments.map(({ id, title, subject, unit, dueDate, notes, criteria, completedCriteria, status }) => ({ id, title, subject, unit, dueDate, notes, criteria, completedCriteria, status })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'edutrack-backup-' + today() + '.json'; anchor.click(); URL.revokeObjectURL(url);
    setNotice('تم تنزيل نسخة احتياطية من الخطة والواجبات.');
  }

  return <section className="page-content student-suite">
    <div className="page-intro student-suite-intro"><span className="section-kicker">YOUR ACADEMIC WORKSPACE</span><h1>مركز الطالب</h1><p>مساحة موحدة لتنظيم الدراسة، متابعة واجبات BTEC، وتحليل تقدمك الأكاديمي.</p><div className="ss-intro-actions"><span className="ss-cloud-state"><i /> تُحفظ بيانات هذا القسم سحابياً</span><button type="button" className="outline-btn" onClick={exportBackup}>تنزيل نسخة احتياطية JSON</button><label className="outline-btn ss-import-backup">استيراد نسخة JSON<input type="file" accept="application/json,.json" disabled={saving} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importBackup(file); }} /></label></div></div>
    <div className="ss-overview-grid">
      <article className="content-card ss-stat-card"><span>مواعيد قادمة</span><strong>{upcoming.length}</strong><small>في الخطة الدراسية</small></article>
      <article className="content-card ss-stat-card"><span>واجبات مكتملة</span><strong>{assignments.filter(a => a.status === 'completed').length} / {assignments.length}</strong><small>من مهام BTEC</small></article>
      <article className="content-card ss-stat-card"><span>المواعيد المنجزة</span><strong>{events.filter(e => e.completed).length}</strong><small>تم تحديدها كمكتملة</small></article>
      <article className="content-card ss-stat-card"><span>المعدل المسجل</span><strong>{summary.total ? summary.percentage.toFixed(1) + '%' : '—'}</strong><small>محسوب من العلامات المتاحة</small></article>
    </div>
    <div className="ss-tabs" role="tablist" aria-label="أقسام مركز الطالب">
      <button type="button" role="tab" aria-selected={section === 'planner'} className={section === 'planner' ? 'active' : ''} onClick={() => setSection('planner')}>التخطيط الدراسي</button>
      <button type="button" role="tab" aria-selected={section === 'btec'} className={section === 'btec' ? 'active' : ''} onClick={() => setSection('btec')}>واجبات BTEC</button>
      <button type="button" role="tab" aria-selected={section === 'analytics'} className={section === 'analytics' ? 'active' : ''} onClick={() => setSection('analytics')}>التحليل الأكاديمي</button>
      <button type="button" role="tab" aria-selected={section === 'future'} className={section === 'future' ? 'active' : ''} onClick={() => setSection('future')}>المساعد والمشاركة</button>
    </div>
    {(error || notice) && <div className={'ss-feedback ' + (error ? 'error' : 'success')} role={error ? 'alert' : 'status'}><span>{error || notice}</span><button type="button" onClick={() => { setError(''); setNotice(''); }} aria-label="إغلاق">×</button></div>}

    {section === 'planner' && <>
      <div className="ss-section-heading"><div><span className="section-kicker">PLAN & ORGANIZE</span><h2>التقويم والمهام اليومية</h2><p>أضف مواعيدك الدراسية لتظهر عند تسجيل الدخول بالحساب نفسه من أجهزتك.</p></div></div>
      <div className="ss-planner-layout">
        <form className="content-card ss-form" onSubmit={addEvent}><h3>إضافة موعد جديد</h3>
          <label>عنوان الموعد<input value={eventTitle} onChange={e => setEventTitle(e.target.value)} maxLength={120} required placeholder="مثال: مراجعة الوحدة الثالثة" /></label>
          <div className="ss-form-row"><label>النوع<select value={eventKind} onChange={e => setEventKind(e.target.value as PlannerKind)}>{Object.entries(kinds).map(([v, label]) => <option value={v} key={v}>{label}</option>)}</select></label><label>المادة<input value={eventSubject} onChange={e => setEventSubject(e.target.value)} maxLength={80} placeholder="تمويل الأعمال" /></label></div>
          <div className="ss-form-row"><label>التاريخ<input type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} required /></label><label>الوقت<input type="time" value={eventTime} onChange={e => setEventTime(e.target.value)} /></label></div>
          <label>ملاحظات<textarea rows={3} value={eventNotes} onChange={e => setEventNotes(e.target.value)} maxLength={1000} placeholder="تفاصيل أو صفحات المراجعة..." /></label>
          <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'إضافة إلى خطتي'}</button>
        </form>
        <div className="content-card ss-list-card"><div className="card-heading"><div><span className="section-kicker">YOUR SCHEDULE</span><h3>المواعيد المسجلة</h3></div><span className="record-count">{events.length} موعد</span></div>
          {loading ? <p className="ss-empty">جارٍ تحميل الخطة...</p> : !events.length ? <p className="ss-empty">لا توجد مواعيد بعد. أضف أول موعد من النموذج.</p> : <div className="ss-event-list">{events.map(item => <article className={'ss-event ' + (item.completed ? 'completed' : '')} key={item.id}>
            <button type="button" className="ss-check" aria-label={item.completed ? 'إلغاء الإنجاز' : 'تحديد كمكتمل'} onClick={() => void toggleEvent(item)}>{item.completed ? '✓' : ''}</button>
            <div className="ss-event-main"><div className="ss-event-meta"><span>{kinds[item.kind] || 'موعد'}</span><span>{dateLabel(item.date)}</span>{item.time && <span>{item.time}</span>}</div><b>{item.title}</b><small>{[item.subject, item.notes].filter(Boolean).join(' · ')}</small></div>
            <button type="button" className="ss-icon-delete" onClick={() => void removeEvent(item)} aria-label="حذف الموعد">×</button>
          </article>)}</div>}
        </div>
      </div>
    </>}

    {section === 'btec' && <>
      <div className="ss-section-heading"><div><span className="section-kicker">BTEC ASSIGNMENT TRACKER</span><h2>إدارة الواجبات ومعايير التقييم</h2><p>قسّم المهمة إلى معايير واضحة، وحدّث تقدمك في كل معيار بدل الاكتفاء بوضع علامة مكتمل.</p></div></div>
      <div className="ss-planner-layout">
        <form className="content-card ss-form" onSubmit={addAssignment}><h3>إضافة مهمة تقييمية</h3>
          <label>اسم المهمة<input value={assignmentTitle} onChange={e => setAssignmentTitle(e.target.value)} maxLength={160} required placeholder="مثال: تقرير تحليل بيئة الأعمال" /></label>
          <div className="ss-form-row"><label>المادة<input value={assignmentSubject} onChange={e => setAssignmentSubject(e.target.value)} maxLength={80} required placeholder="استكشاف الأعمال" /></label><label>رقم الوحدة<input value={assignmentUnit} onChange={e => setAssignmentUnit(e.target.value)} maxLength={40} placeholder="الوحدة 1" /></label></div>
          <label>موعد التسليم<input type="date" value={assignmentDueDate} onChange={e => setAssignmentDueDate(e.target.value)} /></label>
          <label>معايير التقييم، معيار في كل سطر<textarea rows={5} value={criteriaDraft} onChange={e => setCriteriaDraft(e.target.value)} maxLength={3000} required /></label>
          <label>ملاحظات<textarea rows={3} value={assignmentNotes} onChange={e => setAssignmentNotes(e.target.value)} maxLength={1500} placeholder="المطلوب أو ملاحظات المعلم..." /></label>
          <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ المهمة'}</button>
        </form>
        <div className="content-card ss-list-card"><div className="card-heading"><div><span className="section-kicker">ASSESSMENT PROGRESS</span><h3>مهامك ومعاييرها</h3></div><span className="record-count">{assignments.length} مهمة</span></div>
          {!assignments.length ? <p className="ss-empty">لم تضف مهام تقييمية بعد.</p> : <div className="ss-assignment-list">{assignments.map(item => {
            const done = Array.isArray(item.completedCriteria) ? item.completedCriteria : []; const criteria = Array.isArray(item.criteria) ? item.criteria : [];
            const progress = criteria.length ? Math.round(done.length / criteria.length * 100) : 0;
            return <article className="ss-assignment" key={item.id}><div className="ss-assignment-head"><div><span className="ss-event-meta">{item.subject}{item.unit ? ' · ' + item.unit : ''}{item.dueDate ? ' · التسليم ' + dateLabel(item.dueDate) : ''}</span><h4>{item.title}</h4></div><button type="button" className="ss-icon-delete" onClick={() => void removeAssignment(item)} aria-label="حذف المهمة">×</button></div>
              <div className="ss-progress-caption"><span>{statuses[item.status] || 'لم يبدأ'}</span><b>{progress}%</b></div><div className="ss-progress"><i style={{ width: progress + '%' }} /></div>
              <div className="ss-criteria-list">{criteria.map((criterion, index) => <label className={'ss-criterion ' + (done.includes(criterion) ? 'done' : '')} key={item.id + '-' + index}><input type="checkbox" checked={done.includes(criterion)} onChange={() => void toggleCriterion(item, criterion)} /><span>{criterion}</span><small>{done.includes(criterion) ? 'مكتمل' : 'لم يكتمل'}</small></label>)}</div>
              {item.notes && <p className="ss-assignment-notes">{item.notes}</p>}
              <div className="ss-evidence-area">
                <div className="ss-evidence-heading"><b>الأدلة والملفات ({(item.evidence || []).length}/10)</b>
                  <label className="ss-evidence-upload">{uploadingAssignmentId === item.id ? 'جارٍ الرفع...' : '＋ إرفاق دليل'}
                    <input type="file" accept="application/pdf,image/jpeg,image/png" disabled={uploadingAssignmentId === item.id || (item.evidence || []).length >= 10}
                      onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void addEvidence(item, file); }} />
                  </label>
                </div>
                {(item.evidence || []).map(file => <div className="ss-evidence-file" key={file.id}>
                  <span><b>{file.name}</b><small>{(file.size / 1024 / 1024).toFixed(2)} MB</small></span>
                  <button type="button" onClick={() => void openEvidence(file)}>فتح</button>
                </div>)}
              </div>
            </article>;
          })}</div>}
        </div>
      </div>
    </>}

    {section === 'analytics' && <>
      <div className="ss-section-heading"><div><span className="section-kicker">ACADEMIC PERFORMANCE</span><h2>قراءة أدائك الدراسي</h2><p>الحسابات مبنية على العلامات التي سجلتها إدارة المنصة، باستخدام مجموع العلامات المحصّلة إلى مجموع العلامات الكلية.</p></div><button type="button" className="outline-btn ss-print-report" onClick={() => window.print()}>طباعة التقرير / حفظ PDF</button></div>
      <div className="ss-analytics-grid"><article className="content-card ss-analytics-main"><span>المعدل الموزون للعلامات المسجلة</span><strong>{summary.total ? summary.percentage.toFixed(2) + '%' : '—'}</strong><small>{summary.mark.toFixed(2)} من {summary.total.toFixed(2)} · {grades.filter(validGrade).length} تقييم صالح</small><div className="ss-progress"><i style={{ width: Math.min(100, summary.percentage) + '%' }} /></div></article><article className="content-card ss-analytics-main"><span>عدد المواد المسجلة</span><strong>{summary.subjects.length}</strong><small>مواد تحتوي على تقييم واحد على الأقل</small></article></div>
      <div className="content-card ss-list-card"><div className="card-heading"><div><span className="section-kicker">SUBJECT BREAKDOWN</span><h3>الأداء حسب المادة</h3></div></div>
        {!summary.subjects.length ? <p className="ss-empty">لا توجد علامات كافية لإعداد التحليل.</p> : <div className="ss-subject-list">{summary.subjects.map(row => <div className="ss-subject" key={row.subject}><div><b>{row.subject}</b><span>{row.mark.toFixed(1)} / {row.total.toFixed(1)} · {row.count} تقييم</span></div><div className="ss-progress"><i style={{ width: Math.min(100, row.percentage) + '%' }} /></div><strong>{row.percentage.toFixed(1)}%</strong></div>)}</div>}
      </div>
      <div className="content-card ss-target-card"><div><span className="section-kicker">GOAL CALCULATOR</span><h3>ما العلامة التي أحتاجها؟</h3><p>احسب العلامة المطلوبة في تقييم قادم للوصول إلى معدل مستهدف، بافتراض أن التقييم يضاف بالطريقة نفسها إلى العلامات المسجلة.</p></div>
        <div className="ss-form-row"><label>المعدل المستهدف %<input type="number" min="0" max="100" step="0.5" value={targetPercent} onChange={e => setTargetPercent(e.target.value)} /></label><label>العلامة الكلية للتقييم القادم<input type="number" min="1" max="1000" value={nextTotal} onChange={e => setNextTotal(e.target.value)} /></label></div>
        <div className="ss-target-result">{needed === null ? 'أدخل بيانات صحيحة وسجّل علامة واحدة على الأقل.' : needed <= 0 ? 'لقد حققت المعدل المستهدف بالفعل وفق العلامات المسجلة.' : needed > Number(nextTotal) ? 'الوصول إلى ' + targetPercent + '% غير ممكن من تقييم واحد بهذه الدرجة الكلية.' : 'تحتاج إلى ' + needed.toFixed(1) + ' من ' + Number(nextTotal) + ' في التقييم القادم.'}</div>
      </div>
    </>}

    {section === 'future' && <>
      <div className="ss-section-heading"><div><span className="section-kicker">ASSISTANCE & FAMILY ACCESS</span><h2>المساعد الذكي ومشاركة ولي الأمر</h2><p>هذه الوظائف تتطلب طبقة خادمية وصلاحيات موثوقة قبل تفعيلها على بيانات حقيقية.</p></div></div>
      <div className="content-card ss-ai-card">
        <div><span className="section-kicker">EDUTRACK AI · SECURE BACKEND</span><h3>المساعد التعليمي</h3><p>اسأل عن مفهوم دراسي أو اطلب تدريباً؛ يستند المساعد إلى الوحدات المنشورة لحسابك عند توفرها. لا ترسل كلمات مرور أو معلومات شخصية.</p></div>
        <form onSubmit={askAssistant}>
          <textarea rows={3} value={assistantPrompt} onChange={event => setAssistantPrompt(event.target.value)} maxLength={2500} placeholder="مثال: اشرح لي الفرق بين الربحية والسيولة مع مثال..." required />
          <button type="submit" className="primary-btn" disabled={assistantBusy}>{assistantBusy ? 'جارٍ إعداد الإجابة...' : 'اسأل المساعد'}</button>
        </form>
        {assistantAnswer && <div className="ss-ai-answer"><b>إجابة EduTrack</b><p>{assistantAnswer}</p></div>}
        <small>الحد اليومي الحالي 15 طلباً لكل حساب. يتطلب هذا القسم نشر Cloud Functions وإعداد سر الخدمة.</small>
      </div>
      <div className="content-card ss-parent-manage">
        <div><span className="section-kicker">PARENT CONSENT</span><h3>مشاركة محدودة مع ولي الأمر</h3><p>تُنشأ الدعوة لبريد محدد، وتنتهي بعد 24 ساعة. يستطيع الطالب إلغاء المشاركة في أي وقت.</p></div>
        <form onSubmit={createParentInvite}>
          <label>البريد الإلكتروني لولي الأمر<input type="email" value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} maxLength={254} required placeholder="parent@example.com" /></label>
          <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'جارٍ إنشاء الدعوة...' : 'إنشاء دعوة آمنة'}</button>
        </form>
        {inviteCode && <div className="ss-invite-code"><b>رمز الدعوة لمرة واحدة</b><code>{inviteCode}</code><button type="button" className="outline-btn" onClick={() => { void navigator.clipboard?.writeText(inviteCode).then(() => setNotice('تم نسخ رمز الدعوة.')); }}>نسخ الرمز</button><small>لا تنشره علناً. أرسله إلى البريد الذي أدخلته فقط.</small></div>}
        <div className="ss-parent-links"><b>روابط المشاركة</b>{!parentLinks.length ? <p>لا توجد روابط مشاركة حالية.</p> : parentLinks.map(link => <div key={link.id}><span>{link.parentEmail || link.parentUid}{link.status !== 'active' ? ' · ملغاة' : ' · نشطة'}</span>{link.status === 'active' && <button type="button" onClick={() => void revokeParent(link.parentUid)}>إلغاء</button>}</div>)}</div>
      </div>
      <div className="ss-future-grid">
        <article className="content-card ss-future-card"><div className="ss-future-icon">AI</div><span className="ss-status-planned">يتطلب إعداد الخادم</span><h3>مساعد EduTrack الذكي</h3><p>شرح الدروس، توليد أسئلة تدريبية، بطاقات مراجعة، وخطة مراجعة مستندة إلى محتوى الوحدات المنشور.</p><ul><li>تمرير طلبات الذكاء الاصطناعي عبر API خادمي.</li><li>عدم وضع أي مفتاح API في المتصفح أو APK.</li><li>تطبيق حدود استخدام وحماية للبيانات قبل الإطلاق.</li></ul></article>
        <article className="content-card ss-future-card"><div className="ss-future-icon">👨‍👩‍👧</div><span className="ss-status-planned">يتطلب نظام ربط موثوق</span><h3>مساحة ولي الأمر</h3><p>عرض مختصر للعلامات والمهام ومواعيد الامتحانات، بناءً على موافقة الطالب وربط حساب ولي الأمر بهوية موثقة.</p><ul><li>موافقة صريحة قابلة للإلغاء من الطالب.</li><li>صلاحية قراءة محدودة فقط.</li><li>لا يُسمح بالربط اعتماداً على إدخال UID فقط.</li></ul></article>
      </div>
      <div className="content-card ss-security-note"><b>لماذا لم يتم تفعيلهما مباشرة؟</b><p>تفعيل المساعد أو حساب ولي الأمر دون خادم موثوق ونظام صلاحيات قد يكشف بيانات الطلاب أو مفاتيح الخدمات. أُضيفت متطلبات التنفيذ الآمن إلى وثيقة المشروع قبل إتاحة هاتين الوظيفتين.</p></div>
    </>}
  </section>;
}
