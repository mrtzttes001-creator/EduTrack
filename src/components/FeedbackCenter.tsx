import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { auth } from '../firebase';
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
  createdAt?: string;
};

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

async function callSupabaseFeedback(payload: Record<string, unknown>) {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('إعدادات خدمة الملاحظات غير مكتملة. لم يتم إرسال البيانات.');
  }
  const user = auth.currentUser;
  if (!user) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً.');
  const token = await user.getIdToken();
  const response = await fetch(supabaseUrl + '/functions/v1/feedback', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey,
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof result.error === 'string' ? result.error : 'SUPABASE_REQUEST_FAILED';
    const messages: Record<string, string> = {
      AUTHENTICATION_FAILED: 'تعذّر التحقق من جلسة الدخول. سجّل الخروج ثم ادخل مجدداً.',
      MANAGER_ONLY: 'هذا القسم مخصص لمدير المنصة.',
      FEEDBACK_SAVE_FAILED: 'تعذّر حفظ الملاحظة في قاعدة البيانات. لم يتم تأكيد الإرسال.',
      FEEDBACK_LIST_FAILED: 'تعذّر تحميل الملاحظات من قاعدة البيانات.',
      FEEDBACK_UPDATE_FAILED: 'تعذّر تحديث حالة الملاحظة.',
      RATE_LIMIT_EXCEEDED: 'وصلت إلى الحد اليومي لإرسال الملاحظات (10 ملاحظات). حاول غداً.',
      FEEDBACK_RATE_CHECK_FAILED: 'تعذّر التحقق من حد الإرسال اليومي. حاول لاحقاً.',
      REPORT_NOT_FOUND: 'لم تعد الملاحظة موجودة أو تم حذفها.',
      SUPABASE_SERVER_CONFIG_MISSING: 'لم يكتمل إعداد خادم Supabase بعد.',
    };
    throw new Error(messages[code] || 'تعذّر تنفيذ العملية (' + code + ').');
  }
  return result;
}

function errorMessage(error: unknown, fallback: string): string {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {};
  const message = typeof value.message === 'string' ? value.message : '';
  if (message) return message;
  return fallback;
}

type FeedbackMode = 'rating' | 'note';

export function StudentFeedbackPanel() {
  const [mode, setMode] = useState<FeedbackMode>('rating');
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
      const standaloneNote = mode === 'note';
      const payload = {
        category: standaloneNote ? 'other' : category,
        rating: standaloneNote ? 0 : rating,
        title: title.trim() || 'ملاحظة مستقلة',
        details: details.trim(),
      };
      await callSupabaseFeedback({ action: 'submit', ...payload });
      setNotice(standaloneNote
        ? 'تم إرسال ملاحظتك المستقلة بنجاح إلى إدارة المنصة.'
        : 'تم إرسال ملاحظتك بنجاح. ستصل إلى إدارة المنصة مع اسمك.');
      setCategory('experience'); setRating(5); setTitle(''); setDetails('');
    } catch (reason) {
      console.error('[EduTrack] Student feedback submission failed:', reason);
      setError(errorMessage(reason, 'تعذّر إرسال الملاحظة. تحقق من البيانات وحاول مرة أخرى.'));
    } finally { setBusy(false); }
  }

  function changeMode(nextMode: FeedbackMode) {
    if (busy) return;
    setMode(nextMode);
    setError('');
    setNotice('');
    setTitle('');
    setDetails('');
  }

  return (
    <section className="feedback-student-panel">
      <div className="feedback-panel-heading">
        <div><span className="feedback-kicker">صوتك يطوّر المنصة</span><h2>شاركنا رأيك أو أضف ملاحظة</h2><p>يمكنك إرسال تقييم أو بلاغ، أو كتابة ملاحظة مستقلة دون تقييم نجوم.</p></div>
        <span className="feedback-heading-icon" aria-hidden="true">✦</span>
      </div>
      <div className="feedback-mode-switch" role="group" aria-label="اختر نوع المشاركة">
        <button type="button" className={mode === 'rating' ? 'active' : ''} aria-pressed={mode === 'rating'} onClick={() => changeMode('rating')}>تقييم أو بلاغ</button>
        <button type="button" className={mode === 'note' ? 'active' : ''} aria-pressed={mode === 'note'} onClick={() => changeMode('note')}>إضافة ملاحظة مستقلة</button>
      </div>
      {mode === 'note' && <div className="feedback-note-hint">اكتب ملاحظتك مباشرة. هذا الخيار لا يتطلب اختيار نوع بلاغ أو تقييم المنصة بالنجوم.</div>}
      <form className="feedback-form" onSubmit={submit}>
        {mode === 'rating' && <div className="feedback-form-row">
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
              {[1,2,3,4,5].map(value => <button key={value} type="button" className={value <= rating ? 'selected' : ''} aria-label={String(value) + ' من 5'} aria-pressed={rating === value} onClick={() => setRating(value)}>★</button>)}
              <small>{rating} / 5</small>
            </div>
          </fieldset>
        </div>}
        <label>{mode === 'note' ? 'عنوان الملاحظة (اختياري)' : 'عنوان الملاحظة'}
          <input value={title} onChange={event => setTitle(event.target.value)} minLength={mode === 'rating' ? 3 : undefined} maxLength={100} placeholder={mode === 'note' ? 'يمكنك ترك العنوان فارغاً' : 'مثال: لا أستطيع فتح صفحة العلامات'} required={mode === 'rating'} />
        </label>
        <label>{mode === 'note' ? 'نص الملاحظة' : 'التفاصيل'}
          <textarea value={details} onChange={event => setDetails(event.target.value)} minLength={10} maxLength={2000} rows={5} placeholder={mode === 'note' ? 'اكتب الملاحظة التي تريد إيصالها إلى إدارة المنصة...' : 'اشرح ما حدث، وما الخطوات التي سبقت المشكلة...'} required />
        </label>
        <div className="feedback-form-footer">
          <small>سيظهر اسمك لإدارة المنصة حتى تتمكن من متابعة ما ترسله.</small>
          <button className="feedback-submit" type="submit" disabled={busy}>{busy ? 'جارٍ الإرسال…' : mode === 'note' ? 'إرسال الملاحظة' : 'إرسال التقييم أو البلاغ'} <span>←</span></button>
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

function formatCreatedAt(value?: string): string {
  if (!value) return 'وقت الإرسال غير متاح';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'وقت الإرسال غير متاح' : date.toLocaleString('ar-JO');
}

export function AdminFeedbackCenter() {
  const [reports, setReports] = useState<FeedbackReport[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    callSupabaseFeedback({ action: 'list' }).then(result => {
      if (!active) return;
      setReports(Array.isArray(result.reports) ? result.reports as FeedbackReport[] : []);
      setError('');
    }).catch(reason => {
      if (!active) return;
      console.error('[EduTrack] Could not load Supabase feedback reports:', reason);
      setError(errorMessage(reason, 'تعذّر تحميل الملاحظات. تأكد من الدخول بحساب المدير المعتمد.'));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function updateStatus(reportId: string, status: ReportStatus) {
    try {
      await callSupabaseFeedback({ action: 'update-status', reportId, status });
      setReports(current => current.map(report => report.id === reportId ? { ...report, status } : report));
    } catch (reason) {
      setError(errorMessage(reason, 'تعذّر تحديث حالة البلاغ.'));
    }
  }

  return (
    <section className="feedback-admin-panel">
      <div className="feedback-admin-heading"><div><span className="feedback-kicker">إدارة صوت الطلاب</span><h2>مركز التقييمات والأعطال</h2><p>مراجعة البلاغات والاقتراحات الواردة من الطلاب.</p></div><span className="feedback-admin-shield">⌑</span></div>
      <div className="feedback-admin-content">
        <div className="feedback-admin-toolbar"><span>{reports.length} بلاغ / تقييم</span></div>
        {loading && <p className="feedback-muted">جارٍ تحميل الملاحظات…</p>}
        {!loading && reports.length === 0 && !error && <div className="feedback-empty">لا توجد ملاحظات واردة حتى الآن.</div>}
        <div className="feedback-report-list">
          {reports.map(report => (
            <article className="feedback-report-card" key={report.id}>
              <div className="feedback-report-top"><span className="feedback-report-category">{report.rating === 0 ? 'ملاحظة مستقلة' : categoryLabels[report.category] || 'ملاحظة'}</span><span className={`feedback-report-status status-${report.status}`}>{statusLabels[report.status] || 'جديد'}</span></div>
              <div className="feedback-report-student"><b>{report.studentName || 'طالب غير معروف'}</b><span>{formatCreatedAt(report.createdAt)}</span></div>
              <h3>{report.title}</h3>
              <p>{report.details}</p>
              <div className="feedback-report-bottom">{report.rating > 0 ? <span className="feedback-report-stars">{'★'.repeat(Math.max(0, Math.min(5, report.rating)))}<small> {report.rating}/5</small></span> : <span className="feedback-no-rating">أُرسلت دون تقييم</span>}<label>حالة البلاغ<select value={report.status} onChange={event => void updateStatus(report.id, event.target.value as ReportStatus)}><option value="new">جديد</option><option value="in-progress">قيد المتابعة</option><option value="resolved">تمت المعالجة</option></select></label></div>
            </article>
          ))}
        </div>
      </div>
      {error && <p className="feedback-error" role="alert">{error}</p>}
    </section>
  );
}
