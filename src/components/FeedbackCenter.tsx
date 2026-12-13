import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { collection, limit, onSnapshot, orderBy, query, Timestamp, updateDoc, doc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebase';
import './feedback-center.css';

type Category = 'bug' | 'suggestion' | 'experience' | 'other';
type ReportStatus = 'new' | 'in-progress' | 'resolved';
type FeedbackReport = {
  id: string;
  studentName: string;
  category: Category;
  rating: number;
  title: string;
  details: string;
  status: ReportStatus;
  createdAt?: Timestamp;
};
const functions = getFunctions(undefined, 'us-central1');
const submitFeedback = httpsCallable<
  { category: Category; rating: number; title: string; details: string },
  { id: string }
>(functions, 'submitStudentFeedback');
const unlockAdminCenter = httpsCallable<
  { password: string },
  { success: boolean }
>(functions, 'unlockFeedbackAdminCenter');
const lockAdminCenter = httpsCallable<Record<string, never>, { success: boolean }>(functions, 'lockFeedbackAdminCenter');

function errorMessage(error: unknown, fallback: string): string {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {};
  const code = typeof value.code === 'string' ? value.code.toLowerCase() : '';
  const message = typeof value.message === 'string' ? value.message : '';
  if (code.includes('not-found')) return 'خدمة إرسال الملاحظات غير منشورة على Firebase بعد. يجب نشر الدالة submitStudentFeedback.';
  if (code.includes('unauthenticated')) return 'انتهت جلسة الدخول. سجّل الخروج ثم ادخل إلى حسابك مجدداً.';
  if (code.includes('permission-denied')) return 'يجب توثيق بريدك الإلكتروني قبل إرسال الملاحظات.';
  if (code.includes('failed-precondition')) return message || 'بيانات حساب الطالب غير مكتملة. حدّث ملفك الشخصي ثم أعد المحاولة.';
  if (code.includes('invalid-argument')) return message || 'تحقق من نوع الملاحظة والتقييم والعنوان والتفاصيل.';
  if (code.includes('resource-exhausted')) return 'تم إيقاف المحاولات مؤقتاً. حاول بعد قليل.';
  if (code.includes('unavailable') || code.includes('network')) return 'تعذّر الاتصال بخدمة الإرسال. تحقق من الإنترنت وحاول مجدداً.';
  if (code.includes('internal') || code.includes('unknown')) return 'وصلت الملاحظة إلى خدمة EduTrack لكن الخادم لم يتمكن من حفظها. لم يتم تأكيد الإرسال؛ انتظر قليلاً ثم أعد المحاولة. إذا تكرر الخطأ، أرسل للإدارة وقت المحاولة ورمز الخطأ من سجل التطبيق.';
  return message && message !== 'internal' ? message : fallback;
}

export function StudentFeedbackPanel() {
  const [category, setCategory] = useState<Category>('experience');
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await submitFeedback({ category, rating, title: title.trim(), details: details.trim() });
      setNotice('تم إرسال ملاحظتك بنجاح. ستصل إلى إدارة المنصة مع اسمك.');
      setCategory('experience'); setRating(5); setTitle(''); setDetails('');
    } catch (reason) {
      console.error('[EduTrack] Student feedback submission failed:', reason);
      setError(errorMessage(reason, 'تعذّر إرسال الملاحظة. تحقق من البيانات وحاول مرة أخرى.'));
    } finally { setBusy(false); }
  }

  return (
    <section className="feedback-student-panel">
      <div className="feedback-panel-heading">
        <div><span className="feedback-kicker">صوتك يطوّر المنصة</span><h2>قيّم تجربتك وأبلغ عن مشكلة</h2><p>أرسل اقتراحاً أو بلاغاً عن عطل واجهك أثناء استخدام EduTrack.</p></div>
        <span className="feedback-heading-icon" aria-hidden="true">✦</span>
      </div>
      <form className="feedback-form" onSubmit={submit}>
        <div className="feedback-form-row">
          <label>نوع الملاحظة
            <select value={category} onChange={event => setCategory(event.target.value as Category)}>
              <option value="experience">تقييم تجربتي</option>
              <option value="bug">عطل أو مشكلة تقنية</option>
              <option value="suggestion">اقتراح تطوير</option>
              <option value="other">ملاحظة أخرى</option>
            </select>
          </label>
          <fieldset className="feedback-rating">
            <legend>تقييمك للمنصة</legend>
            <div role="group" aria-label="التقييم من نجمة إلى خمس نجوم">
              {[1,2,3,4,5].map(value => <button key={value} type="button" className={value <= rating ? 'selected' : ''} aria-label={`${value} من 5`} aria-pressed={rating === value} onClick={() => setRating(value)}>★</button>)}
              <small>{rating} / 5</small>
            </div>
          </fieldset>
        </div>
        <label>عنوان الملاحظة
          <input value={title} onChange={event => setTitle(event.target.value)} minLength={3} maxLength={100} placeholder="مثال: لا أستطيع فتح صفحة العلامات" required />
        </label>
        <label>التفاصيل
          <textarea value={details} onChange={event => setDetails(event.target.value)} minLength={10} maxLength={2000} rows={4} placeholder="اشرح ما حدث، وما الخطوات التي سبقت المشكلة..." required />
        </label>
        <div className="feedback-form-footer">
          <small>سيظهر اسمك لإدارة المنصة حتى تتمكن من متابعة المشكلة معك.</small>
          <button className="feedback-submit" type="submit" disabled={busy}>{busy ? 'جارٍ الإرسال…' : 'إرسال الملاحظة'} <span>←</span></button>
        </div>
        {notice && <p className="feedback-success" role="status">{notice}</p>}
        {error && <p className="feedback-error" role="alert">{error}</p>}
      </form>
    </section>
  );
}

const categoryLabels: Record<Category, string> = {
  bug: 'عطل تقني', suggestion: 'اقتراح تطوير', experience: 'تقييم تجربة', other: 'ملاحظة أخرى',
};
const statusLabels: Record<ReportStatus, string> = {
  new: 'جديد', 'in-progress': 'قيد المتابعة', resolved: 'تمت المعالجة',
};

export function AdminFeedbackCenter() {
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reports, setReports] = useState<FeedbackReport[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!unlocked) return;
    setLoading(true);
    const reportsQuery = query(collection(db, 'feedbackReports'), orderBy('createdAt', 'desc'), limit(100));
    const unsubscribe = onSnapshot(reportsQuery, snapshot => {
      setReports(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as FeedbackReport)));
      setLoading(false); setError('');
    }, reason => {
      setError(errorMessage(reason, 'تعذّر تحميل البلاغات. ربما انتهت جلسة المدير.'));
      setLoading(false); setUnlocked(false);
    });
    return unsubscribe;
  }, [unlocked]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      await unlockAdminCenter({ password });
      setUnlocked(true); setPassword('');
    } catch (reason) {
      setError(errorMessage(reason, 'تعذّر فتح مركز الملاحظات.'));
    } finally { setBusy(false); }
  }

  async function updateStatus(reportId: string, status: ReportStatus) {
    try {
      await updateDoc(doc(db, 'feedbackReports', reportId), {
        status,
        updatedAt: Timestamp.now(),
      });
    } catch (reason) {
      setError(errorMessage(reason, 'تعذّر تحديث حالة البلاغ.'));
    }
  }

  return (
    <section className="feedback-admin-panel">
      <div className="feedback-admin-heading"><div><span className="feedback-kicker">إدارة صوت الطلاب</span><h2>مركز التقييمات والأعطال</h2><p>مراجعة البلاغات والاقتراحات الواردة من الطلاب.</p></div><span className="feedback-admin-shield">⌑</span></div>
      {!unlocked ? (
        <form className="feedback-unlock-form" onSubmit={unlock}>
          <div><b>قسم محمي</b><small>يتطلب رمز المدير. تبقى الجلسة مفتوحة حتى تضغط «قفل المركز».</small></div>
          <label className="feedback-password-label"><span>رمز الدخول</span><input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" placeholder="أدخل رمز المدير" required /></label>
          <button className="feedback-submit" type="submit" disabled={busy}>{busy ? 'جارٍ التحقق…' : 'فتح المركز'}</button>
        </form>
      ) : (
        <div className="feedback-admin-content">
          <div className="feedback-admin-toolbar"><span>{reports.length} بلاغ / تقييم</span><button type="button" className="feedback-lock-button" onClick={() => { void (async () => { try { await lockAdminCenter({}); } catch (reason) { setError(errorMessage(reason, 'تعذّر قفل الجلسة على الخادم.')); return; } setUnlocked(false); setReports([]); setPassword(''); })(); }}>قفل المركز</button></div>
          {loading && <p className="feedback-muted">جارٍ تحميل الملاحظات…</p>}
          {!loading && reports.length === 0 && <div className="feedback-empty">لا توجد ملاحظات واردة حتى الآن.</div>}
          <div className="feedback-report-list">
            {reports.map(report => (
              <article className="feedback-report-card" key={report.id}>
                <div className="feedback-report-top"><span className="feedback-report-category">{categoryLabels[report.category] || 'ملاحظة'}</span><span className={`feedback-report-status status-${report.status}`}>{statusLabels[report.status] || 'جديد'}</span></div>
                <div className="feedback-report-student"><b>{report.studentName || 'طالب غير معروف'}</b><span>{report.createdAt?.toDate ? report.createdAt.toDate().toLocaleString('ar-JO') : 'وقت الإرسال غير متاح'}</span></div>
                <h3>{report.title}</h3>
                <p>{report.details}</p>
                <div className="feedback-report-bottom"><span className="feedback-report-stars">{'★'.repeat(Math.max(0, Math.min(5, report.rating)))}<small> {report.rating}/5</small></span><label>حالة البلاغ<select value={report.status} onChange={event => void updateStatus(report.id, event.target.value as ReportStatus)}><option value="new">جديد</option><option value="in-progress">قيد المتابعة</option><option value="resolved">تمت المعالجة</option></select></label></div>
              </article>
            ))}
          </div>
        </div>
      )}
      {error && <p className="feedback-error" role="alert">{error}</p>}
    </section>
  );
}
