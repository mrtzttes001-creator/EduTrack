import { useEffect, useState, type FormEvent, type CSSProperties } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { SCHOOL_ACADEMIC_GRADE_OPTIONS, BTEC_GRADE_OPTIONS, getGradeLabel } from '../academic-profile';
import { getLibrarySubjectNames, isLibrarySubjectAllowed, isValidLibraryTarget } from '../library-catalog';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory } from '../school-directory';
import './admin-content.css';
import './admin-shared-library.css';
import HoldToConfirmButton from './HoldToConfirmButton';

type SharedBook = {
  id: string;
  title: string;
  subject: string;
  grade: string;
  education_system: 'academic' | 'vocational_technical';
  teacher_id: string;
  teacher_name: string;
  description: string;
  file_size: number;
  published: boolean;
  created_at: string;
  updated_at: string;
};

type Draft = { title: string; subject: string; grade: string; educationSystem: 'academic' | 'vocational_technical'; teacherId: string; teacherName: string; description: string };
const EMPTY_DRAFT: Draft = { title: '', subject: 'اللغة العربية', grade: '11', educationSystem: 'academic', teacherId: '', teacherName: '', description: '' };
function gradeOptionsFor(system: Draft['educationSystem']) { return system === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS : BTEC_GRADE_OPTIONS; }
function displayBookGrade(grade: string) {
  if (grade === 'جميع الصفوف') return grade;
  if (grade === 'الحادي عشر') return getGradeLabel('11');
  const label = getGradeLabel(grade);
  return label === 'لم يحدد بعد' ? grade : label;
}
function educationSystemLabel(system: string) { return system === 'vocational_technical' ? 'المهني والتقني' : 'الأكاديمي'; }
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
function uploadSignedPdfWithProgress(
  path: string,
  token: string,
  file: File,
  onProgress: (percentage: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const encodedPath = path.split('/').map(segment => encodeURIComponent(segment)).join('/');
    const uploadUrl = SUPABASE_URL
      + '/storage/v1/object/upload/sign/student-library/'
      + encodedPath
      + '?token=' + encodeURIComponent(token);

    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('apikey', SUPABASE_KEY);
    xhr.setRequestHeader('Authorization', 'Bearer ' + SUPABASE_KEY);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(90, Math.round((event.loaded / event.total) * 90)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(90);
        resolve();
      } else {
        console.error('Supabase signed PDF upload failed.', xhr.status, xhr.responseText);
        reject(new Error('BOOK_UPLOAD_FAILED'));
      }
    };
    xhr.onerror = () => reject(new Error('BOOK_UPLOAD_NETWORK_ERROR'));
    xhr.onabort = () => reject(new Error('BOOK_UPLOAD_ABORTED'));
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    xhr.send(body);
  });
}

async function callSharedLibraryApi(action: string, payload: Record<string, unknown> = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  const token = await user.getIdToken();
  const response = await fetch(SUPABASE_URL + '/functions/v1/student-library-storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, ...payload }),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'LIBRARY_REQUEST_FAILED');
  return result;
}

function explainError(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  const messages: Record<string, string> = {
    AUTH_REQUIRED: 'انتهت جلسة الإدارة. سجّل الدخول مجدداً.',
    ADMIN_REQUIRED: 'هذا الإجراء متاح لحساب مدير المنصة فقط.',
    SUPABASE_STORAGE_NOT_CONFIGURED: 'إعدادات التخزين السحابي غير مكتملة.',
    BOOK_FILE_SIZE_INVALID: 'حجم الملف غير صالح. الحد الأقصى 50 ميغابايت.',
    BOOK_FILE_REQUIRED: 'اختر ملف PDF قبل الرفع.',
    BOOK_FILE_NOT_PDF: 'الملف المحدد ليس ملف PDF صالحاً.',
    INVALID_BOOK_TEACHER: 'اختر معلماً صالحاً من دليل المعلمين.',
    UPLOAD_URL_UNAVAILABLE: 'تعذّر تجهيز مساحة رفع الكتاب.',
    BOOK_UPLOAD_NOT_FOUND: 'لم يكتمل رفع ملف الكتاب إلى السحابة.',
    BOOK_UPLOAD_FAILED: 'فشل رفع ملف الكتاب إلى التخزين السحابي. أعد المحاولة.',
    BOOK_UPLOAD_NETWORK_ERROR: 'انقطع الاتصال أثناء رفع الكتاب. تحقق من الإنترنت ثم أعد المحاولة.',
    BOOK_UPLOAD_ABORTED: 'تم إيقاف رفع الكتاب قبل اكتماله.',
    BOOK_METADATA_SAVE_FAILED: 'رُفع الملف لكن تعذّر حفظ بياناته. حاول مرة أخرى.',
    STORAGE_DAILY_LIMIT_EXCEEDED: 'تم بلوغ حد العمليات اليومي. حاول غداً.',
  };
  return messages[code] || 'تعذّر إكمال العملية. تحقق من الاتصال ثم أعد المحاولة.';
}

export default function AdminSharedLibrary() {
  const [books, setBooks] = useState<SharedBook[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [file, setFile] = useState<File | null>(null);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStatus, setUploadStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [directory, setDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const subjectId = directory.subjects.find(subject => subject.name === draft.subject)?.id || '';
  const availableTeachers = subjectId ? directory.teachers.filter(teacher => teacher.subjectId === subjectId) : [];
  const gradeOptions = gradeOptionsFor(draft.educationSystem);
  const librarySubjects = getLibrarySubjectNames(draft.educationSystem, draft.grade);

  useEffect(() => {
    const directoryRef = doc(db, 'schoolDirectory', 'main');
    return onSnapshot(directoryRef, snapshot => {
      setDirectory(snapshot.exists() ? normalizeSchoolDirectory(snapshot.data()) : DEFAULT_SCHOOL_DIRECTORY);
      setDirectoryLoading(false);
    }, reason => {
      console.error('EduTrack book teacher directory listener failed:', reason);
      setDirectoryLoading(false);
      setError('تعذّر تحميل قائمة المعلمين. تحقق من الاتصال ثم أعد تحميل الصفحة.');
    });
  }, []);

  async function loadBooks() {
    try {
      const result = await callSharedLibraryApi('admin-list');
      setBooks(Array.isArray(result.books) ? result.books as SharedBook[] : []);
      setError('');
    } catch (reason) {
      setError(explainError(reason));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadBooks(); }, []);

  function resetForm() {
    setDraft(EMPTY_DRAFT);
    setFile(null);
    setEditingId('');
    const input = document.getElementById('shared-library-pdf') as HTMLInputElement | null;
    if (input) input.value = '';
  }

  function editBook(book: SharedBook) {
    setUploadProgress(null);
    setUploadStatus('');
    setEditingId(book.id);
    setDraft({ title: book.title, subject: book.subject, grade: book.grade === 'الحادي عشر' ? '11' : book.grade, educationSystem: book.education_system === 'vocational_technical' ? 'vocational_technical' : 'academic', teacherId: book.teacher_id || '', teacherName: book.teacher_name || '', description: book.description || '' });
    setFile(null);
    setNotice('عدّل البيانات ثم احفظ. لن تحتاج إلى رفع الملف مرة أخرى.');
    setError('');
  }

  async function saveBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.title.trim() || !draft.subject.trim() || !draft.grade.trim()) {
      setError('أدخل اسم الكتاب والمادة والصف.'); return;
    }
    if (!isValidLibraryTarget(draft.educationSystem, draft.grade)) {
      setError('اختر صفاً صالحاً ضمن النظام الدراسي المحدد.'); return;
    }
    if (!isLibrarySubjectAllowed(draft.educationSystem, draft.grade, draft.subject)) {
      setError('المادة المختارة لا تتبع هذا الصف أو النظام الدراسي.'); return;
    }
    if (Boolean(draft.teacherId.trim()) !== Boolean(draft.teacherName.trim())) {
      setError('بيانات المعلم غير مكتملة. امسح اختيار المعلم أو اختره من القائمة.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    setUploadProgress(null); setUploadStatus('');
    try {
      if (editingId) {
        await callSharedLibraryApi('update-shared-book', {
          bookId: editingId, ...draft, published: books.find(book => book.id === editingId)?.published ?? false,
        });
        setNotice('تم حفظ بيانات الكتاب.');
      } else {
        if (!file) throw new Error('BOOK_FILE_REQUIRED');
        if (file.size < 8 || file.size > MAX_PDF_BYTES) throw new Error('BOOK_FILE_SIZE_INVALID');
        const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
        if (!header.includes('%PDF-')) throw new Error('BOOK_FILE_NOT_PDF');
        const bookId = crypto.randomUUID().replace(/-/g, '');
        const upload = await callSharedLibraryApi('create-shared-upload-url', {
          bookId, ...draft, fileSize: file.size,
        });
        const path = typeof upload.path === 'string' ? upload.path : '';
        const token = typeof upload.token === 'string' ? upload.token : '';
        if (!path || !token || path !== 'shared/' + bookId + '.pdf') throw new Error('UPLOAD_URL_UNAVAILABLE');
        setUploadProgress(0);
        setUploadStatus('جارٍ رفع ملف الكتاب إلى السحابة...');
        await uploadSignedPdfWithProgress(path, token, file, percentage => setUploadProgress(percentage));
        setUploadProgress(95);
        setUploadStatus('اكتمل رفع الملف، جارٍ اعتماد الكتاب ونشره للطلاب...');
        try {
          await callSharedLibraryApi('publish-shared-book', { bookId, ...draft, fileSize: file.size });
        } catch (publishError) {
          await callSharedLibraryApi('delete-shared-book', { bookId }).catch(() => undefined);
          throw publishError;
        }
        setUploadProgress(100);
        setUploadStatus('اكتمل رفع الكتاب ونشره لجميع الطلاب بنجاح.');
        setNotice('تم رفع الكتاب ونشره في مكتبة جميع الطلاب.');
      }
      resetForm();
      await loadBooks();
    } catch (reason) {
      if (uploadProgress !== null) setUploadStatus('توقف الإجراء قبل اكتمال النشر.');
      setError(explainError(reason));
    } finally {
      setSaving(false);
    }
  }

  async function setPublished(book: SharedBook, published: boolean) {
    setUploadProgress(null); setUploadStatus('');
    setSaving(true); setError(''); setNotice('');
    try {
      await callSharedLibraryApi('update-shared-book', {
        bookId: book.id, title: book.title, subject: book.subject, grade: book.grade === 'الحادي عشر' ? '11' : book.grade,
        educationSystem: book.education_system || 'academic', teacherId: book.teacher_id || '', teacherName: book.teacher_name || '',
        description: book.description || '', published,
      });
      setNotice(published ? 'تم نشر الكتاب لجميع الطلاب.' : 'تم إخفاء الكتاب عن الطلاب.');
      await loadBooks();
    } catch (reason) { setError(explainError(reason)); }
    finally { setSaving(false); }
  }

  async function removeBook(book: SharedBook) {
    setUploadProgress(null); setUploadStatus('');
    setSaving(true); setError(''); setNotice('');
    try {
      await callSharedLibraryApi('delete-shared-book', { bookId: book.id });
      if (editingId === book.id) resetForm();
      setNotice('تم حذف الكتاب وملفه السحابي.');
      await loadBooks();
    } catch (reason) { setError(explainError(reason)); }
    finally { setSaving(false); }
  }

  return (
    <section className="page-content admin-content-page admin-shared-library">
      <div className="page-intro">
        <span className="section-kicker">EDUTRACK · SHARED DIGITAL LIBRARY</span>
        <h1>إدارة المكتبة المدرسية</h1>
        <p>ارفع ملف PDF مرة واحدة، ثم انشره لجميع الطلاب. تبقى النسخة الأصلية في التخزين السحابي ولا تُنسخ إلى حساب كل طالب.</p>
      </div>
      <div className="ac-overview ac-overview-two">
        <div><span>إجمالي الكتب</span><b>{books.length}</b></div>
        <div><span>الكتب المنشورة للطلاب</span><b>{books.filter(book => book.published).length}</b></div>
      </div>
      <div className="content-card ac-editor">
        <div className="card-heading">
          <div><span className="section-kicker">SHARED BOOK UPLOAD</span><h3>{editingId ? 'تعديل بيانات الكتاب' : 'رفع كتاب جديد إلى السحابة'}</h3></div>
          {editingId && <button type="button" className="outline-btn" onClick={resetForm}>إلغاء التعديل</button>}
        </div>
        <form onSubmit={saveBook}>
          <div className="ac-form-grid">
            <label>اسم الكتاب<input required maxLength={180} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="مثال: كتاب اللغة العربية" /></label>
            <label>المادة<select required value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value, teacherId: '', teacherName: '' })}>{librarySubjects.map(subject => <option key={subject} value={subject}>{subject}</option>)}</select></label>
            <label>النظام الدراسي<select required value={draft.educationSystem} onChange={e => { const system = e.target.value as Draft['educationSystem']; const grade = system === 'academic' ? '11' : '10'; const subject = getLibrarySubjectNames(system, grade)[0] || ''; setDraft({ ...draft, educationSystem: system, grade, subject, teacherId: '', teacherName: '' }); }}><option value="academic">المسار الأكاديمي</option><option value="vocational_technical">المسار المهني والتقني (BTEC)</option></select></label>
            <label>الصف الدراسي<select required value={draft.grade} onChange={e => { const grade = e.target.value; const subjects = getLibrarySubjectNames(draft.educationSystem, grade); const subject = subjects.includes(draft.subject) ? draft.subject : subjects[0] || ''; setDraft({ ...draft, grade, subject, teacherId: '', teacherName: '' }); }}>{gradeOptions.map(option => <option key={option.value} value={option.value}>{getGradeLabel(option.value)}</option>)}</select></label>
            <label>المعلم (اختياري)<select disabled={directoryLoading} value={draft.teacherId} onChange={e => { const teacher = availableTeachers.find(item => item.id === e.target.value); setDraft({ ...draft, teacherId: teacher?.id || '', teacherName: teacher?.name || '' }); }}><option value="">بدون ربط بمعلم</option>{draft.teacherId && !availableTeachers.some(item => item.id === draft.teacherId) && <option value={draft.teacherId}>{draft.teacherName || 'معلم محفوظ سابقاً'}</option>}{availableTeachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select>{!directoryLoading && !availableTeachers.length && <small>يمكن نشر الكتاب دون ربطه بمعلم.</small>}</label>
            <label className="ac-wide">وصف مختصر (اختياري)<textarea rows={3} maxLength={500} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="معلومات إضافية تظهر للطلاب..." /></label>
            {!editingId && <label className="ac-wide">ملف الكتاب PDF<input id="shared-library-pdf" required type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0] || null)} /></label>}
          </div>
          <small className="muted-date">PDF فقط · الحد الأقصى 50 ميغابايت · الرفع والنشر متاحان لحساب المدير فقط.</small>
          {error && <p className="admin-error" role="alert">{error}</p>}
          {notice && <p className="admin-notice" role="status">{notice}</p>}
          {uploadProgress !== null && (
            <div className={`ac-upload-progress${uploadProgress === 100 ? ' is-complete' : ''}`} role="status" aria-live="polite">
              <div className="ac-upload-progress-head">
                <div className="ac-upload-progress-copy">
                  <b>{uploadStatus}</b>
                  <small>{uploadProgress === 100 ? 'أصبح الكتاب متاحًا في مكتبة الطلاب.' : 'تقدّم رفع الكتاب واعتماده'}</small>
                </div>
                <strong>{uploadProgress}%</strong>
              </div>
              <div
                className="ac-upload-progress-track"
                role="progressbar"
                aria-label="نسبة رفع الكتاب ونشره"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={uploadProgress}
              >
                <span style={{ width: uploadProgress + '%' }} />
              </div>
            </div>
          )}
          <div className="ac-form-actions">
            <button
              type="submit"
              className={`primary-btn et-progress-button${saving ? ' is-progress' : ''}`}
              disabled={saving}
              aria-busy={saving}
              style={saving && uploadProgress !== null ? { '--et-progress': uploadProgress + '%' } as CSSProperties : undefined}
            >
              {saving ? 'جارٍ التنفيذ · ' + (uploadProgress ?? 0) + '%' : editingId ? 'حفظ التعديلات' : 'رفع ونشر لجميع الطلاب'}
            </button>
          </div>
        </form>
      </div>
      <div className="content-card ac-list-card">
        <div className="card-heading"><div><span className="section-kicker">SCHOOL CATALOG</span><h3>الكتب المرفوعة</h3></div><span className="record-count">{books.length}</span></div>
        {loading ? <div className="admin-empty">جارٍ تحميل الكتب...</div>
          : !books.length ? <div className="admin-empty">لم تُرفع كتب مشتركة بعد.</div>
          : <div className="ac-saved-list">{books.map(book => (
            <article className="ac-saved-item" key={book.id}>
              <div className="ac-saved-copy">
                <span>{book.subject} · {displayBookGrade(book.grade)} · {educationSystemLabel(book.education_system || 'academic')}</span><b>{book.title}</b>
                <small>المعلم: {book.teacher_name || 'غير محدد'}</small>
                {book.description && <small>{book.description}</small>}
                <small>{book.published ? 'منشور لجميع الطلاب' : 'مخفي عن الطلاب'} · {(Number(book.file_size) / (1024 * 1024)).toFixed(1)} MB</small>
              </div>
              <div className="ac-row-actions">
                <button type="button" className="outline-btn" disabled={saving} onClick={() => editBook(book)}>تعديل</button>
                <button type="button" className="outline-btn" disabled={saving} onClick={() => void setPublished(book, !book.published)}>{book.published ? 'إخفاء' : 'نشر'}</button>
                <HoldToConfirmButton className="delete-btn hold-to-confirm" disabled={saving} label="اضغط مطولاً للحذف" onConfirm={() => void removeBook(book)} />
              </div>
            </article>
          ))}</div>}
      </div>
    </section>
  );
}
