import { useEffect, useRef, useState, type FormEvent } from 'react';
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { deleteObject, getBytes, getStorage, ref, uploadBytes } from 'firebase/storage';
import { db } from '../firebase';
import * as pdfjsLib from 'pdfjs-dist';
import './library-covers.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

type LocalBook = {
  id: string;
  title: string;
  subject: string;
  blob: Blob;
  savedAt: number;
  lastPage?: number;
  storagePath?: string;
  ownerUid?: string;
};

const subjects = [
  { name: 'اللغة العربية', icon: 'ع', art: 'arabic', description: 'لغة الهوية والبيان والإبداع' },
  { name: 'التربية الإسلامية', icon: 'إس', art: 'islamic', description: 'قيم وإيمان ومعرفة لحياة أفضل' },
  { name: 'تاريخ الأردن', icon: 'ت', art: 'history', description: 'رحلة في تاريخ وطننا العريق' },
  { name: 'اللغة الإنجليزية', icon: 'EN', art: 'english', description: 'مهارات لغوية تفتح آفاقاً جديدة' },
];

const DB_NAME = 'EduTrackBooks';
const STORE_NAME = 'offlineBooks';
const MAX_PDF_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PDF_CANVAS_PIXELS = 8_000_000;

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
  const storagePath = 'studentLibraries/' + userId + '/' + book.id + '.pdf';
  const storageRef = ref(getStorage(db.app), storagePath);
  try {
    await uploadBytes(storageRef, book.blob, { contentType: 'application/pdf' });
    await setDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', book.id), {
      title: book.title.slice(0, 180),
      subject: book.subject.slice(0, 80),
      savedAt: book.savedAt,
      lastPage: Math.max(1, Number(book.lastPage) || 1),
      storagePath,
      size: book.blob.size,
      contentType: 'application/pdf',
      updatedAt: serverTimestamp(),
    });
    return { ...book, storagePath };
  } catch (error) {
    await deleteObject(storageRef).catch(() => undefined);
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
    await updateDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', id), {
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
  file: Blob;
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
  const [searchQuery, setSearchQuery] = useState('');
  const [searchPages, setSearchPages] = useState<number[]>([]);
  const [searchIndex, setSearchIndex] = useState(-1);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');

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
        if (!(file instanceof Blob) || file.size < 8) throw new Error('LOCAL_PDF_BLOB_INVALID');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!active) return;
        const header = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
        if (!header.includes('%PDF-')) throw new Error('LOCAL_PDF_HEADER_INVALID');
        loadingTask = pdfjsLib.getDocument({ data: bytes, useSystemFonts: true });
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
          setError('تعذّر فتح نسخة الكتاب المحفوظة. قد تكون النسخة المحلية تالفة أو لم تكتمل مزامنتها. يمكنك إعادة إضافة الملف الأصلي دون حذف النسخة الحالية.');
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

  function submitPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedPage = Number(pageInput.trim());
    if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > (pdfDocument?.numPages || 0)) {
      setPageInput(String(page));
      return;
    }
    changePage(requestedPage);
  }

  async function searchBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = searchQuery.trim().normalize('NFC').toLocaleLowerCase();
    if (!pdfDocument || !term || searchBusy) return;
    setSearchBusy(true);
    setSearchPages([]);
    setSearchIndex(-1);
    setSearchMessage('جارٍ البحث داخل الكتاب…');
    const matches: number[] = [];
    try {
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        try {
          const pdfPage = await pdfDocument.getPage(pageNumber);
          const textContent = await pdfPage.getTextContent();
          const pageText = textContent.items
            .map((item: any) => typeof item.str === 'string' ? item.str : '')
            .join(' ')
            .normalize('NFC')
            .toLocaleLowerCase();
          if (pageText.includes(term)) matches.push(pageNumber);
        } catch (pageError) {
          console.warn('EduTrack could not search PDF page:', pageNumber, pageError);
        }
        if (pageNumber % 12 === 0) {
          setSearchMessage('جارٍ فحص الصفحة ' + pageNumber + ' من ' + pdfDocument.numPages + '…');
          await new Promise(resolve => window.setTimeout(resolve, 0));
        }
      }
      setSearchPages(matches);
      if (matches.length) {
        setSearchIndex(0);
        changePage(matches[0]);
        setSearchMessage('وُجد النص في ' + matches.length + ' صفحة.');
      } else {
        setSearchMessage('لم يتم العثور على هذا النص في الكتاب.');
      }
    } catch (searchError) {
      console.error('EduTrack PDF text search failed:', searchError);
      setSearchMessage('تعذّر البحث في هذا الملف.');
    } finally {
      setSearchBusy(false);
    }
  }

  function moveSearchResult(direction: number) {
    if (!searchPages.length) return;
    const nextIndex = (searchIndex + direction + searchPages.length) % searchPages.length;
    setSearchIndex(nextIndex);
    changePage(searchPages[nextIndex]);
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
        <form className="pdf-reader-search" onSubmit={searchBook}>
          <span className="pdf-reader-search-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            value={searchQuery}
            onChange={event => setSearchQuery(event.target.value)}
            placeholder="ابحث داخل الكتاب…"
            aria-label="ابحث داخل الكتاب"
            disabled={!pdfDocument || searchBusy}
          />
          <button type="submit" disabled={!pdfDocument || searchBusy || !searchQuery.trim()}>
            {searchBusy ? '…' : 'بحث'}
          </button>
          <div className="pdf-reader-search-results">
            <button type="button" onClick={() => moveSearchResult(-1)} disabled={!searchPages.length || searchBusy} aria-label="نتيجة البحث السابقة">↑</button>
            <span>{searchIndex >= 0 ? (searchIndex + 1) + '/' + searchPages.length : '—'}</span>
            <button type="button" onClick={() => moveSearchResult(1)} disabled={!searchPages.length || searchBusy} aria-label="نتيجة البحث التالية">↓</button>
          </div>
        </form>
        <div className="pdf-reader-search-status" aria-live="polite">{searchMessage}</div>
      </header>

      <main className="pdf-reader-stage-wrap">
        {loading && <p className="pdf-reader-state">جارٍ فتح {title}…</p>}
        {error && <div className="pdf-reader-state pdfjs-error" role="alert">{error}</div>}
        <div className="pdfjs-page pdf-reader-stage" ref={pageContainerRef}>
          <canvas ref={canvasRef} aria-label={'صفحة ' + page + ' من ' + title} />
        </div>
      </main>

      <footer className="pdf-reader-bottom-bar">
        <button type="button" className="pdf-reader-page-button" disabled={!pdfDocument || page <= 1} onClick={() => changePage(page - 1)}>السابق</button>
        <form className="pdfjs-page-jump pdf-reader-page-jump" onSubmit={submitPage}>
          <label htmlFor="edutrack-page-number">الصفحة</label>
          <input id="edutrack-page-number" type="number" inputMode="numeric" min="1" max={pdfDocument?.numPages || 1}
            value={pageInput} onChange={event => setPageInput(event.target.value)}
            onBlur={() => { if (!pageInput.trim()) setPageInput(String(page)); }}
            aria-label="اكتب رقم الصفحة للانتقال إليها" />
          <span>من {pdfDocument?.numPages || '—'}</span>
          <button className="pdf-reader-go" type="submit" disabled={!pdfDocument}>اذهب</button>
        </form>
        <button type="button" className="pdf-reader-page-button" disabled={!pdfDocument || page >= pdfDocument.numPages} onClick={() => changePage(page + 1)}>التالي</button>
      </footer>
    </div>
  );
}

export default function Library({ userId, initialSubject = null }: { userId: string; initialSubject?: string | null }) {
  const [books, setBooks] = useState<LocalBook[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [cloudSyncStatus, setCloudSyncStatus] = useState('جارٍ فحص المكتبة السحابية...');
  const cloudSyncBusyRef = useRef(false);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(() =>
    initialSubject && subjects.some(subject => subject.name === initialSubject) ? initialSubject : null,
  );
  const [opened, setOpened] = useState<{ id: string; title: string; blob: Blob; lastPage: number } | null>(null);

  useEffect(() => {
    setSelectedSubject(initialSubject && subjects.some(subject => subject.name === initialSubject) ? initialSubject : null);
  }, [initialSubject]);

  useEffect(() => {
    requestPersistentLocalStorage();
    let active = true;
    let latestDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
    let pendingSync = false;

    async function synchronizeCloudBooks(docs: Array<{ id: string; data: Record<string, unknown> }>) {
      if (cloudSyncBusyRef.current) { pendingSync = true; return; }
      cloudSyncBusyRef.current = true;
      try {
        let localBooks = await getLocalBooks(userId);
        setBooks(localBooks);

        let syncFailures = 0;
        const cloudIds = new Set(docs.map(item => item.id));
        for (const remote of docs) {
          try {
          const data = remote.data;
          const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
          if (!storagePath || !storagePath.startsWith('studentLibraries/' + userId + '/')) continue;
          const existing = localBooks.find(book => book.id === remote.id && book.ownerUid === userId);
          if (!existing) {
            const bytes = await getBytes(ref(getStorage(db.app), storagePath), MAX_PDF_FILE_BYTES);
            const restored: LocalBook = {
              id: remote.id,
              ownerUid: userId,
              title: typeof data.title === 'string' ? data.title : 'كتاب EduTrack.pdf',
              subject: typeof data.subject === 'string' ? data.subject : 'اللغة العربية',
              blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
              savedAt: Number(data.savedAt) || Date.now(),
              lastPage: Math.max(1, Number(data.lastPage) || 1),
              storagePath,
            };
            await saveLocalBook(restored);
            localBooks = [...localBooks, restored];
          } else {
            const cloudPage = Math.max(1, Number(data.lastPage) || 1);
            if (existing.storagePath !== storagePath || existing.lastPage !== cloudPage) {
              const updated = { ...existing, storagePath, lastPage: cloudPage };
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
          if (book.ownerUid !== userId) continue; // Pre-cloud local books remain device-only until explicitly re-added.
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
          setCloudSyncStatus(syncFailures ? 'بعض الكتب لم تتزامن؛ بقيت النسخ المحلية متاحة دون إنترنت.' : 'تمت مزامنة المكتبة مع حسابك.');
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

    const unsubscribe = onSnapshot(collection(db, 'studentWorkspace', userId, 'libraryBooks'), snapshot => {
      latestDocs = snapshot.docs.map(item => ({ id: item.id, data: item.data() }));
      void synchronizeCloudBooks(latestDocs);
    }, error => {
      console.error('[EduTrack] Cloud library listener failed:', error);
      if (active) setCloudSyncStatus('تعذّر الاتصال بالمكتبة السحابية؛ يمكنك استخدام النسخ المحلية.');
    });
    const retryWhenOnline = () => { void synchronizeCloudBooks(latestDocs); };
    window.addEventListener('online', retryWhenOnline);

    getLocalBooks(userId).then(saved => {
      if (active) setBooks(saved);
    }).catch(error => {
      console.error('EduTrack local library load failed:', error);
      if (active) setMessage('تعذّر فتح مساحة الكتب المحلية. أغلق التطبيق وافتحه مجدداً، ثم حاول مرة أخرى.');
    }).finally(() => { if (active) setLoading(false); });

    return () => { active = false; unsubscribe(); window.removeEventListener('online', retryWhenOnline); };
  }, [userId]);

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
          try {
            const cloudBook = await uploadBookToCloud(userId, newBook);
            await saveLocalBook(cloudBook);
          } catch (cloudError) {
            console.warn('[EduTrack] PDF saved locally but cloud upload failed:', cloudError);
            setCloudSyncStatus('تم حفظ بعض الكتب على الجهاز فقط؛ لم تكتمل المزامنة السحابية.');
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
    if (!window.confirm('حذف "' + book.title + '" من جميع أجهزتك؟')) return;
    try {
      if (book.ownerUid && book.ownerUid !== userId) throw new Error('BOOK_OWNER_MISMATCH');
      if (book.storagePath) {
        await deleteObject(ref(getStorage(db.app), book.storagePath));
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
    if (!(book.blob instanceof Blob) || book.blob.size < 8) {
      setMessage('تعذّر فتح النسخة المحلية لهذا الكتاب لأنها فارغة أو غير مكتملة. أعد إضافة ملف PDF الأصلي.');
      return;
    }
    setOpened({ id: book.id, title: book.title, blob: book.blob, lastPage: book.lastPage || 1 });
  }

  const selectedSubjectDetails = subjects.find(subject => subject.name === selectedSubject) || null;

  return (
    <section className="page-content library-page">
      <div className="page-intro">
        <span className="section-kicker">EDUTRACK DIGITAL LIBRARY</span>
        <h1>المكتبة المدرسية</h1>
        <p>أضف كتبك الدراسية ورتّبها حسب المادة. تُحفظ نسخة محلية للعمل دون إنترنت وتُزامَن نسخة احتياطية خاصة بحسابك.</p>
      </div>

      <div className="library-private-note">
        تُحفظ نسخة محلية للقراءة دون إنترنت، وتُزامَن ملفات PDF مع مساحة Firebase الخاصة بحسابك عند توفر الاتصال.
        <small>{cloudSyncStatus}</small>
      </div>

      {!selectedSubject && (
        <div className="library-subject-grid">
          {subjects.map(subject => {
            const count = books.filter(book => book.subject === subject.name).length;
            return (
              <article className="library-subject-tile" key={subject.name}>
                <div className={`library-subject-art library-subject-art--${subject.art}`}>
                  <span className="library-subject-emblem">{subject.icon}</span>
                  <div className="library-subject-art-copy">
                    <small>EDUTRACK · GRADE 11</small>
                    <strong>{subject.name}</strong>
                    <p>{subject.description}</p>
                  </div>
                </div>
                <div className="library-subject-tile-footer">
                  <span>{count} {count === 1 ? 'كتاب محفوظ' : 'كتب محفوظة'}</span>
                  <button className="primary-btn book-action" onClick={() => setSelectedSubject(subject.name)}>عرض الكتب <span>←</span></button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selectedSubject && selectedSubjectDetails && (
        <section className="library-selected-section">
          <div className={`library-selected-hero library-subject-art library-subject-art--${selectedSubjectDetails.art}`}>
            <span className="library-subject-emblem">{selectedSubjectDetails.icon}</span>
            <div className="library-subject-art-copy">
              <small>EDUTRACK DIGITAL LIBRARY</small>
              <strong>{selectedSubjectDetails.name}</strong>
              <p>{selectedSubjectDetails.description}</p>
            </div>
            <button type="button" className="library-back-button" onClick={() => setSelectedSubject(null)}>← جميع المواد</button>
          </div>

          <div className="section-heading library-books-heading">
            <div><span className="section-kicker">كتبك ومصادرك</span><h2>مكتبة {selectedSubjectDetails.name}</h2></div>
            <span className="muted-date">{books.filter(book => book.subject === selectedSubject).length} كتاب</span>
          </div>

          <label className="primary-btn book-action private-upload-label">
            {saving ? 'جارٍ الحفظ على الجهاز ' + saveProgress + '%' : '＋ إضافة كتاب PDF من الجهاز'}
            <input
              type="file"
              accept="application/pdf,.pdf"
              multiple
              disabled={saving}
              onChange={event => {
                const files = Array.from(event.currentTarget.files || []);
                event.currentTarget.value = '';
                void addBooksFromDevice(selectedSubject, files);
              }}
            />
          </label>

          <div className="library-book-grid">
            {books.filter(book => book.subject === selectedSubject).map(book => (
              <article className="library-book-card" key={book.id}>
                <div className={`library-book-cover library-cover--${selectedSubjectDetails.art}`}>
                  <small>EDUTRACK · مكتبة الطالب</small>
                  <span className="library-book-cover-mark" aria-hidden="true">{selectedSubjectDetails.icon}</span>
                  <strong>{book.title.replace(/\.pdf$/i, '')}</strong>
                  <em>{selectedSubjectDetails.name}</em>
                  <span className="library-book-cover-bottom">EDU · {new Date(book.savedAt).getFullYear()}</span>
                </div>
                <div className="library-book-details">
                  <p>ملف PDF · {formatSize(book.blob.size)}</p>
                  <small>أُضيف في {new Date(book.savedAt).toLocaleDateString('ar-JO')}</small>
                  {book.lastPage && book.lastPage > 1 && <small>آخر صفحة وصلت إليها: {book.lastPage}</small>}
                  <div className="book-actions">
                    <button className="primary-btn book-action" onClick={() => openBook(book)}>فتح وقراءة</button>
                    <button className="outline-btn book-action" onClick={() => void removeBook(book)}>حذف</button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {!books.some(book => book.subject === selectedSubject) && (
            <div className="library-empty-card">
              <span aria-hidden="true">▤</span>
              <b>لا توجد كتب في هذا القسم بعد</b>
              <p>أضف كتاب PDF من جهازك لتظهر له بطاقة غلاف خاصة هنا.</p>
            </div>
          )}
        </section>
      )}

      {loading && <p className="library-message">جارٍ فحص الكتب المحفوظة على هذا الجهاز…</p>}
      {message && <p className="library-message" role="status">{message}</p>}

      {opened && (
        <div className="pdf-viewer-overlay" role="dialog" aria-modal="true" aria-label={opened.title}>
          <PdfReader key={opened.id} file={opened.blob} title={opened.title} initialPage={opened.lastPage}
            onClose={() => setOpened(null)}
            onPageChange={nextPage => {
              setOpened(current => current?.id === opened.id ? { ...current, lastPage: nextPage } : current);
              setBooks(current => current.map(book => book.id === opened.id ? { ...book, lastPage: nextPage } : book));
              void saveBookLastPage(opened.id, nextPage, userId).catch(error => console.error('EduTrack last-page bookmark save failed:', error));
            }} />
        </div>
      )}
    </section>
  );
}
