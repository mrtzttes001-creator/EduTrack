import { useEffect, useState, type FormEvent } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebase';
import './parent-portal.css';

type ParentLink = { id: string; studentUid: string; studentName?: string; parentUid: string; parentEmail: string; status: string; scopes: string[] };
type ChildGrade = { id: string; subject?: string; title?: string; date?: string; mark?: number; total?: number; type?: string };
type ChildEvent = { id: string; title?: string; kind?: string; date?: string; time?: string; completed?: boolean };
type ChildAssignment = { id: string; title?: string; subject?: string; dueDate?: string; status?: string; criteria?: string[]; completedCriteria?: string[] };

const dateLabel = (value?: string) => {
  if (!value) return '—';
  const date = new Date(value + 'T12:00:00');
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('ar-JO', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
};

export default function ParentPortal({ userId }: { userId: string }) {
  const [links, setLinks] = useState<ParentLink[]>([]);
  const [selectedUid, setSelectedUid] = useState('');
  const [grades, setGrades] = useState<ChildGrade[]>([]);
  const [events, setEvents] = useState<ChildEvent[]>([]);
  const [assignments, setAssignments] = useState<ChildAssignment[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const linksQuery = query(collection(db, 'parentLinks'), where('parentUid', '==', userId));
    const unsub = onSnapshot(linksQuery, snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as ParentLink)
        .filter(item => item.status === 'active');
      setLinks(rows);
      setSelectedUid(current => rows.some(item => item.studentUid === current) ? current : (rows[0]?.studentUid || ''));
      setLoading(false);
      setError('');
    }, reason => {
      console.error('[EduTrack] Parent links load failed:', reason);
      setLoading(false);
      setError('تعذّر تحميل روابط المشاركة. تحقق من قواعد Firestore المنشورة.');
    });
    return () => unsub();
  }, [userId]);

  useEffect(() => {
    setGrades([]);
    setEvents([]);
    setAssignments([]);
    if (!selectedUid) return;

    // The active link is the source of truth for what this parent may see.
    // Never subscribe to a collection that is outside the granted scopes.
    const selectedLink = links.find(item => item.studentUid === selectedUid && item.status === 'active');
    const scopes = new Set(Array.isArray(selectedLink?.scopes) ? selectedLink.scopes : []);
    const unsubscribers: Array<() => void> = [];

    if (scopes.has('grades')) {
      unsubscribers.push(onSnapshot(
        collection(db, 'studentRecords', selectedUid, 'grades'),
        snapshot => setGrades(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as ChildGrade)),
        reason => { console.error('[EduTrack] Parent grades subscription failed:', reason); setError('تعذّر تحميل العلامات المصرح بمشاركتها.'); },
      ));
    }
    if (scopes.has('planner')) {
      unsubscribers.push(onSnapshot(
        collection(db, 'studentWorkspace', selectedUid, 'plannerEvents'),
        snapshot => setEvents(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as ChildEvent)),
        reason => { console.error('[EduTrack] Parent planner subscription failed:', reason); setError('تعذّر تحميل المواعيد المصرح بمشاركتها.'); },
      ));
    }
    if (scopes.has('assignments')) {
      unsubscribers.push(onSnapshot(
        collection(db, 'studentWorkspace', selectedUid, 'assignments'),
        snapshot => setAssignments(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as ChildAssignment)),
        reason => { console.error('[EduTrack] Parent assignments subscription failed:', reason); setError('تعذّر تحميل الواجبات المصرح بمشاركتها.'); },
      ));
    }
    return () => unsubscribers.forEach(unsubscribe => unsubscribe());
  }, [selectedUid, links]);

  async function acceptInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteCode.trim()) return;
    setAccepting(true); setError(''); setNotice('');
    try {
      const callable = httpsCallable<{ inviteCode: string }, { success: boolean; studentUid: string }>(
        getFunctions(db.app, 'us-central1'), 'acceptParentInvitation',
      );
      await callable({ inviteCode: inviteCode.trim() });
      setInviteCode('');
      setNotice('تم قبول الدعوة. أصبحت بيانات الطالب المرتبط متاحة وفق الصلاحيات المحددة.');
    } catch (reason) {
      console.error('[EduTrack] Accept parent invitation failed:', reason);
      setError('تعذّر قبول الدعوة. تحقق من الرمز والبريد المستخدم وصلاحية الدعوة، وتأكد من نشر Cloud Functions.');
    } finally { setAccepting(false); }
  }

  const selected = links.find(item => item.studentUid === selectedUid);
  const weighted = grades.reduce((totals, item) => {
    const mark = Number(item.mark); const total = Number(item.total);
    if (Number.isFinite(mark) && Number.isFinite(total) && mark >= 0 && total > 0 && mark <= total) {
      totals.mark += mark; totals.total += total; totals.count += 1;
    }
    return totals;
  }, { mark: 0, total: 0, count: 0 });

  return <section className="page-content parent-portal">
    <div className="page-intro"><span className="section-kicker">FAMILY ACADEMIC VIEW</span><h1>بوابة ولي الأمر</h1><p>عرض للبيانات التي وافق الطالب على مشاركتها. هذه البوابة للقراءة فقط.</p></div>
    {error && <div className="pp-feedback error" role="alert">{error}</div>}
    {notice && <div className="pp-feedback success" role="status">{notice}</div>}
    <form className="content-card pp-accept" onSubmit={acceptInvite}>
      <h3>قبول دعوة من الطالب</h3><p>أدخل رمز الدعوة الذي أرسله الطالب إلى بريدك الإلكتروني. يجب أن يكون بريد حسابك الحالي مطابقاً للبريد الذي استُهدفت به الدعوة.</p>
      <label>رمز الدعوة<input value={inviteCode} onChange={event => setInviteCode(event.target.value)} required maxLength={128} placeholder="الصق رمز الدعوة هنا" /></label>
      <button type="submit" className="primary-btn" disabled={accepting}>{accepting ? 'جارٍ التحقق...' : 'قبول الدعوة'}</button>
    </form>
    {loading ? <div className="content-card pp-empty">جارٍ تحميل روابط المشاركة...</div> : links.length === 0 ? <div className="content-card pp-empty">لا يوجد طالب مرتبط بهذا الحساب حالياً. لقبول مشاركة جديدة، أدخل رمز الدعوة الذي أرسله الطالب أعلاه.</div> : <>
      <div className="pp-child-grid">{links.map(link => <button type="button" key={link.id} className={'content-card pp-child-card ' + (selectedUid === link.studentUid ? 'selected' : '')} onClick={() => setSelectedUid(link.studentUid)}>
        <span className="pp-child-avatar">ET</span><span><b>{link.studentName || 'طالب EduTrack'}</b><small>حساب الطالب · {link.studentUid.slice(0, 8)}…</small></span><i>{selectedUid === link.studentUid ? 'محدد' : 'عرض'}</i>
      </button>)}</div>
      {selected && <div className="pp-dashboard">
        <div className="pp-metrics">
          {selected?.scopes?.includes('grades') && <article className="content-card"><span>المعدل المسجل</span><b>{weighted.total ? (weighted.mark / weighted.total * 100).toFixed(1) + '%' : '—'}</b><small>{weighted.count} تقييم</small></article>}
          {selected?.scopes?.includes('planner') && <article className="content-card"><span>المواعيد الدراسية</span><b>{events.length}</b><small>عناصر التقويم المشتركة</small></article>}
          {selected?.scopes?.includes('assignments') && <article className="content-card"><span>الواجبات</span><b>{assignments.length}</b><small>مهام BTEC المشتركة</small></article>}
        </div>
        <div className="pp-data-grid">
          {selected?.scopes?.includes('grades') && <div className="content-card pp-data-card"><h3>العلامات</h3>{!grades.length ? <p className="pp-empty-inline">لا توجد علامات مسجلة.</p> : <div className="pp-list">{grades.map(item => <div key={item.id}><span><b>{item.subject || 'مادة'}</b><small>{item.title || ''} · {dateLabel(item.date)}</small></span><strong>{Number(item.mark)} / {Number(item.total)}</strong></div>)}</div>}</div>}
          {selected?.scopes?.includes('planner') && <div className="content-card pp-data-card"><h3>التقويم الدراسي</h3>{!events.length ? <p className="pp-empty-inline">لا توجد مواعيد مشتركة.</p> : <div className="pp-list">{events.map(item => <div key={item.id}><span><b>{item.title || 'موعد'}</b><small>{dateLabel(item.date)} {item.time || ''}</small></span><strong>{item.completed ? 'مكتمل' : 'قادم'}</strong></div>)}</div>}</div>}
          {selected?.scopes?.includes('assignments') && <div className="content-card pp-data-card"><h3>واجبات BTEC</h3>{!assignments.length ? <p className="pp-empty-inline">لا توجد واجبات مشتركة.</p> : <div className="pp-list">{assignments.map(item => <div key={item.id}><span><b>{item.title || 'مهمة'}</b><small>{item.subject || ''} · {dateLabel(item.dueDate)}</small></span><strong>{item.status === 'completed' ? 'مكتمل' : 'قيد المتابعة'}</strong></div>)}</div>}</div>}
          {!selected?.scopes?.length && <p className="pp-empty-inline">لا توجد صلاحيات مشاركة فعالة لهذا الربط. اطلب من الطالب إرسال دعوة جديدة.</p>}
        </div>
        <p className="pp-readonly-note">الاطلاع فقط: لا تتيح هذه البوابة تعديل علامات الطالب أو مهامه أو بيانات حسابه. يستطيع الطالب إلغاء المشاركة من حسابه.</p>
      </div>}
    </>}
  </section>;
}
