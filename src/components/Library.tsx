import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../firebase';

type Book = { id: string; subject: string; name: string; path: string; url: string; size: number; updatedAt?: unknown };
const subjects = [
  { name: 'التربية الإسلامية', icon: 'إس' },
  { name: 'اللغة العربية', icon: 'ع' },
  { name: 'اللغة الإنجليزية', icon: 'EN' },
  { name: 'تاريخ الأردن', icon: 'ت' },
];

export default function Library({ user }: { user: User }) {
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [opened, setOpened] = useState<Book | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    const booksRef = collection(db, 'users', user.uid, 'books');
    return onSnapshot(booksRef, snapshot => {
      setBooks(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as Book)));
      setLoading(false);
    }, error => {
      console.error('EduTrack library load failed:', error);
      setMessage('تعذّر تحميل مكتبتك. تحقق من الاتصال وصلاحيات الحساب.');
      setLoading(false);
    });
  }, [user.uid]);

  async function upload(subject: string, file?: File) {
    if (!file) return;
    setMessage('');
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setMessage('الملف غير صالح. اختر كتاباً بصيغة PDF.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setMessage('حجم الملف أكبر من الحد المسموح (30 ميغابايت).');
      return;
    }
    const existing = books.find(book => book.subject === subject);
    const safeName = file.name.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-100);
    const path = `users/${user.uid}/books/${encodeURIComponent(subject)}/${Date.now()}-${safeName}`;
    setBusy(subject);
    setProgress(0);
    try {
      const task = uploadBytesResumable(ref(storage, path), file, { contentType: 'application/pdf' });
      const snapshot = await new Promise<import('firebase/storage').UploadTaskSnapshot>((resolve, reject) => {
        task.on('state_changed', s => setProgress(Math.round((s.bytesTransferred / s.totalBytes) * 100)), reject, () => resolve(task.snapshot));
      });
      const url = await getDownloadURL(snapshot.ref);
      const id = subject;
      await setDoc(doc(db, 'users', user.uid, 'books', id), {
        subject, name: file.name, path, url, size: file.size, updatedAt: serverTimestamp(),
      });
      if (existing?.path) await deleteObject(ref(storage, existing.path)).catch(error => console.warn('Old personal book cleanup failed:', error));
      setMessage(`تم حفظ كتاب مادة ${subject} في مكتبتك الشخصية.`);
    } catch (error) {
      console.error('EduTrack book upload failed:', error);
      setMessage('تعذّر رفع الكتاب. تحقق من الاتصال وصلاحيات التخزين ثم أعد المحاولة.');
    } finally {
      setBusy('');
      setProgress(0);
      const input = inputs.current[subject];
      if (input) input.value = '';
    }
  }

  async function remove(book: Book) {
    if (!window.confirm(`هل تريد حذف كتاب مادة ${book.subject} من مكتبتك؟`)) return;
    setBusy(book.subject);
    setMessage('');
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'books', book.id));
      await deleteObject(ref(storage, book.path));
      if (opened?.id === book.id) setOpened(null);
      setMessage('تم حذف الكتاب من مكتبتك الشخصية.');
    } catch (error) {
      console.error('EduTrack book delete failed:', error);
      setMessage('تعذّر حذف الكتاب. حاول مرة أخرى.');
    } finally { setBusy(''); }
  }

  return <section className="page-content library-page">
    <div className="page-intro"><span className="section-kicker">YOUR PERSONAL LIBRARY</span><h1>مكتبتي المدرسية</h1><p>ارفع كتبك بصيغة PDF، وستبقى محفوظة في حسابك لتصل إليها من أجهزتك.</p></div>
    <div className="library-private-note">🔒 مكتبتك خاصة بحسابك، ولا تظهر كتبك للطلاب الآخرين.</div>
    <div className="book-grid">{subjects.map(subject => {
      const book = books.find(item => item.subject === subject.name);
      const isBusy = busy === subject.name;
      return <article className="content-card book-card" key={subject.name}>
        <div className="book-cover"><span>{subject.icon}</span><i>GRADE 11</i></div>
        <div className="book-info"><h3>{subject.name}</h3>
          {book ? <><p>{book.name}</p><small>{(book.size / (1024 * 1024)).toFixed(1)} MB · PDF</small><span className="file-status uploaded">تم رفع الكتاب</span></> : <><p>لم تتم إضافة كتاب لهذه المادة بعد.</p><span className="file-status">بانتظار رفع الملف</span></>}
          <div className="book-actions">
            <input ref={el => { inputs.current[subject.name] = el; }} type="file" accept="application/pdf,.pdf" hidden onChange={e => void upload(subject.name, e.target.files?.[0])} />
            <button className="primary-btn book-action" disabled={!!busy} onClick={() => inputs.current[subject.name]?.click()}>{isBusy ? 'جارٍ الرفع…' : book ? 'استبدال الكتاب' : 'إضافة كتاب'}</button>
            {book && <><button className="outline-btn book-action" onClick={() => setOpened(book)}>قراءة الكتاب</button><button className="delete-btn" disabled={!!busy} onClick={() => void remove(book)}>حذف</button></>}
          </div>
          {isBusy && <div className="book-upload-progress"><i style={{ width: progress + '%' }} /></div>}
        </div>
      </article>;
    })}</div>
    {loading && <p className="library-message">جارٍ تحميل مكتبتك…</p>}
    {message && <p className="library-message" role="status">{message}</p>}
    {opened && <div className="pdf-viewer-overlay" role="dialog" aria-modal="true" aria-label={opened.subject}>
      <div className="pdf-viewer-panel"><div className="pdf-viewer-head"><div><b>{opened.subject}</b><small>{opened.name}</small></div><button className="outline-btn" onClick={() => setOpened(null)}>إغلاق ✕</button></div>
        <iframe title={opened.subject} src={opened.url} />
      </div>
    </div>}
  </section>;
}
