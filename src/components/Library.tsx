import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

type Book = {
  id: string;
  subject: string;
  title: string;
  url: string;
  description?: string;
  version?: string;
  sizeLabel?: string;
  source?: 'minhaji' | 'nccd';
  viewMode?: 'pdf' | 'page';
  pageUrl?: string;
};
type OfflineBook = { id: string; title: string; subject: string; blob: Blob; savedAt: number };
const subjects = [{"name":"اللغة العربية","icon":"ع"},{"name":"التربية الإسلامية","icon":"إس"},{"name":"تاريخ الأردن","icon":"ت"},{"name":"اللغة الإنجليزية","icon":"EN"}]

const DB_NAME = 'EduTrackBooks';
const STORE_NAME = 'offlineBooks';

function openBookDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function getOfflineBooks(): Promise<OfflineBook[]> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
    request.onsuccess = () => { resolve(request.result as OfflineBook[]); db.close(); };
    request.onerror = () => { reject(request.error); db.close(); };
  });
}
async function saveOfflineBook(book: OfflineBook): Promise<void> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(book);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function deleteOfflineBook(id: string): Promise<void> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

function PdfReader({ src, title }: { src: string; title: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setDocument(null);
    setPage(1);
    const task = pdfjsLib.getDocument({ url: src, rangeChunkSize: 65536, disableAutoFetch: false, disableStream: false, useWorkerFetch: true });
    task.promise.then((pdf: any) => {
      if (!active) { void pdf.destroy(); return; }
      setDocument(pdf);
      setLoading(false);
    }).catch((reason: unknown) => {
      console.error('PDF.js textbook reader failed:', reason);
      if (active) {
        setError('تعذّر جلب صفحات الكتاب من المصدر. قد يمنع الموقع القراءة المباشرة؛ استخدم تنزيل الكتاب أو افتح مصدره الخارجي.');
        setLoading(false);
      }
    });
    return () => { active = false; void task.destroy(); };
  }, [src]);

  useEffect(() => {
    let active = true;
    async function renderPage() {
      if (!document || !canvasRef.current) return;
      try {
        const pdfPage = await document.getPage(page);
        if (!active || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = Math.min((canvas.parentElement?.clientWidth || 720) / base.width, 1.6);
        const viewport = pdfPage.getViewport({ scale: Math.max(scale, 0.5) });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = Math.floor(viewport.width) + 'px';
        canvas.style.height = Math.floor(viewport.height) + 'px';
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        await pdfPage.render({ canvasContext: context, viewport }).promise;
      } catch (reason) {
        console.error('PDF page rendering failed:', reason);
        if (active) setError('تعذّر رسم هذه الصفحة. جرّب تنزيل الكتاب ثم قراءته دون إنترنت.');
      }
    }
    void renderPage();
    return () => { active = false; };
  }, [document, page]);

  return <div className="pdfjs-reader">
    {loading && <p className="library-message">جارٍ تحميل صفحات {title}…</p>}
    {error && <div className="library-message" role="alert">{error}</div>}
    {document && <div className="pdfjs-toolbar">
      <button className="outline-btn" disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>السابق</button>
      <span>صفحة {page} من {document.numPages}</span>
      <button className="outline-btn" disabled={page >= document.numPages} onClick={() => setPage(value => Math.min(document.numPages, value + 1))}>التالي</button>
    </div>}
    <div className="pdfjs-page"><canvas ref={canvasRef} aria-label={'صفحة ' + page + ' من ' + title} /></div>
  </div>;
}

export default function Library() {
  const [catalog, setCatalog] = useState<Book[]>([]);
  const [offline, setOffline] = useState<OfflineBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [opened, setOpened] = useState<{ title: string; url: string; source?: 'minhaji' | 'nccd'; originalUrl?: string; pageUrl?: string; view: 'pdf' | 'external' } | null>(null);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${import.meta.env.BASE_URL}books/catalog.json`, { cache: 'no-store' }).then(async r => {
        if (!r.ok) throw new Error('catalog unavailable');
        const data = await r.json();
        return Array.isArray(data.books) ? data.books as Book[] : [];
      }),
      getOfflineBooks(),
    ]).then(([books, saved]) => {
      if (!active) return;
      setCatalog(books);
      setOffline(saved);
      setLoading(false);
    }).catch(error => {
      console.error('EduTrack book catalog load failed:', error);
      if (active) {
        setMessage('تعذّر تحميل فهرس الكتب. تحقق من اتصال الإنترنت ثم أعد المحاولة.');
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, []);

  async function refreshOffline() {
    setOffline(await getOfflineBooks());
  }

  async function openBook(book: Book) {
    const saved = offline.find(item => item.id === book.id);
    if (saved) {
      const url = URL.createObjectURL(saved.blob);
      setOpened({ title: book.title, url, source: book.source, view: 'pdf' });
      return;
    }
    if (!navigator.onLine) {
      setMessage('هذا الكتاب غير محمّل على جهازك. اتصل بالإنترنت لتحميله أولاً.');
      return;
    }
    if (book.viewMode === 'page') {
      setOpened({ title: book.title, url: book.url, source: book.source, view: 'external' });
      return;
    }
    setOpened({ title: book.title, url: book.url, source: book.source, originalUrl: book.url, pageUrl: book.pageUrl, view: 'pdf' });
  }

  async function downloadBook(book: Book) {
    if (!navigator.onLine) {
      setMessage('يلزم الاتصال بالإنترنت لتنزيل الكتاب لأول مرة.');
      return;
    }
    setBusy(book.id);
    setProgress(0);
    setMessage('');
    try {
      const response = await fetch(book.url);
      if (!response.ok) throw new Error('book download failed');
      const blob = await response.blob();
      if (blob.type && blob.type !== 'application/pdf' && !book.url.toLowerCase().endsWith('.pdf')) {
        throw new Error('not a PDF');
      }
      await saveOfflineBook({ id: book.id, title: book.title, subject: book.subject, blob, savedAt: Date.now() });
      setProgress(100);
      await refreshOffline();
      setMessage('تم تنزيل الكتاب وحفظه على هذا الجهاز. يمكنك قراءته دون إنترنت.');
    } catch (error) {
      console.error('EduTrack offline book download failed:', error);
      setMessage('تعذّر تنزيل الكتاب. قد يكون الرابط غير متاح أو يمنع التحميل المباشر.');
    } finally {
      setBusy('');
      setTimeout(() => setProgress(0), 700);
    }
  }

  async function removeOffline(book: Book) {
    await deleteOfflineBook(book.id);
    await refreshOffline();
    if (opened?.title === book.title) setOpened(null);
    setMessage('حُذفت النسخة المحمّلة من هذا الجهاز فقط. يبقى الكتاب متاحاً عبر الإنترنت.');
  }

  const shownSubjects = selectedSubject ? subjects.filter(s => s.name === selectedSubject) : subjects;

  return <section className="page-content library-page">
    <div className="page-intro"><span className="section-kicker">EDUTRACK DIGITAL LIBRARY</span><h1>المكتبة المدرسية</h1><p>كتب المواد المشتركة للصف الحادي عشر من كتب المسار الأكاديمي، للفصل الدراسي الأول فقط، إصدار 2026. لا يغيّر ذلك مسار EduTrack المهني BTEC.</p></div>
    <div className="library-private-note">☁️ الكتب الرئيسية تُستضاف مركزياً؛ لا تُستهلك مساحة جهازك إلا عند اختيار التنزيل دون إنترنت.</div>
    {selectedSubject && <button className="outline-btn" onClick={() => setSelectedSubject(null)}>← جميع المواد</button>}
    <div className="book-grid">{shownSubjects.map(subject => {
      const books = catalog.filter(book => book.subject === subject.name);
      return <article className="content-card book-card library-subject-card" key={subject.name}>
        <div className="book-cover"><span>{subject.icon}</span><i>GRADE 11</i></div>
        <div className="book-info"><h3>{subject.name}</h3>
          <p>{books.length ? `${books.length} كتاب متاح` : 'سيتم إضافة الكتب الرئيسية لهذه المادة قريباً.'}</p>
          <span className="file-status">{books.length ? 'المكتبة المركزية' : 'لا توجد كتب منشورة بعد'}</span>
          <div className="book-actions">
            <button className="primary-btn book-action" disabled={!books.length} onClick={() => setSelectedSubject(subject.name)}>عرض كتب المادة</button>
          </div>
        </div>
      </article>;
    })}</div>
    {selectedSubject && <div className="library-book-list">
      <div className="section-heading"><div><span className="section-kicker">SUBJECT BOOKS</span><h2>{selectedSubject}</h2></div></div>
      {catalog.filter(book => book.subject === selectedSubject).map(book => {
        const isSaved = offline.some(item => item.id === book.id);
        const isBusy = busy === book.id;
        return <article className="content-card library-book-row" key={book.id}>
          <div className="library-book-meta"><div className="library-pdf-icon">PDF</div><div><h3>{book.title}</h3><p>{book.description || 'الكتاب المدرسي الرئيسي'}</p><small>{book.sizeLabel || 'ملف PDF'}{book.version ? ` · الإصدار ${book.version}` : ''}</small></div></div>
          <div className="book-actions">
            <button className="primary-btn book-action" onClick={() => void openBook(book)}>فتح وقراءة</button>
            {(book.source === 'minhaji' || book.source === 'nccd') ? <span className="file-status">قراءة داخل EduTrack · الكتاب الرسمي 2026–2027 · يتطلب الإنترنت</span> : isSaved
              ? <button className="outline-btn book-action" onClick={() => void removeOffline(book)}>محفوظ دون إنترنت · حذف النسخة</button>
              : <button className="outline-btn book-action" disabled={!!busy} onClick={() => void downloadBook(book)}>{isBusy ? `جارٍ التنزيل ${progress}%` : 'تنزيل للقراءة دون إنترنت'}</button>}
          </div>
        </article>;
      })}
    </div>}
    {loading && <p className="library-message">جارٍ تحميل فهرس الكتب…</p>}
    {message && <p className="library-message" role="status">{message}</p>}
    {opened && <div className="pdf-viewer-overlay" role="dialog" aria-modal="true" aria-label={opened.title}>
      <div className="pdf-viewer-panel"><div className="pdf-viewer-head"><div><b>{opened.title}</b><small>{opened.source === 'minhaji' ? 'منهاجي · كتاب الطالب' : opened.source === 'nccd' ? 'المركز الوطني لتطوير المناهج' : 'عارض الكتب داخل EduTrack'}</small></div><div className="pdf-viewer-tools">
          {opened.pageUrl && opened.view === 'pdf' && <button className="outline-btn" onClick={() => setOpened({ ...opened, url: opened.pageUrl!, view: 'page' })}>عرض صفحة الكتاب</button>}
          {opened.originalUrl && opened.view === 'page' && <button className="outline-btn" onClick={() => setOpened({ ...opened, url: `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(opened.originalUrl!)}`, view: 'pdf' })}>العودة إلى معاينة PDF</button>}
          <button className="outline-btn" onClick={() => { if (opened.url.startsWith('blob:')) URL.revokeObjectURL(opened.url); setOpened(null); }}>إغلاق ✕</button></div></div>
        {opened.view === "pdf" ? <PdfReader src={opened.url} title={opened.title} /> : <div className="library-source-fallback">
          <p>الموقع المصدر يمنع عرض صفحته داخل التطبيق. افتح صفحة الكتاب في المتصفح للوصول إلى مرفق نسخة 2026.</p>
          <a className="primary-btn book-action" href={opened.url} target="_blank" rel="noopener noreferrer">فتح صفحة الكتاب على منهاجي ↗</a>
        </div>}
      </div>
    </div>}
  </section>;
}
