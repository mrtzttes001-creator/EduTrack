import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { auth, db } from './firebase';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';

type Props = { children: (user: User) => ReactNode };

const friendlyError = (code: string) => {
  const messages: Record<string, string> = {
    'auth/invalid-email': 'صيغة البريد الإلكتروني غير صحيحة.',
    'auth/user-not-found': 'لا يوجد حساب بهذا البريد الإلكتروني.',
    'auth/wrong-password': 'كلمة المرور غير صحيحة.',
    'auth/invalid-credential': 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
    'auth/email-already-in-use': 'هذا البريد مسجّل مسبقاً. سجّل الدخول بدلاً من إنشاء حساب جديد.',
    'auth/weak-password': 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.',
    'auth/too-many-requests': 'محاولات كثيرة. انتظر قليلاً ثم حاول مجدداً.',
    'auth/network-request-failed': 'تعذر الاتصال بالإنترنت. تحقق من الاتصال وحاول مجدداً.',
    'auth/operation-not-allowed': 'تسجيل البريد وكلمة المرور غير مفعّل في Firebase Authentication.',
    'auth/unauthorized-continue-uri': 'تعذر إرسال رسالة التحقق بسبب إعداد رابط المتابعة في Firebase.',
  };
  return messages[code] || 'تعذّر إتمام العملية. تحقق من البيانات وحاول مجدداً.';
};

export default function AuthGate({ children }: Props) {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [studentName, setStudentName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => onAuthStateChanged(auth, current => {
    setUser(current);
    setChecking(false);
  }), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    const cleanUsername = username.trim().toLowerCase();
    if (mode === 'signup' && !/^[a-z0-9._]{3,20}$/.test(cleanUsername)) {
      setNotice('اسم المستخدم يجب أن يكون من 3 إلى 20 خانة، باستخدام الأحرف الإنجليزية والأرقام والنقطة أو الشرطة السفلية فقط.');
      return;
    }
    if (mode === 'signup' && studentName.trim().length < 3) {
      setNotice('اكتب اسم الطالب ثلاث خانات على الأقل.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(credential.user, { displayName: studentName.trim() });
        const batch = writeBatch(db);
        const profileRef = doc(db, 'studentProfiles', credential.user.uid);
        const usernameRef = doc(db, 'usernames', cleanUsername);
        batch.set(usernameRef, { uid: credential.user.uid, username: cleanUsername, createdAt: serverTimestamp() });
        batch.set(profileRef, {
          uid: credential.user.uid,
          email: credential.user.email || email.trim(),
          name: studentName.trim(),
          username: cleanUsername,
          publicId: `ET-${credential.user.uid}`,
          role: 'student',
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        await sendEmailVerification(credential.user);
        setNotice('أنشأنا حسابك وأرسلنا رابط إثبات الملكية إلى بريدك الإلكتروني. افتح الرسالة ثم اضغط رابط التحقق.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (error) {
      const code = (error as { code?: string }).code || '';
      setNotice(friendlyError(code));
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    if (!user) return;
    setBusy(true);
    setNotice('');
    try {
      await sendEmailVerification(user);
      setNotice('أعدنا إرسال رابط إثبات الملكية. افحص البريد الوارد ومجلد الرسائل غير المرغوب فيها.');
    } catch (error) {
      setNotice(friendlyError((error as { code?: string }).code || ''));
    } finally {
      setBusy(false);
    }
  }

  async function refreshVerification() {
    if (!user) return;
    setBusy(true);
    setNotice('');
    try {
      await reload(user);
      await user.getIdToken(true);
      const refreshedUser = auth.currentUser;
      setUser(refreshedUser);
      setNotice(refreshedUser?.emailVerified
        ? 'تم إثبات ملكية بريدك الإلكتروني. يمكنك الآن الدخول إلى المنصة.'
        : 'لم يتم رصد إثبات البريد بعد. افتح رسالة التحقق أولاً ثم حاول مجدداً.');
    } catch (error) {
      setNotice(friendlyError((error as { code?: string }).code || ''));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    if (!email.trim()) {
      setNotice('اكتب بريدك الإلكتروني أولاً، ثم اضغط نسيت كلمة المرور.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setNotice('أرسلنا رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.');
    } catch (error) {
      setNotice(friendlyError((error as { code?: string }).code || ''));
    } finally {
      setBusy(false);
    }
  }

  if (checking) return (
    <main className="auth-loading-screen" dir="rtl" aria-live="polite" aria-busy="true">
      <section className="auth-loading-card">
        <div className="auth-loading-brand">
          <span className="auth-brand-mark"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
          <div><b>EduTrack</b><small>منصة التعليم المتكاملة</small></div>
        </div>
        <div className="auth-loading-orbit" aria-hidden="true"><span></span><i></i></div>
        <h1>نجهّز مساحتك الدراسية</h1>
        <p>لحظات ونكمل...</p>
        <div className="auth-loading-track" aria-hidden="true"><span></span></div>
      </section>
    </main>
  );
  if (user?.emailVerified) return <>{children(user)}</>;

  if (user && !user.emailVerified) {
    return (
      <main className="auth-screen" dir="rtl">
        <section className="auth-card">
          <div className="auth-brand"><span className="auth-brand-mark"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div><b>EduTrack</b><small>منصة التعليم المتكاملة</small></div></div>
          <div className="auth-heading">
            <span className="section-kicker">خطوة أمان مطلوبة</span>
            <h1>أثبت ملكية بريدك الإلكتروني</h1>
            <p>لن تتمكن من استخدام المنصة أو الوصول إلى بياناتك الدراسية قبل تأكيد ملكية البريد المرتبط بحسابك.</p>
          </div>
          <p className="auth-notice" role="status">الحساب: {user.email || 'بريد إلكتروني غير معروف'}</p>
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          <button className="primary-btn auth-submit" type="button" onClick={resendVerification} disabled={busy}>
            {busy ? 'يرجى الانتظار…' : 'إعادة إرسال رابط التحقق'}
          </button>
          <button className="auth-text-btn" type="button" onClick={refreshVerification} disabled={busy}>
            تحققت من البريد — تحديث الحالة
          </button>
          <div className="auth-switch">
            <button type="button" onClick={() => signOut(auth)} disabled={busy}>تسجيل الخروج</button>
          </div>
          <p className="auth-privacy">افحص البريد الوارد ومجلد الرسائل غير المرغوب فيها.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-screen" dir="rtl">
      <section className="auth-card">
        <div className="auth-brand"><span className="auth-brand-mark"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div><b>EduTrack</b><small>منصة التعليم المتكاملة</small></div></div>
        <div className="auth-heading">
          <span className="section-kicker">مساحة الطالب الخاصة</span>
          <h1>{mode === 'login' ? 'مرحباً بعودتك' : 'أنشئ حسابك'}</h1>
          <p>{mode === 'login' ? 'سجّل الدخول للوصول إلى جدولك وعلاماتك وبياناتك.' : 'أنشئ حساباً لحفظ بياناتك الدراسية بشكل مستقل وآمن.'}</p>
        </div>
        <form onSubmit={submit}>
          {mode === 'signup' && <label className="auth-label">اسم المستخدم
            <input type="text" autoComplete="username" minLength={3} maxLength={20} required value={username} onChange={e => setUsername(e.target.value.replace(/[^a-zA-Z0-9._]/g, '').toLowerCase())} placeholder="مثال: ahmad2026" />
            <small>يجب أن يكون فريداً، ويُستخدم كاسم تعريفي داخل EduTrack.</small>
          </label>}
          {mode === 'signup' && <label className="auth-label">اسم الطالب
            <input type="text" autoComplete="name" maxLength={80} required value={studentName} onChange={e => setStudentName(e.target.value)} placeholder="اكتب الاسم الكامل" />
          </label>}
          <label className="auth-label">البريد الإلكتروني
            <input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" />
          </label>
          <label className="auth-label">كلمة المرور
            <input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required value={password} onChange={e => setPassword(e.target.value)} placeholder="6 أحرف على الأقل" />
          </label>
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          <button className="primary-btn auth-submit" type="submit" disabled={busy}>{busy ? 'يرجى الانتظار…' : mode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب'} <span>←</span></button>
        </form>
        {mode === 'login' && <button className="auth-text-btn" type="button" onClick={resetPassword} disabled={busy}>نسيت كلمة المرور؟</button>}
        <div className="auth-switch">
          {mode === 'login' ? 'ليس لديك حساب؟' : 'لديك حساب بالفعل؟'}
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setNotice(''); }}> {mode === 'login' ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}</button>
        </div>
        <p className="auth-privacy">بيانات كل حساب الدراسيّة منفصلة عن حسابات الطلاب الآخرين.</p>
      </section>
    </main>
  );
}
