import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import type { FormEvent, ReactNode } from 'react';
import {
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  activateSavedAccount,
  auth,
  createAccountSession,
  getSavedAccounts,
  onActiveAuthChanged,
  rememberActiveAccount,
  signInAccount,
  waitForAuthReady,
} from './firebase';
import type { SavedAccount } from './firebase';
import './auth-portal.css';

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
  const [showPassword, setShowPassword] = useState(false);
  const [authTheme, setAuthTheme] = useState<'light' | 'dark'>('light');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() => getSavedAccounts());
  useEffect(() => {
    let alive = true;
    let didConfirmNativeStartup = false;
    let unsubscribeAuth: (() => void) | undefined;
    const attachAuthListener = async () => {
      setChecking(true);
      await waitForAuthReady();
      if (!alive) return;
      unsubscribeAuth?.();
      unsubscribeAuth = onAuthStateChanged(auth, current => {
        // Confirm an OTA bundle only after Firebase has initialized and the
        // initial persisted-auth state has been delivered successfully.
        if (!didConfirmNativeStartup) {
          didConfirmNativeStartup = true;
          if (Capacitor.isNativePlatform()) {
            void CapacitorUpdater.notifyAppReady().catch(error => {
              console.error('[EduTrack] Could not confirm startup after Firebase auth initialized:', error);
            });
          }
        }
        setUser(current);
        setChecking(false);
        if (current) rememberActiveAccount(current);
        setSavedAccounts(getSavedAccounts());
      });
    };
    void attachAuthListener();
    const unsubscribeActive = onActiveAuthChanged(() => { void attachAuthListener(); });
    return () => {
      alive = false;
      unsubscribeActive();
      unsubscribeAuth?.();
    };
  }, []);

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
        const createdUser = await createAccountSession(email.trim(), password);
        await updateProfile(createdUser, { displayName: studentName.trim() });
        // Firestore profile creation is deferred until the email is verified.
        // Keep the requested username on this device, keyed by the Firebase UID.
        localStorage.setItem(`edutrack:pending-username:${createdUser.uid}`, cleanUsername);
        localStorage.setItem(`edutrack:pending-name:${createdUser.uid}`, studentName.trim());
        rememberActiveAccount(createdUser);
        setSavedAccounts(getSavedAccounts());
        await sendEmailVerification(createdUser);
        setNotice('أنشأنا حسابك وأرسلنا رابط إثبات الملكية إلى بريدك الإلكتروني. افتح الرسالة ثم اضغط رابط التحقق.');
      } else {
        await signInAccount(email.trim(), password);
        setSavedAccounts(getSavedAccounts());
      }
    } catch (error) {
      const code = (error as { code?: string }).code || '';
      setNotice(friendlyError(code));
    } finally {
      setBusy(false);
    }
  }

  async function chooseSavedAccount(account: SavedAccount) {
    setBusy(true);
    setNotice('');
    try {
      const selected = await activateSavedAccount(account);
      if (selected) {
        setUser(selected);
        setSavedAccounts(getSavedAccounts());
      } else {
        setEmail(account.email);
        setNotice('هذا الحساب محفوظ، لكن جلسته غير نشطة. أدخل كلمة المرور مرة واحدة لإعادة ربطه على هذا الجهاز.');
      }
    } catch {
      setNotice('تعذر فتح الحساب المحفوظ. جرّب تسجيل الدخول بالبريد وكلمة المرور.');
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
      <main className={`auth-screen auth-portal auth-theme-${authTheme}`} dir="rtl">
        <button
          className="auth-theme-toggle"
          type="button"
          onClick={() => setAuthTheme(current => current === 'light' ? 'dark' : 'light')}
          aria-label={authTheme === 'light' ? 'تفعيل الوضع الداكن' : 'تفعيل الوضع الفاتح'}
          title={authTheme === 'light' ? 'الوضع الداكن' : 'الوضع الفاتح'}
        >
          {authTheme === 'light' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.1 15.2A8.6 8.6 0 0 1 8.8 3.9 8.8 8.8 0 1 0 20.1 15.2Z" fill="currentColor"/></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
          )}
        </button>
        <section className="auth-card auth-verification-card">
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
    <main className={`auth-screen auth-portal auth-theme-${authTheme}`} dir="rtl">
      <button
          className="auth-theme-toggle"
          type="button"
          onClick={() => setAuthTheme(current => current === 'light' ? 'dark' : 'light')}
          aria-label={authTheme === 'light' ? 'تفعيل الوضع الداكن' : 'تفعيل الوضع الفاتح'}
          title={authTheme === 'light' ? 'الوضع الداكن' : 'الوضع الفاتح'}
        >
          {authTheme === 'light' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.1 15.2A8.6 8.6 0 0 1 8.8 3.9 8.8 8.8 0 1 0 20.1 15.2Z" fill="currentColor"/></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
          )}
        </button>
      <section className="auth-card auth-login-card">
        <div className="auth-brand">
          <span className="auth-brand-mark">
            <svg viewBox="0 0 48 48" role="img" aria-label="EduTrack">
              <path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round"/>
              <path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </span>
          <div><b>EduTrack</b><small>المنصة التعليمية الرقمية الأردنية</small></div>
        </div>

        <div className="auth-heading">
          <span className="auth-kicker">مساحتك التعليمية الخاصة</span>
          <h1>{mode === 'login' ? 'مرحباً بعودتك' : 'أنشئ حسابك'}</h1>
          <p>{mode === 'login' ? 'سجّل الدخول للمتابعة والوصول إلى مسارك الدراسي.' : 'أنشئ حسابك وابدأ بتنظيم تجربتك الدراسية.'}</p>
        </div>

        <form className="auth-form" onSubmit={submit}>
          {mode === 'signup' && (
            <label className="auth-label">
              <span>اسم المستخدم</span>
              <input type="text" autoComplete="username" minLength={3} maxLength={20} required value={username} onChange={e => setUsername(e.target.value.replace(/[^a-zA-Z0-9._]/g, '').toLowerCase())} placeholder="مثال: ahmad2026" />
              <small>من 3 إلى 20 خانة، بالأحرف الإنجليزية والأرقام والنقطة أو الشرطة السفلية.</small>
            </label>
          )}
          {mode === 'signup' && (
            <label className="auth-label">
              <span>اسم الطالب</span>
              <input type="text" autoComplete="name" maxLength={80} required value={studentName} onChange={e => setStudentName(e.target.value)} placeholder="اكتب الاسم الكامل" />
            </label>
          )}

          <label className="auth-label auth-field">
            <span>البريد الإلكتروني</span>
            <div className="auth-input-shell">
              <svg className="auth-input-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20c.5-4 3.1-6 7.5-6s7 2 7.5 6Z"/></svg>
              <input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" />
            </div>
          </label>

          <label className="auth-label auth-field">
            <span>كلمة المرور</span>
            <div className="auth-input-shell">
              <svg className="auth-input-icon auth-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10" width="15" height="11" rx="2.2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>
              <input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" />
              <button className="auth-password-toggle" type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>
                {showPassword ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.7a2 2 0 0 0 2.7 2.7"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.7 4.2 9.5 7-.3 1-1.1 2.2-2.3 3.3M6.2 6.3C3.9 7.8 2.8 10.1 2.5 12c.5 2.8 4 7 9.5 7 1.2 0 2.3-.2 3.3-.6"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.3-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.3 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>
                )}
              </button>
            </div>
            {mode === 'signup' && <small>استخدم 6 أحرف على الأقل.</small>}
          </label>

          {mode === 'login' && (
            <div className="auth-form-meta">
              <button className="auth-text-btn" type="button" onClick={resetPassword} disabled={busy}>نسيت كلمة المرور؟</button>
            </div>
          )}

          {notice && <p className="auth-notice" role="status">{notice}</p>}

          <button className="primary-btn auth-submit" type="submit" disabled={busy}>
            <span className="auth-submit-label">{busy ? 'يرجى الانتظار…' : mode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب'}</span>
            <span className="auth-submit-arrow" aria-hidden="true">←</span>
          </button>
        </form>

        {mode === 'login' && savedAccounts.length > 0 && (
          <section className="saved-accounts auth-saved-accounts" aria-label="الحسابات المحفوظة">
            <div className="saved-accounts-heading">
              <b>حسابات محفوظة على هذا الجهاز</b>
              <small>اختر حساباً للمتابعة إذا كانت جلسته ما تزال نشطة.</small>
            </div>
            <div className="saved-accounts-list">
              {savedAccounts.map(account => (
                <button className="saved-account-item" type="button" key={account.appName} onClick={() => void chooseSavedAccount(account)} disabled={busy}>
                  <span className="saved-account-avatar">{(account.displayName || account.email || 'ح').slice(0, 1).toUpperCase()}</span>
                  <span className="saved-account-copy"><b>{account.displayName || 'حساب EduTrack'}</b><small>{account.email}</small></span>
                  <span className="saved-account-arrow">←</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="auth-switch">
          {mode === 'login' ? 'ليس لديك حساب؟' : 'لديك حساب بالفعل؟'}
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setShowPassword(false); setNotice(''); }}>
            {mode === 'login' ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}
          </button>
        </div>

        <p className="auth-privacy"><span className="auth-privacy-mark">✓</span> بياناتك الدراسية محفوظة ضمن حسابك الخاص.</p>
        <div className="auth-portal-footer">تعلّم <i>•</i> نظّم <i>•</i> تقدّم</div>
      </section>
    </main>
  );
}
}