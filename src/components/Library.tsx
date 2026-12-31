import { useEffect, useRef, useState, type FormEvent, type CSSProperties } from 'react';
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { auth, db } from '../firebase';
import * as pdfjsLib from 'pdfjs-dist';
import './library-redesign.css';
import type { SmartSearchEntry } from '../smart-search';
import HoldToConfirmButton from './HoldToConfirmButton';
import { getLibrarySubjectNames, isLibrarySubjectAllowed, isValidLibraryTarget } from '../library-catalog';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

type SharedBook = {
  id: string; title: string; subject: string; grade: string; description: string;
  education_system: 'academic' | 'vocational_technical'; teacher_id: string; teacher_name: string;
  file_size: number; published: boolean; created_at: string;
};

type LocalBook = {
  id: string;
  title: string;
  subject: string;
  blob: Blob;
  savedAt: number;
  lastPage?: number;
  storagePath?: string;
  storageProvider?: 'supabase' | 'firebase';
  ownerUid?: string;
  source?: 'shared';
  sharedEducationSystem?: 'academic' | 'vocational_technical';
  sharedGrade?: string;
};


function createBookCoverHueMap(items: Array<{ id: string }>): Record<string, number> {
  const used = new Set<number>();
  const result: Record<string, number> = {};
  items.forEach(item => {
    let hash = 2166136261;
    for (let i = 0; i < item.id.length; i += 1) hash = Math.imul(hash ^ item.id.charCodeAt(i), 16777619);
    let hue = (hash >>> 0) % 360;
    let attempts = 0;
    while (used.has(hue) && attempts < 360) { hue = (hue + 31) % 360; attempts += 1; }
    used.add(hue);
    result[item.id] = hue;
  });
  return result;
}

const DB_NAME = 'EduTrackBooks';
const STORE_NAME = 'offlineBooks';
const MAX_PDF_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PDF_CANVAS_PIXELS = 8_000_000;

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const SUPABASE_LIBRARY_BUCKET = 'student-library';
let supabaseStorageClient: SupabaseClient | null = null;

function getSupabaseStorageClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  }
  if (!supabaseStorageClient) {
    supabaseStorageClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return supabaseStorageClient;
}

async function callLibraryStorage(
  action: 'create-upload-url' | 'create-download-url' | 'delete',
  bookId: string,
): Promise<Record<string, unknown>> {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  }
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  const token = await user.getIdToken();
  const response = await fetch(SUPABASE_URL + '/functions/v1/student-library-storage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({ action, bookId }),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.error === 'string' ? result.error : 'STORAGE_REQUEST_FAILED';
    throw new Error(code);
  }
  return result;
}

async function callSharedLibraryApi(action: 'student-list' | 'create-shared-download-url', bookId?: string, download = false, filters: Record<string, string> = {}): Promise<Record<string, unknown>> {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  const token = await user.getIdToken();
  const response = await fetch(SUPABASE_URL + '/functions/v1/student-library-storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, ...(bookId ? { bookId } : {}), ...(download ? { download: true } : {}), ...filters }),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'SHARED_LIBRARY_REQUEST_FAILED');
  return result;
}

async function fetchPrivateLibraryPdf(
  action: 'download-student-book' | 'download-shared-book',
  bookId: string,
  expectedSize = 0,
): Promise<Blob> {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  const token = await user.getIdToken();
  const response = await fetch(SUPABASE_URL + '/functions/v1/student-library-storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, bookId }),
    cache: 'no-store',
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    throw new Error(typeof result.error === 'string' ? result.error : 'BOOK_DOWNLOAD_FAILED_' + response.status);
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/pdf')) throw new Error('BOOK_RESPONSE_NOT_PDF');
  const blob = await response.blob();
  if (blob.size < 8 || blob.size > MAX_PDF_FILE_BYTES) throw new Error('BOOK_FILE_SIZE_INVALID');
  if (expectedSize > 0 && blob.size !== expectedSize) throw new Error('BOOK_FILE_INCOMPLETE');
  const header = new TextDecoder().decode(await blob.slice(0, 1024).arrayBuffer());
  if (!header.includes('%PDF-')) throw new Error('BOOK_FILE_NOT_PDF');
  return new Blob([blob], { type: 'application/pdf' });
}

async function downloadBookFromCloud(bookId: string): Promise<Blob> {
  return fetchPrivateLibraryPdf('download-student-book', bookId);
}


function openBookDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('LOCAL_DATABASE_UNAVAILABLE'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('LOCAL_DATABASE_OPEN_FAILED'));
    request.onblocked = () => reject(new Error('LOCAL_DATABASE_BLOCKED'));
  });
}

async function uploadBookToCloud(userId: string, book: LocalBook): Promise<LocalBook> {
  if (book.ownerUid !== userId) throw new Error('BOOK_OWNER_MISMATCH');
  if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('OFFLINE_CLOUD_SYNC');
  if (!(book.blob instanceof Blob) || book.blob.size < 8 || book.blob.size > MAX_PDF_FILE_BYTES) {
    throw new Error('BOOK_FILE_SIZE_INVALID');
  }
  const header = new TextDecoder().decode(await book.blob.slice(0, 1024).arrayBuffer());
  if (!header.includes('%PDF-')) throw new Error('BOOK_FILE_NOT_PDF');

  const signed = await callLibraryStorage('create-upload-url', book.id);
  const storagePath = typeof signed.path === 'string' ? signed.path : '';
  const uploadToken = typeof signed.token === 'string' ? signed.token : '';
  if (!storagePath || !uploadToken || storagePath !== userId + '/' + book.id + '.pdf') {
    throw new Error('BOOK_UPLOAD_URL_INVALID');
  }

  const { error } = await getSupabaseStorageClient()
    .storage
    .from(SUPABASE_LIBRARY_BUCKET)
    .uploadToSignedUrl(storagePath, uploadToken, book.blob, {
      contentType: 'application/pdf',
    });
  if (error) throw error;

  try {
    await setDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', book.id), {
      title: book.title.slice(0, 180),
      subject: book.subject.slice(0, 80),
      savedAt: book.savedAt,
      lastPage: Math.max(1, Number(book.lastPage) || 1),
      storagePath,
      storageProvider: 'supabase',
      size: book.blob.size,
      contentType: 'application/pdf',
      updatedAt: serverTimestamp(),
    });
    return { ...book, storagePath, storageProvider: 'supabase' };
  } catch (error) {
    await callLibraryStorage('delete', book.id).catch(() => undefined);
    throw error;
  }
}

async function getLocalBooks(userId?: string): Promise<LocalBook[]> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => {
      const books = (request.result as LocalBook[]).filter(
        book => book && typeof book.id === 'string' && book.blob instanceof Blob
          && (!userId || !book.ownerUid || book.ownerUid === userId),
      );
      resolve(books.sort((a, b) =>
        a.subject.localeCompare(b.subject, 'ar') || a.title.localeCompare(b.title, 'ar'),
      ));
    };
    request.onerror = () => reject(request.error || new Error('LOCAL_DATABASE_READ_FAILED'));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => db.close();
    transaction.onabort = () => db.close();
  });
}

async function saveLocalBook(book: LocalBook): Promise<void> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(book);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      const error = transaction.error || new Error('LOCAL_DATABASE_WRITE_FAILED');
      db.close();
      reject(error);
    };
    transaction.onabort = () => {
      const error = transaction.error || new Error('LOCAL_DATABASE_WRITE_ABORTED');
      db.close();
      reject(error);
    };
  });
}

async function deleteLocalBook(id: string): Promise<void> {
  const db = await openBookDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      const error = transaction.error || new Error('LOCAL_DATABASE_DELETE_FAILED');
      db.close();
      reject(error);
    };
    transaction.onabort = () => {
      const error = transaction.error || new Error('LOCAL_DATABASE_DELETE_ABORTED');
      db.close();
      reject(error);
    };
  });
}

async function saveBookLastPage(id: string, lastPage: number, userId?: string): Promise<void> {
  const database = await openBookDatabase();
  let storagePath = '';
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(id);
    request.onsuccess = () => {
      const book = request.result as LocalBook | undefined;
      if (book) {
        storagePath = book.storagePath || '';
        store.put({ ...book, lastPage });
      }
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { const error = transaction.error || new Error('LOCAL_BOOK_PAGE_SAVE_FAILED'); database.close(); reject(error); };
    transaction.onabort = () => { const error = transaction.error || new Error('LOCAL_BOOK_PAGE_SAVE_ABORTED'); database.close(); reject(error); };
  });
  if (userId && storagePath) {
    // The local bookmark is already safely stored in IndexedDB. Do not make
    // PDF navigation wait for the remote acknowledgement while offline.
    void updateDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', id), {
      lastPage,
      updatedAt: serverTimestamp(),
    }).catch(error => console.warn('[EduTrack] Cloud bookmark update failed:', error));
  }
}

function isQuotaError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'name' in error &&
    ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(String((error as { name?: string }).name)),
  );
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function makeBookId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'book-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

async function isPdfFile(file: File): Promise<boolean> {
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') return false;
  if (file.size < 8 || file.size > MAX_PDF_FILE_BYTES) return false;
  const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
  return header.includes('%PDF-');
}

function requestPersistentLocalStorage(): void {
  // Ask the WebView/browser not to evict saved textbooks automatically.
  // The app still works when this optional browser feature is unavailable.
  try {
    const storageManager = navigator.storage;
    if (storageManager && typeof storageManager.persist === 'function') {
      void storageManager.persist().catch(() => false);
    }
  } catch {
    // IndexedDB remains the primary storage mechanism.
  }
}

function PdfReader({
  file, title, initialPage, onPageChange, onClose,
}: {
  file: Blob | string;
  title: string;
  initialPage: number;
  onPageChange: (page: number) => void;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const [pdfDocument, setPdfDocument] = useState<any>(null);
  const [page, setPage] = useState(Math.max(1, initialPage || 1));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage || 1)));
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nativeFallbackUrl, setNativeFallbackUrl] = useState('');
  const [pageSearchMessage, setPageSearchMessage] = useState('');

  useEffect(() => {
    if (typeof file === 'string') {
      setNativeFallbackUrl(file);
      return () => setNativeFallbackUrl('');
    }
    const url = URL.createObjectURL(file);
    setNativeFallbackUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    let loadingTask: any = null;
    setLoading(true);
    setError('');
    setPdfDocument(null);

    async function loadPdfFromLocalBlob() {
      try {
        if (typeof file === 'string') {
          // Load only the PDF ranges needed for the first page instead of
          // downloading the complete textbook before rendering anything.
          const remoteUrl = new URL(file);
          const storageHost = new URL(SUPABASE_URL).hostname;
          if (remoteUrl.protocol !== 'https:' || remoteUrl.hostname !== storageHost
            || !remoteUrl.pathname.includes('/storage/v1/object/sign/')) {
            throw new Error('REMOTE_PDF_URL_INVALID');
          }
          loadingTask = pdfjsLib.getDocument({
            url: file,
            withCredentials: false,
            disableRange: false,
            disableStream: true,
            disableAutoFetch: true,
            rangeChunkSize: 64 * 1024,
            useSystemFonts: true,
          });
        } else {
          if (!(file instanceof Blob) || file.size < 8) throw new Error('LOCAL_PDF_BLOB_INVALID');
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!active) return;
          const header = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
          if (!header.includes('%PDF-')) throw new Error('LOCAL_PDF_HEADER_INVALID');
          loadingTask = pdfjsLib.getDocument({ data: bytes, useSystemFonts: true });
        }
        const pdf = await loadingTask.promise;
        if (!active) { await pdf.destroy(); return; }
        if (!pdf.numPages) throw new Error('LOCAL_PDF_HAS_NO_PAGES');
        const startPage = Math.min(Math.max(1, initialPage || 1), pdf.numPages);
        setPdfDocument(pdf);
        setPage(startPage);
        setPageInput(String(startPage));
        setLoading(false);
        onPageChange(startPage);
      } catch (reason) {
        console.error('EduTrack local PDF reader failed:', reason);
        if (active) {
          setError('تعذّر تشغيل عارض PDF الأساسي. يتم عرض الملف في العارض المضمّن داخل EduTrack.');
          setLoading(false);
        }
      }
    }
    void loadPdfFromLocalBlob();
    return () => { active = false; if (loadingTask) void loadingTask.destroy(); };
  }, [file]);

  useEffect(() => {
    const element = pageContainerRef.current;
    if (!element) return;
    const updateSize = () => setContainerSize({ width: element.clientWidth, height: element.clientHeight });
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    let active = true;
    let renderTask: any = null;
    async function renderPage() {
      if (!pdfDocument || !canvasRef.current || !pageContainerRef.current) return;
      try {
        const pdfPage = await pdfDocument.getPage(page);
        if (!active || !canvasRef.current || !pageContainerRef.current) return;
        const rotation = Number(pdfPage.rotate) || 0;
        const naturalViewport = pdfPage.getViewport({ scale: 1, rotation });
        // Fit the complete page inside the available reader area (width AND height).
        const availableWidth = Math.max(180, (containerSize.width || pageContainerRef.current.clientWidth || 720) - 32);
        const availableHeight = Math.max(180, (containerSize.height || pageContainerRef.current.clientHeight || 720) - 32);
        const fitScale = Math.min(
          availableWidth / naturalViewport.width,
          availableHeight / naturalViewport.height,
        );
        const viewport = pdfPage.getViewport({ scale: Math.max(0.1, fitScale), rotation });
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) return;
        const requestedRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        const viewportPixels = Math.max(1, viewport.width * viewport.height);
        const pixelRatio = Math.min(requestedRatio, Math.sqrt(MAX_PDF_CANVAS_PIXELS / viewportPixels));
        canvas.width = Math.ceil(viewport.width * pixelRatio);
        canvas.height = Math.ceil(viewport.height * pixelRatio);
        canvas.style.width = Math.floor(viewport.width) + 'px';
        canvas.style.height = Math.floor(viewport.height) + 'px';
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, viewport.width, viewport.height);
        renderTask = pdfPage.render({ canvasContext: context, viewport, intent: 'display' });
        await renderTask.promise;
      } catch (reason) {
        const cancelled = Boolean(reason && typeof reason === 'object' && 'name' in reason && (reason as { name?: string }).name === 'RenderingCancelledException');
        if (active && !cancelled) {
          console.error('EduTrack local PDF page rendering failed:', reason);
          setError('تعذّر عرض هذه الصفحة. انتقل إلى صفحة أخرى ثم أعد المحاولة.');
        }
      }
    }
    setError('');
    void renderPage();
    return () => { active = false; if (renderTask) renderTask.cancel(); };
  }, [pdfDocument, page, containerSize]);

  function changePage(nextPage: number) {
    if (!pdfDocument || !Number.isFinite(nextPage)) return;
    const safePage = Math.min(Math.max(1, Math.trunc(nextPage)), pdfDocument.numPages);
    setPage(safePage);
    setPageInput(String(safePage));
    onPageChange(safePage);
  }

  function submitPageSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedPage = Number(pageInput.trim());
    const totalPages = pdfDocument?.numPages || 0;
    if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > totalPages) {
      setPageInput(String(page));
      setPageSearchMessage('أدخل رقم صفحة من 1 إلى ' + (totalPages || 'عدد صفحات الكتاب') + '.');
      return;
    }
    setPageSearchMessage('');
    changePage(requestedPage);
  }

  return (
    <div className="pdf-reader-fullscreen">
      <header className="pdf-reader-topbar">
        <div className="pdf-reader-heading">
          <button type="button" className="pdf-reader-back" onClick={onClose} aria-label="العودة إلى المكتبة">
            <span aria-hidden="true">‹</span><b>رجوع</b>
          </button>
          <div className="pdf-reader-book-title">
            <strong>{title}</strong>
            <small>{pdfDocument ? 'كتاب PDF · ' + pdfDocument.numPages + ' صفحة' : 'عارض الكتب'}</small>
          </div>
        </div>
        <div className="pdf-reader-controls">
          <button type="button" className="pdf-reader-page-button pdf-reader-top-page-button" disabled={!pdfDocument || page <= 1} onClick={() => changePage(page - 1)}>السابق</button>
          <form className="pdf-reader-search" onSubmit={submitPageSearch}>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max={pdfDocument?.numPages || 1}
              step="1"
              value={pageInput}
              onChange={event => setPageInput(event.target.value)}
              placeholder="رقم الصفحة"
              aria-label="انتقل إلى رقم الصفحة"
              disabled={!pdfDocument}
            />
            <button type="submit" disabled={!pdfDocument || !pageInput.trim()}>انتقال</button>
          </form>
          <button type="button" className="pdf-reader-page-button pdf-reader-top-page-button" disabled={!pdfDocument || page >= pdfDocument.numPages} onClick={() => changePage(page + 1)}>التالي</button>
        </div>
        <div className="pdf-reader-search-status" aria-live="polite">{pageSearchMessage}</div>
      </header>

      <main className="pdf-reader-stage-wrap">
        {loading && <p className="pdf-reader-state">جارٍ فتح {title}…</p>}
        {error && <div className="pdf-reader-state pdfjs-error" role="alert">
          <b>تعذّر تشغيل عارض القراءة الداخلي.</b>
          <span>{error}</span>
        </div>}
        <div className="pdfjs-page pdf-reader-stage" ref={pageContainerRef}>
          {error && nativeFallbackUrl
            ? <iframe title={'عارض PDF: ' + title} src={nativeFallbackUrl} style={{ width: '100%', height: '100%', minHeight: '65vh', border: 0, background: '#fff' }} />
            : <canvas ref={canvasRef} aria-label={'صفحة ' + page + ' من ' + title} />}
        </div>
      </main>

      <div className="pdf-reader-bottom-bar pdf-reader-bottom-indicator">
        <div className="pdf-reader-page-indicator" aria-live="polite">
          <span>الصفحة الحالية</span>
          <strong>{page} / {pdfDocument?.numPages || '—'}</strong>
        </div>
      </div>
    </div>
  );
}

export default function Library({ userId, educationSystem, gradeLevel, initialSubject = null, onSearchIndexChange }: { userId: string; educationSystem: 'academic' | 'vocational_technical'; gradeLevel: string; initialSubject?: string | null; onSearchIndexChange?: (entries: SmartSearchEntry[]) => void }) {
  const validTarget = isValidLibraryTarget(educationSystem, gradeLevel);
  const subjects = getLibrarySubjectNames(educationSystem, gradeLevel).map((name, index) => ({
    name,
    icon: name.includes('رياضيات') ? '∑' : name.includes('لغة') ? 'EN' : name.slice(0, 2),
    art: (['arabic', 'islamic', 'history', 'english'] as const)[index % 4],
    description: 'كتب وملفات الصف ' + gradeLevel + ' في ' + name,
  }));
  const [books, setBooks] = useState<LocalBook[]>([]);
  const [sharedBooks, setSharedBooks] = useState<SharedBook[]>([]);
  const [sharedBooksLoading, setSharedBooksLoading] = useState(true);
  const [sharedBooksError, setSharedBooksError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [cloudSyncStatus, setCloudSyncStatus] = useState(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? 'أنت دون اتصال؛ ستظهر الكتب المحفوظة على هذا الجهاز.'
      : 'جارٍ فحص المكتبة السحابية...'
  );
  const cloudSyncBusyRef = useRef(false);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(() =>
    initialSubject && subjects.some(subject => subject.name === initialSubject) ? initialSubject : null,
  );
  const [editingBook, setEditingBook] = useState<{ id: string; title: string; subject: string } | null>(null);
  const [opened, setOpened] = useState<{ id: string; title: string; blob: Blob | string; lastPage: number } | null>(null);

  useEffect(() => {
    setSelectedSubject(initialSubject && subjects.some(subject => subject.name === initialSubject) ? initialSubject : null);
  }, [initialSubject, educationSystem, gradeLevel]);

  useEffect(() => {
    let active = true;
    setSharedBooksLoading(true);
    setSharedBooksError('');
    if (!validTarget) {
      setSharedBooks([]);
      setSharedBooksLoading(false);
      return () => { active = false; };
    }
    void callSharedLibraryApi('student-list', undefined, false, { educationSystem, grade: gradeLevel }).then(result => {
      if (!active) return;
      const rows = Array.isArray(result.books) ? result.books as SharedBook[] : [];
      setSharedBooks(rows.filter(book => book && book.published === true
        && book.education_system === educationSystem
        && (book.grade === gradeLevel || (gradeLevel === '11' && book.grade === 'الحادي عشر'))
        && isLibrarySubjectAllowed(educationSystem, gradeLevel, book.subject)));
      setSharedBooksError('');
    }).catch(error => {
      console.error('[EduTrack] Shared school library could not be loaded:', error);
      if (active) setSharedBooksError('تعذّر تحميل الكتب المنشورة. تحقق من الاتصال ثم أعد المحاولة.');
    }).finally(() => { if (active) setSharedBooksLoading(false); });
    return () => { active = false; };
  }, [userId, educationSystem, gradeLevel]);

  useEffect(() => {
    requestPersistentLocalStorage();
    let active = true;
    let latestDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
    let pendingSync = false;

    async function synchronizeCloudBooks(docs: Array<{ id: string; data: Record<string, unknown> }>) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (active) setCloudSyncStatus('أنت دون اتصال؛ النسخ المحلية متاحة، والمزامنة مؤجلة.');
        return;
      }
      if (cloudSyncBusyRef.current) { pendingSync = true; return; }
      cloudSyncBusyRef.current = true;
      try {
        let localBooks = await getLocalBooks(userId);
        setBooks(localBooks);

        let syncFailures = 0;
        let legacyFilesNeedingReimport = 0;
        const cloudIds = new Set(docs.map(item => item.id));
        for (const remote of docs) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            syncFailures += 1;
            break;
          }
          try {
          const data = remote.data;
          const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
          const isSupabaseFile = data.storageProvider === 'supabase'
            && storagePath === userId + '/' + remote.id + '.pdf';
          const existing = localBooks.find(book => book.id === remote.id && book.ownerUid === userId);

          // Legacy Firebase Storage is inaccessible on the Spark plan. If this
          // device still has the original PDF locally, migrate it to Supabase.
          // If not, preserve the Firestore record and ask the student to re-add
          // the original PDF instead of silently deleting their book metadata.
          if (!isSupabaseFile) {
            if (existing?.blob instanceof Blob) {
              const migrated = await uploadBookToCloud(userId, existing);
              await saveLocalBook(migrated);
              localBooks = localBooks.map(book => book.id === migrated.id ? migrated : book);
            } else {
              syncFailures += 1;
              legacyFilesNeedingReimport += 1;
            }
            continue;
          }

          if (!existing) {
            const blob = await downloadBookFromCloud(remote.id);
            const restored: LocalBook = {
              id: remote.id,
              ownerUid: userId,
              title: typeof data.title === 'string' ? data.title : 'كتاب EduTrack.pdf',
              subject: typeof data.subject === 'string' ? data.subject : 'اللغة العربية',
              blob,
              savedAt: Number(data.savedAt) || Date.now(),
              lastPage: Math.max(1, Number(data.lastPage) || 1),
              storagePath,
              storageProvider: 'supabase',
            };
            await saveLocalBook(restored);
            localBooks = [...localBooks, restored];
          } else {
            const cloudPage = Math.max(1, Number(data.lastPage) || 1);
            if (existing.storagePath !== storagePath
              || existing.storageProvider !== 'supabase'
              || existing.lastPage !== cloudPage) {
              const updated: LocalBook = { ...existing, storagePath, storageProvider: 'supabase', lastPage: cloudPage };
              await saveLocalBook(updated);
              localBooks = localBooks.map(book => book.id === updated.id ? updated : book);
            }
          }
          } catch (error) {
            syncFailures += 1;
            console.error('[EduTrack] Could not restore cloud PDF:', remote.id, error);
          }
        }

        for (const book of localBooks) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            syncFailures += 1;
            break;
          }
          if (book.ownerUid !== userId) continue; // Pre-cloud local books remain device-only until explicitly re-added.
          if (book.source === 'shared' || book.id.startsWith('shared-')) continue; // Official school books are cached per device, never uploaded as private student files.
          if (cloudIds.has(book.id)) continue;
          if (book.storagePath) {
            // A previously cloud-linked book missing from the authoritative cloud listing was deleted on another device.
            await deleteLocalBook(book.id);
            localBooks = localBooks.filter(item => item.id !== book.id);
            continue;
          }
          try {
            const updated = await uploadBookToCloud(userId, book);
            await saveLocalBook(updated);
            localBooks = localBooks.map(item => item.id === book.id ? updated : item);
          } catch (error) {
            console.error('[EduTrack] Local book cloud upload failed:', error);
            syncFailures += 1;
          }
        }

        if (active) {
          setBooks(await getLocalBooks(userId));
          if (legacyFilesNeedingReimport > 0) {
            setCloudSyncStatus('توجد كتب قديمة كانت محفوظة في Firebase Storage ولم تعد قابلة للتنزيل على الخطة المجانية. أعد إضافة ملفات PDF الأصلية من جهازك لنقلها إلى المكتبة السحابية الجديدة.');
          } else {
            setCloudSyncStatus(syncFailures ? 'بعض الكتب لم تتزامن؛ بقيت النسخ المحلية متاحة دون إنترنت.' : 'تمت مزامنة المكتبة مع حسابك.');
          }
        }
      } catch (error) {
        console.error('[EduTrack] Cloud library sync failed:', error);
        if (active) setCloudSyncStatus('تعذّرت المزامنة السحابية؛ تبقى الكتب المحلية متاحة دون إنترنت.');
      } finally {
        cloudSyncBusyRef.current = false;
        if (pendingSync && active) {
          pendingSync = false;
          void synchronizeCloudBooks(latestDocs);
        }
      }
    }

    const unsubscribe = onSnapshot(
      collection(db, 'studentWorkspace', userId, 'libraryBooks'),
      { includeMetadataChanges: true },
      snapshot => {
        latestDocs = snapshot.docs.map(item => ({ id: item.id, data: item.data() }));
        // A cached empty query is not an authoritative deletion list. Only a
        // server-confirmed snapshot may trigger downloads, uploads or deletions.
        if (snapshot.metadata.fromCache || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          if (active) setCloudSyncStatus('عرض النسخ المحلية؛ انتظار اتصال موثوق للمزامنة السحابية.');
          return;
        }
        void synchronizeCloudBooks(latestDocs);
      },
      error => {
        console.error('[EduTrack] Cloud library listener failed:', error);
        if (active) setCloudSyncStatus('تعذّر الاتصال بالمكتبة السحابية؛ يمكنك استخدام النسخ المحلية.');
      }
    );

    getLocalBooks(userId).then(saved => {
      if (active) setBooks(saved);
    }).catch(error => {
      console.error('EduTrack local library load failed:', error);
      if (active) setMessage('تعذّر فتح مساحة الكتب المحلية. أغلق التطبيق وافتحه مجدداً، ثم حاول مرة أخرى.');
    }).finally(() => { if (active) setLoading(false); });

    return () => { active = false; unsubscribe(); };
  }, [userId, educationSystem, gradeLevel]);

  async function refreshBooks() {
    setBooks(await getLocalBooks(userId));
  }

  async function addBooksFromDevice(subject: string, selectedFiles: File[]) {
    if (!selectedFiles.length) return;
    setSaving(true);
    setSaveProgress(0);
    setMessage('');
    let savedCount = 0;
    let invalidCount = 0;
    let tooLargeCount = 0;
    let storageError: unknown = null;

    try {
      requestPersistentLocalStorage();
      for (let index = 0; index < selectedFiles.length; index += 1) {
        const file = selectedFiles[index];
        if (file.size > MAX_PDF_FILE_BYTES) {
          tooLargeCount += 1;
          setSaveProgress(Math.round(((index + 1) / selectedFiles.length) * 100));
          continue;
        }
        let validPdf = false;
        try {
          validPdf = await isPdfFile(file);
        } catch {
          validPdf = false;
        }
        if (!validPdf) {
          invalidCount += 1;
          setSaveProgress(Math.round(((index + 1) / selectedFiles.length) * 100));
          continue;
        }

        try {
          const newBook: LocalBook = {
            id: makeBookId(),
            ownerUid: userId,
            title: file.name,
            subject,
            blob: file,
            savedAt: Date.now(),
          };
          await saveLocalBook(newBook);
          if (typeof navigator !== 'undefined' && navigator.onLine) {
            try {
              const cloudBook = await uploadBookToCloud(userId, newBook);
              await saveLocalBook(cloudBook);
            } catch (cloudError) {
              console.warn('[EduTrack] PDF saved locally but cloud upload failed:', cloudError);
              setCloudSyncStatus('تم حفظ بعض الكتب على الجهاز فقط؛ لم تكتمل المزامنة السحابية.');
            }
          } else {
            setCloudSyncStatus('تم الحفظ على الجهاز؛ ستتم المزامنة السحابية عند عودة الاتصال.');
          }
          savedCount += 1;
        } catch (error) {
          storageError = error;
          break;
        }
        setSaveProgress(Math.round(((index + 1) / selectedFiles.length) * 100));
      }

      await refreshBooks();
      if (storageError) {
        if (isQuotaError(storageError)) {
          setMessage(savedCount
            ? 'تم حفظ ' + savedCount + ' ملف محلياً، لكن مساحة الجهاز لم تكفِ لبقية الملفات.'
            : 'مساحة التخزين المتاحة داخل الجهاز غير كافية لهذا الملف. حرّر مساحة ثم أعد المحاولة.');
        } else {
          console.error('EduTrack local textbook save failed:', storageError);
          setMessage(savedCount
            ? 'تم حفظ ' + savedCount + ' ملف محلياً، وتعذّر حفظ ملف آخر.'
            : 'تعذّر حفظ الملف في مساحة التطبيق المحلية. أعد المحاولة.');
        }
      } else if (savedCount && (invalidCount || tooLargeCount)) {
        const skipped = [
          invalidCount ? 'تجاهلنا ' + invalidCount + ' ملف غير صالح' : '',
          tooLargeCount ? 'تجاوز ' + tooLargeCount + ' ملف حد 50 MB' : '',
        ].filter(Boolean).join('، ');
        setMessage('تم حفظ ' + savedCount + ' ملف PDF على هذا الجهاز؛ ' + skipped + '.');
      } else if (savedCount) {
        setMessage('تم حفظ ' + savedCount + ' ملف PDF على هذا الجهاز. أصبح متاحاً للقراءة دون إنترنت.');
      } else if (tooLargeCount) {
        setMessage('لم تتم إضافة الملفات الكبيرة. الحد الأقصى لحجم ملف PDF الواحد هو 50 MB.');
      } else {
        setMessage('لم تتم إضافة أي ملف. اختر ملفات PDF سليمة فقط.');
      }
    } catch (error) {
      console.error('EduTrack local library update failed:', error);
      setMessage('تعذّر الوصول إلى مساحة الكتب المحلية. تحقق من مساحة الجهاز ثم أعد المحاولة.');
    } finally {
      setSaving(false);
      setSaveProgress(0);
    }
  }

  async function removeBook(book: LocalBook) {
    try {
      if (book.ownerUid && book.ownerUid !== userId) throw new Error('BOOK_OWNER_MISMATCH');
      if (book.storagePath) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setMessage('يلزم الاتصال بالإنترنت لحذف الكتاب من جميع الأجهزة. لم يتم حذف أي نسخة.');
          return;
        }
        if (book.storageProvider === 'supabase') {
          await callLibraryStorage('delete', book.id);
        }
        // Legacy Firebase Storage objects cannot be removed while this project
        // stays on Spark. Remove their metadata and local copy if the owner
        // explicitly deletes the book; do not call a billable Firebase API.
        await deleteDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', book.id));
      }
      await deleteLocalBook(book.id);
      await refreshBooks();
      setMessage('تم حذف الكتاب من المكتبة المحلية والسحابية.');
      if (opened?.id === book.id) setOpened(null);
    } catch (error) {
      console.error('EduTrack local textbook deletion failed:', error);
      setMessage('تعذّر حذف الملف من مساحة الجهاز. أعد المحاولة.');
    }
  }

  function openBook(book: LocalBook) {
    if (book.ownerUid && book.ownerUid !== userId) {
      setMessage('لا يمكن فتح ملف لا يتبع حسابك.');
      return;
    }
    if (!(book.blob instanceof Blob) || book.blob.size < 8) {
      setMessage('تعذّر فتح النسخة المحلية لهذا الملف لأنها فارغة أو غير مكتملة. أعد إضافة ملف PDF الأصلي.');
      return;
    }
    setOpened({ id: book.id, title: book.title, blob: book.blob, lastPage: book.lastPage || 1 });
  }

  async function savePersonalBookDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingBook) return;
    const book = books.find(item => item.id === editingBook.id);
    const title = editingBook.title.trim();
    const subject = editingBook.subject;
    if (!book || (book.ownerUid && book.ownerUid !== userId)) {
      setMessage('تعذّر تعديل الملف لأنه لا يتبع حسابك.');
      setEditingBook(null);
      return;
    }
    if (!title || title.length > 180 || !subjects.some(item => item.name === subject)) {
      setMessage('أدخل اسماً صالحاً واختر مادة من المواد المعتمدة.');
      return;
    }
    try {
      if (book.storagePath) {
        await updateDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', book.id), {
          title, subject, updatedAt: serverTimestamp(),
        });
      }
      const updated: LocalBook = { ...book, title, subject };
      await saveLocalBook(updated);
      setBooks(current => current.map(item => item.id === book.id ? updated : item));
      setMessage('تم تحديث بيانات ملفك الخاص. لم يتم تغيير الملف الأصلي.');
      setEditingBook(null);
    } catch (error) {
      console.error('[EduTrack] Student library metadata update failed:', error);
      setMessage('تعذّر حفظ التعديل. تحقق من الاتصال ثم أعد المحاولة.');
    }
  }

  async function fetchSharedBookBlob(book: SharedBook): Promise<Blob> {
    return fetchPrivateLibraryPdf('download-shared-book', book.id, Number(book.file_size) || 0);
  }

  async function openSharedBook(book: SharedBook) {
    setMessage('جارٍ فتح الكتاب المدرسي...');
    try {
      // Reuse the offline copy immediately when the student has downloaded it.
      const cachedBook = books.find(item => item.id === 'shared-' + book.id && item.blob instanceof Blob);
      if (cachedBook) {
        setOpened({ id: cachedBook.id, title: book.title, blob: cachedBook.blob, lastPage: cachedBook.lastPage || 1 });
        setMessage('');
        return;
      }

      // Ask the authenticated Edge Function for a short-lived signed URL.
      // PDF.js then fetches byte ranges and renders the first page without
      // waiting for the entire textbook to download.
      const result = await callSharedLibraryApi('create-shared-download-url', book.id);
      const signedUrl = typeof result.signedUrl === 'string' ? result.signedUrl : '';
      const parsedUrl = signedUrl ? new URL(signedUrl) : null;
      if (!parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== new URL(SUPABASE_URL).hostname
        || !parsedUrl.pathname.includes('/storage/v1/object/sign/')) {
        throw new Error('SHARED_BOOK_READ_URL_INVALID');
      }
      setOpened({ id: 'shared-' + book.id, title: book.title, blob: signedUrl, lastPage: 1 });
      setMessage('');
    } catch (error) {
      console.error('[EduTrack] Shared book open failed:', error);
      setMessage('تعذّر فتح الكتاب السحابي. تحقق من الاتصال ثم أعد المحاولة.');
    }
  }

  async function downloadSharedBook(book: SharedBook) {
    setMessage('جارٍ حفظ الكتاب داخل مكتبة EduTrack...');
    try {
      const existing = books.find(item => item.id === 'shared-' + book.id && item.blob instanceof Blob);
      if (existing) {
        setMessage('الكتاب محفوظ بالفعل داخل EduTrack ويمكن فتحه دون إنترنت.');
        return;
      }
      requestPersistentLocalStorage();
      const blob = await fetchSharedBookBlob(book);
      // Persist official books as device-local shared copies. They are excluded
      // from the student's private cloud-sync queue.
      const localCopy: LocalBook = {
        id: 'shared-' + book.id,
        ownerUid: userId,
        title: book.title,
        subject: book.subject,
        blob,
        savedAt: Date.now(),
        source: 'shared',
        sharedEducationSystem: book.education_system,
        sharedGrade: book.grade,
      };
      await saveLocalBook(localCopy);
      await refreshBooks();
      setMessage('تم تنزيل الكتاب وحفظه داخل مكتبة EduTrack.');
    } catch (error) {
      console.error('[EduTrack] Shared book in-app save failed:', error);
      setMessage('تعذّر تنزيل الكتاب داخل التطبيق. تحقق من مساحة التخزين والاتصال ثم أعد المحاولة.');
    }
  }

  const selectedSubjectDetails = subjects.find(subject => subject.name === selectedSubject) || null;
  const selectedSharedBooks = selectedSubject ? sharedBooks.filter(book => book.subject === selectedSubject) : [];
  const selectedPersonalBooks = selectedSubject ? books.filter(book => book.subject === selectedSubject
    && (book.source !== 'shared' || (book.sharedEducationSystem === educationSystem
      && (book.sharedGrade === gradeLevel || (gradeLevel === '11' && book.sharedGrade === 'الحادي عشر'))))) : [];
  const bookCoverHueById = createBookCoverHueMap([...selectedSharedBooks, ...selectedPersonalBooks]);

  useEffect(() => {
    if (!onSearchIndexChange) return;
    const publishedBookEntries: SmartSearchEntry[] = sharedBooks.map(book => ({
      id: 'published-book-' + book.id,
      page: 'library',
      subject: book.subject,
      title: book.title.replace(/\.pdf$/i, ''),
      description: book.description || 'كتاب مدرسي منشور للصف ' + book.grade + ' في مادة ' + book.subject + '.',
      keywords: ['كتاب', 'كتاب مدرسي', 'منهج', 'مقرر', 'PDF', book.title, book.subject, book.grade, book.teacher_name, book.description],
    }));
    const personalBookEntries: SmartSearchEntry[] = books
      .filter(book => book.source !== 'shared')
      .map(book => ({
        id: 'personal-book-' + book.id,
        page: 'library',
        subject: book.subject,
        title: book.title.replace(/\.pdf$/i, ''),
        description: 'ملف PDF خاص محفوظ في مكتبتك الشخصية.',
        keywords: ['كتاب', 'ملف', 'PDF', 'ملخص', 'مادة', book.title, book.subject],
      }));
    onSearchIndexChange([...publishedBookEntries, ...personalBookEntries]);
  }, [books, sharedBooks, onSearchIndexChange]);

  return (
    <section className="page-content library-page">
      <header className="library-hero">
        <div className="library-hero-heading">
          <span className="library-hero-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48"><path d="M6 10.5c7-3.2 13.5-2.3 18 2.2v25c-4.5-4.5-11-5.4-18-2.2zM42 10.5c-7-3.2-13.5-2.3-18 2.2v25c4.5-4.5 11-5.4 18-2.2z"/><path d="M11 17c4-1.3 7.5-.7 10 1M37 17c-4-1.3-7.5-.7-10 1"/></svg>
          </span>
          <div className="library-hero-copy">
            <small>EDUTRACK · LEARNING LIBRARY</small>
            <h1>المكتبة المدرسية</h1>
            
          </div>
        </div>
        <div className="library-quick-stats" aria-label="ملخص المكتبة">
          <div className="library-quick-stat"><strong>{sharedBooks.length}</strong><span>كتب منشورة</span></div>
          <div className="library-quick-stat"><strong>{books.length}</strong><span>ملفات محفوظة</span></div>
          <div className="library-quick-stat"><strong>{subjects.length}</strong><span>مواد دراسية</span></div>
        </div>
        <span className="library-sync-indicator" role="status" aria-label={cloudSyncStatus || 'حالة المزامنة'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M5.5 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.5-3" /></svg>
        </span>
      </header>

      {!validTarget && <p className="library-message" role="status">أكمل تحديد النظام الدراسي والصف من ملفك الأكاديمي حتى تظهر الكتب المخصصة لك.</p>}

      {validTarget && !selectedSubject && (
        <section className="library-discover">
          <div className="library-section-heading">
            <div><span className="section-kicker">اختر مادة دراسية</span><h2>تصفّح حسب المادة</h2></div>
            <small>{subjects.length} مواد</small>
          </div>
          <div className="library-subject-grid">
            {subjects.map((subject, index) => {
              const count = books.filter(book => book.subject === subject.name
                && (book.source !== 'shared' || (book.sharedEducationSystem === educationSystem
                  && (book.sharedGrade === gradeLevel || (gradeLevel === '11' && book.sharedGrade === 'الحادي عشر'))))).length;
              const sharedCount = sharedBooks.filter(book => book.subject === subject.name).length;
              return (
                <article className="library-subject-card" key={subject.name}>
                  <div className={'library-subject-visual library-subject-visual--' + subject.art}>
                    <span className="library-subject-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="library-subject-emblem" aria-hidden="true">{subject.icon}</span>
                    <div className="library-subject-copy">
                      <small>EDUTRACK · {educationSystem === 'academic' ? 'أكاديمي' : 'BTEC'} · الصف {gradeLevel}</small>
                      <strong>{subject.name}</strong>
                      <p>{subject.description}</p>
                    </div>
                  </div>
                  <div className="library-subject-tile-footer">
                    <span className="library-subject-count"><strong>{count + sharedCount}</strong> مورد تعليمي</span>
                    <button type="button" className="library-subject-open" onClick={() => setSelectedSubject(subject.name)}>
                      عرض الكتب <span aria-hidden="true">←</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {validTarget && selectedSubject && selectedSubjectDetails && (
        <section className="library-selected-section">
          <header className={'library-selected-hero library-subject-visual--' + selectedSubjectDetails.art}>
            <span className="library-subject-emblem" aria-hidden="true">{selectedSubjectDetails.icon}</span>
            <div className="library-selected-copy">
              <small>مكتبة المادة</small>
              <strong>{selectedSubjectDetails.name}</strong>
              <p>{selectedSubjectDetails.description}</p>
            </div>
            <button type="button" className="library-back-button" onClick={() => setSelectedSubject(null)}>جميع المواد ←</button>
          </header>

          <section className="library-shared-subject-section">
            <div className="library-section-heading">
              <div><span className="section-kicker">محتوى الإدارة</span><h2>الكتب المدرسية الأساسية</h2></div>
              <small>{sharedBooks.filter(book => book.subject === selectedSubject).length} كتاب</small>
            </div>
            
            {sharedBooksLoading ? <p className="library-message">جارٍ تحميل كتب هذه المادة...</p>
              : sharedBooksError ? <p className="library-message" role="alert">{sharedBooksError}</p>
              : sharedBooks.filter(book => book.subject === selectedSubject).length
                ? <div className="library-book-grid">{selectedSharedBooks.map(book => (
                    <article className="library-book-card library-official-book-card" key={book.id}>
                      <div className={'library-book-cover library-cover--' + selectedSubjectDetails.art} data-book-cover={book.id} style={{ '--book-cover-hue': String(bookCoverHueById[book.id] ?? 210) } as CSSProperties}>
                        <div className="library-book-cover-top">
                          <small>EDUTRACK · الكتاب المدرسي</small><em>PDF</em>
                        </div>
                        <div className="library-book-cover-illustration" aria-hidden="true"><span>{selectedSubjectDetails.icon}</span></div>
                        <strong>{book.title.replace(/\.pdf$/i, '')}</strong>
                        <em>{book.subject} · {book.grade}</em>
                        <div className="library-book-cover-bottom"><span>نسخة الإدارة</span><span>{new Date(book.created_at).getFullYear()}</span></div>
                      </div>
                      <div className="library-book-details">
                        {book.description && <p>{book.description}</p>}
                        <small>المعلم: {book.teacher_name || 'غير محدد'}</small>
                        <small>PDF · {formatSize(Number(book.file_size) || 0)}{books.some(item => item.id === 'shared-' + book.id) ? ' · محفوظ على الجهاز' : ''}</small>
                        <div className="book-actions">
                          <button type="button" className="primary-btn book-action" onClick={() => void openSharedBook(book)}>فتح وقراءة</button>
                          <button type="button" className="outline-btn book-action" onClick={() => void downloadSharedBook(book)}>{books.some(item => item.id === 'shared-' + book.id) ? 'محفوظة على الجهاز ✓' : 'تنزيل نسخة'}</button>
                        </div>
                      </div>
                    </article>
                  ))}</div>
                : <div className="library-empty-card">
                    <span aria-hidden="true">▤</span>
                    <b>لا توجد كتب أساسية منشورة لهذه المادة</b>
                    <p>عند نشر الإدارة كتاباً لهذه المادة سيظهر هنا مباشرة.</p>
                  </div>}
          </section>

          <section className="library-personal-heading library-section-panel library-section-panel--personal">
            <div className="library-section-heading">
              <div><span className="section-kicker">مكتبتك الخاصة</span><h2>ملفاتك وملخصاتك</h2></div>
              <small>{books.filter(book => book.subject === selectedSubject).length} ملف</small>
            </div>
            <label
              className={`primary-btn book-action private-upload-label et-progress-button${saving ? ' is-progress' : ''}`}
              style={saving ? { '--et-progress': saveProgress + '%' } as CSSProperties : undefined}
              aria-busy={saving}
            >
              {saving ? 'جارٍ حفظ ملفاتك ' + saveProgress + '%' : '＋ إضافة كتاب أو ملخص PDF'}
              <input type="file" accept="application/pdf,.pdf" multiple disabled={saving}
                onChange={event => {
                  const files = Array.from(event.currentTarget.files || []);
                  event.currentTarget.value = '';
                  void addBooksFromDevice(selectedSubject, files);
                }} />
            </label>
            {saving && (
              <div className="book-upload-progress" role="progressbar" aria-label="تقدم حفظ الكتب" aria-valuemin={0} aria-valuemax={100} aria-valuenow={saveProgress}>
                <i style={{ width: saveProgress + '%' }} />
              </div>
            )}
            <div className="library-book-grid">
              {selectedPersonalBooks.map(book => (
                <article className="library-book-card" key={book.id}>
                  <div className={'library-book-cover library-cover--' + selectedSubjectDetails.art} data-book-cover={book.id} style={{ '--book-cover-hue': String(bookCoverHueById[book.id] ?? 210) } as CSSProperties}>
                    <div className="library-book-cover-top"><small>EDUTRACK · ملف شخصي</small><em>PDF</em></div>
                    <div className="library-book-cover-illustration" aria-hidden="true"><span>{selectedSubjectDetails.icon}</span></div>
                    <strong>{book.title.replace(/\.pdf$/i, '')}</strong>
                    <em>{selectedSubjectDetails.name}</em>
                    <div className="library-book-cover-bottom"><span>مكتبة الطالب</span><span>{new Date(book.savedAt).getFullYear()}</span></div>
                  </div>
                  <div className="library-book-details">
                    <p>ملف PDF · {formatSize(book.blob.size)}</p>
                    <small>أُضيف في {new Date(book.savedAt).toLocaleDateString('ar-JO')}</small>
                    {book.lastPage && book.lastPage > 1 && <small>آخر صفحة وصلت إليها: {book.lastPage}</small>}
                    <div className="book-actions">
                      <button type="button" className="primary-btn book-action" onClick={() => openBook(book)}>فتح وقراءة</button>
                      <button type="button" className="outline-btn book-action" onClick={() => setEditingBook({ id: book.id, title: book.title, subject: book.subject })}>تعديل</button>
                      <HoldToConfirmButton className="outline-btn book-action hold-to-confirm" label="اضغط مطولاً للحذف" onConfirm={() => void removeBook(book)} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
            {!books.some(book => book.subject === selectedSubject) && (
              <div className="library-empty-card">
                <span aria-hidden="true">▤</span><b>لا توجد كتب في هذا القسم بعد</b>
                <p>أضف كتاب PDF من جهازك لتظهر له بطاقة غلاف خاصة هنا.</p>
              </div>
            )}
          </section>
        </section>
      )}

      {loading && <p className="library-message">جارٍ فحص الكتب المحفوظة على هذا الجهاز…</p>}
      {message && <p className="library-message" role="status">{message}</p>}

      {editingBook && (
        <div className="library-book-edit-overlay" role="presentation" onClick={() => setEditingBook(null)}>
          <form className="library-book-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="library-book-edit-title" onSubmit={savePersonalBookDetails} onClick={event => event.stopPropagation()}>
            <div className="card-heading">
              <div><span className="section-kicker">YOUR PRIVATE FILE</span><h3 id="library-book-edit-title">تعديل ملفك الخاص</h3></div>
              <button type="button" className="outline-btn" onClick={() => setEditingBook(null)}>إغلاق</button>
            </div>
            <label>اسم الملف
              <input autoFocus maxLength={180} required value={editingBook.title} onChange={event => setEditingBook(current => current ? { ...current, title: event.target.value } : current)} />
            </label>
            <label>المادة
              <select value={editingBook.subject} onChange={event => setEditingBook(current => current ? { ...current, subject: event.target.value } : current)}>
                {subjects.map(subject => <option key={subject.name} value={subject.name}>{subject.name}</option>)}
              </select>
            </label>
            <p>يمكنك تعديل اسم ملفك أو نقله إلى مادة أخرى. هذا التعديل لا يؤثر في الكتب الأساسية التي تنشرها الإدارة.</p>
            <div className="book-actions">
              <button type="submit" className="primary-btn book-action">حفظ التعديلات</button>
              <button type="button" className="outline-btn book-action" onClick={() => setEditingBook(null)}>إلغاء</button>
            </div>
          </form>
        </div>
      )}

      {opened && (
        <div className="pdf-viewer-overlay" role="dialog" aria-modal="true" aria-label={opened.title}>
          <PdfReader key={opened.id} file={opened.blob} title={opened.title} initialPage={opened.lastPage}
            onClose={() => setOpened(null)}
            onPageChange={nextPage => {
              setOpened(current => current?.id === opened.id ? { ...current, lastPage: nextPage } : current);
              if (!opened.id.startsWith('shared-')) {
                setBooks(current => current.map(book => book.id === opened.id ? { ...book, lastPage: nextPage } : book));
                void saveBookLastPage(opened.id, nextPage, userId).catch(error => console.error('EduTrack last-page bookmark save failed:', error));
              }
            }} />
        </div>
      )}
    </section>
  );
}
