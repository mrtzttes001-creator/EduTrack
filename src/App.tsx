import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { syncUpdateBackgroundPreferences } from './update-background';
import { installScopedCopyBehavior } from './copy-behavior';
import type { User } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  activateSavedAccount,
  db,
  getSavedAccounts,
  prepareNewAccount,
} from './firebase';
import type { SavedAccount } from './firebase';
import { DEFAULT_SCHOOL_DIRECTORY, resolveSubjectName, normalizeSchoolDirectory } from './school-directory';
import type { SchoolDirectory } from './school-directory';
const DayInfoPanel = lazy(() => import('./components/DayInfoPanel'));
import TomorrowSchedule from './components/TomorrowSchedule';
const UpdateCenter = lazy(() => import('./components/UpdateCenter'));
import LiveUpdateNotice from './LiveUpdateNotice';
const Library = lazy(() => import('./components/Library'));
const SettingsCenter = lazy(() => import('./components/SettingsCenter'));
const AlarmCenter = lazy(() => import('./components/AlarmCenter'));
const AdminGrades = lazy(() => import('./components/AdminGrades'));
const AdminTeachers = lazy(() => import('./components/AdminTeachers'));
const AdminBusinessUnits = lazy(() => import('./components/AdminLearningManager').then(module => ({ default: module.AdminBusinessUnits })));
const AdminFinalExams = lazy(() => import('./components/AdminLearningManager').then(module => ({ default: module.AdminFinalExams })));
const StudentBusinessUnits = lazy(() => import('./components/StudentPublishedContent').then(module => ({ default: module.StudentBusinessUnits })));
const StudentFinalExams = lazy(() => import('./components/StudentPublishedContent').then(module => ({ default: module.StudentFinalExams })));
import './components/alarm.css';

const UpdateCheckNative = registerPlugin<{
  consumePendingNotificationRoute(): Promise<{ route: string }>;
}>('UpdateCheckNative');

type Page = 'dashboard' | 'timetable' | 'btec' | 'grades' | 'performance' | 'teachers' | 'library' | 'alarm' | 'updates' | 'final-exams' | 'admin' | 'admin-units' | 'admin-exams' | 'admin-teachers' | 'settings';
type Grade = { id: string; subject: string; title: string; date: string; mark: number; total: number; note: string; type: string };

const ADMIN_EMAIL = 'hsamalsmwr0@gmail.com';

function formatScore(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return String(rounded);
}

function sumGradeScores(grades: Grade[]): { mark: number; total: number } {
  return grades.reduce((sum, grade) => {
    const mark = Number(grade.mark);
    const total = Number(grade.total);
    if (Number.isFinite(mark) && Number.isFinite(total) && mark >= 0 && total > 0 && mark <= total) {
      sum.mark += mark;
      sum.total += total;
    }
    return sum;
  }, { mark: 0, total: 0 });
}

const nav: { id: Page; label: string; short: string }[] = [
  { id: 'dashboard', label: 'الرئيسية', short: '01' },
  { id: 'timetable', label: 'الجدول', short: '02' },
  { id: 'btec', label: 'مسار الأعمال', short: '03' },
  { id: 'grades', label: 'العلامات', short: '04' },
  { id: 'performance', label: 'التحصيل', short: '05' },
  { id: 'teachers', label: 'المعلمون', short: '06' },
  { id: 'library', label: 'المكتبة', short: '07' },
  { id: 'alarm', label: 'المنبّه الدراسي', short: '08' },
  { id: 'final-exams', label: 'الامتحانات النهائية', short: '09' },
];

const timetable = [
  { day: 'الأحد', lessons: ['اللغة العربية', 'اللغة الإنجليزية', 'استكشاف الأعمال', 'استكشاف الأعمال', 'استكشاف الأعمال', 'استكشاف الأعمال'] },
  { day: 'الاثنين', lessons: ['تاريخ الأردن', 'اللغة الإنجليزية', 'التربية الإسلامية', 'تمويل الأعمال', 'تمويل الأعمال', 'تمويل الأعمال'] },
  { day: 'الثلاثاء', lessons: ['استكشاف الأعمال', 'استكشاف الأعمال', 'استكشاف الأعمال', 'اللغة العربية', 'التربية الإسلامية', 'اللغة الإنجليزية'] },
  { day: 'الأربعاء', lessons: ['تمويل الأعمال', 'تمويل الأعمال', 'اللغة العربية', 'تاريخ الأردن', 'اللغة الإنجليزية'] },
  { day: 'الخميس', lessons: ['اللغة الإنجليزية', 'التربية الإسلامية', 'الحاسوب', 'الحاسوب', 'تمويل الأعمال'] },
];

const tasks = [
  { title: 'تمرين 1.1: تقرير مقارنة مؤسستي أعمال', criteria: 'A.P1 · A.P2 · A.M1 · B.P3 · B.M2 · AB.D1', detail: 'قارن بين شركتين: السمات والغايات والأهداف، أصحاب المصلحة وتأثيرهم، الهيكل التنظيمي، وتقييم أسباب نجاح كل شركة.' },
  { title: 'تمرين 1.2: تقرير تحليل بيئة الأعمال والسوق', criteria: 'C.P4 · C.P5 · C.M3', detail: 'تحليل شامل باستخدام SWOT وPESTLE، هيكل السوق، العرض والطلب، وتقييم تأثير العوامل على الشركة.' },
  { title: 'تمرين 1.3: عرض تقييمي حول الابتكار والتطوير', criteria: 'C.P4 · C.M3 · C.D2', detail: 'دور الابتكار في استمرارية الشركة، تقييم نجاح حالات الابتكار، وكيف استخدمت الشركة الابتكار لمراجعة تقلبات السوق.' },
];





function taskStorageKey(uid: string): string {
  return `edu_tasks:${uid}`;
}

function readTasks(uid: string): Record<number, string> {
  try {
    const value = JSON.parse(localStorage.getItem(taskStorageKey(uid)) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<number, string>
      : {};
  } catch {
    return {};
  }
}
function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    home: 'M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6',
    calendar: 'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16',
    book: 'M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 0 4 22zM4 4.5V22',
    chart: 'M4 19V5M4 19h17M8 15l3-4 3 2 5-7',
    users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 8v6M23 11h-6',
    award: 'm12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    bookOpen: 'M3 5.5A2.5 2.5 0 0 1 5.5 3H12v17H5.5A2.5 2.5 0 0 0 3 22zM21 5.5A2.5 2.5 0 0 0 18.5 3H12v17h6.5a2.5 2.5 0 0 1 2.5 2z',
    refresh: 'M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3',
    alarm: 'M12 8v4l2.5 2.5M5.6 3.8 3 6.5M18.4 3.8 21 6.5M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="nav-icon"><path d={paths[name] || paths.home} /></svg>;
}

export default function App({ user }: { user: User }) {
  const isAdmin = user.email?.trim().toLowerCase() === ADMIN_EMAIL;
  const [page, setPage] = useState<Page>(isAdmin ? 'admin' : 'dashboard');
  const [grades, setGrades] = useState<Grade[]>([]);
  const [gradesError, setGradesError] = useState('');
  const [studentName, setStudentName] = useState(user.displayName || '');
  const [taskState, setTaskState] = useState<Record<number, string>>({});
  const [cloudReady, setCloudReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState('جارٍ تحميل بياناتك…');
  const initializedRef = useRef(false);
  const taskStateRef = useRef<Record<number, string>>({});
  const [mobileMenu, setMobileMenu] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(() => {
    try { return Boolean(localStorage.getItem('edutrack:update-available')); } catch { return false; }
  });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [schoolDirectory, setSchoolDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [schoolDirectoryError, setSchoolDirectoryError] = useState('');
  useEffect(() => installScopedCopyBehavior(), []);

  const gradeTotals = useMemo(() => sumGradeScores(grades), [grades]);
  const totalScoreLabel = gradeTotals.total > 0 ? `${formatScore(gradeTotals.mark)} / ${formatScore(gradeTotals.total)}` : '—';
  const timetableForDisplay = useMemo(() => timetable.map(day => ({
    ...day, lessons: day.lessons.map(lesson => resolveSubjectName(lesson, schoolDirectory.subjects)),
  })), [schoolDirectory.subjects]);
  const alarmSubjectsForUser = useMemo(() => [...new Set([
    ...timetableForDisplay.flatMap(day => day.lessons),
    resolveSubjectName('مذاكرة عامة', schoolDirectory.subjects),
    ...schoolDirectory.subjects.map(subject => subject.name),
  ])], [timetableForDisplay, schoolDirectory.subjects]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let notificationListener: { remove: () => Promise<void> } | undefined;

    void LocalNotifications.addListener('localNotificationActionPerformed', event => {
      if (event.notification.extra?.route !== 'updates') return;
      setPage('updates');
      setMobileMenu(false);
    }).then(listener => {
      if (active) notificationListener = listener;
      else void listener.remove();
    }).catch(error => {
      console.warn('[EduTrack] Could not attach update notification listener:', error);
    });

    return () => {
      active = false;
      if (notificationListener) void notificationListener.remove();
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    syncUpdateBackgroundPreferences();

    let active = true;
    const consumeNotificationRoute = async () => {
      try {
        const result = await UpdateCheckNative.consumePendingNotificationRoute();
        if (active && result.route === 'updates') {
          setPage('updates');
          setMobileMenu(false);
        }
      } catch (error) {
        console.warn('[EduTrack] Could not consume notification route:', error);
      }
    };

    void consumeNotificationRoute();
    const appStateListener = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void consumeNotificationRoute();
    });

    return () => {
      active = false;
      void appStateListener.then(listener => listener.remove());
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let appStateListener: { remove: () => Promise<void> } | undefined;

    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) syncUpdateBackgroundPreferences();
    }).then(listener => {
      if (active) appStateListener = listener;
      else void listener.remove();
    }).catch(error => {
      console.warn('[EduTrack] Could not attach background preference sync listener:', error);
    });

    return () => {
      active = false;
      if (appStateListener) void appStateListener.remove();
    };
  }, []);

  useEffect(() => {
    const handleUpdateAvailability = (event: Event) => {
      const detail = (event as CustomEvent<{ available?: boolean }>).detail;
      setUpdateAvailable(detail?.available === true);
    };
    window.addEventListener('edutrack:update-availability', handleUpdateAvailability);
    return () => window.removeEventListener('edutrack:update-availability', handleUpdateAvailability);
  }, []);

  useEffect(() => {
    const directoryRef = doc(db, 'schoolDirectory', 'main');
    return onSnapshot(directoryRef, snapshot => {
      setSchoolDirectoryError('');
      if (snapshot.exists()) setSchoolDirectory(normalizeSchoolDirectory(snapshot.data()));
      else {
        setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
        setSchoolDirectoryError('لم يتم نشر دليل المعلمين بعد. اطلب من المدير حفظ التغييرات ونشر قواعد Firestore.');
      }
    }, error => {
      console.warn('EduTrack school directory listener failed:', error);
      setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
      const code = (error as { code?: string }).code || '';
      setSchoolDirectoryError(code === 'permission-denied'
        ? 'تعذّر تحميل قائمة المعلمين بسبب صلاحيات قاعدة البيانات. يجب نشر قواعد Firestore المحدّثة على مشروع edutrack-13bae.'
        : 'تعذّر تحديث قائمة المعلمين. تحقق من الاتصال بالإنترنت ثم أعد فتح الصفحة.');
    });
  }, [user.uid]);

  useEffect(() => {
    if (isAdmin) return;
    const openAlarms = () => { setPage('alarm'); setMobileMenu(false); };
    window.addEventListener('edutrack:open-alarms', openAlarms);
    return () => window.removeEventListener('edutrack:open-alarms', openAlarms);
  }, [isAdmin]);

  // Native Android behavior: match the dark EduTrack shell and handle the system back button.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    void StatusBar.setStyle({ style: Style.Light });
    void StatusBar.setBackgroundColor({ color: '#09151d' });

    const homePage: Page = isAdmin ? 'admin' : 'dashboard';
    const backButtonListener = CapacitorApp.addListener('backButton', () => {
      if (mobileMenu) {
        setMobileMenu(false);
      } else if (page !== homePage) {
        setPage(homePage);
      } else {
        void CapacitorApp.exitApp();
      }
    });

    return () => {
      void backButtonListener.then(listener => listener.remove());
    };
  }, [mobileMenu, page, isAdmin]);

  // Keep private task progress in each student's own document. Grades are now
  // read from the manager-controlled records collection and are never written here.
  useEffect(() => {
    const dataRef = doc(db, 'users', user.uid, 'private', 'studentData');
    let active = true;
    initializedRef.current = false;
    setCloudReady(false);
    setSyncStatus('جارٍ تحميل بياناتك…');

    const unsubscribe = onSnapshot(dataRef, async snapshot => {
      if (!active) return;
      try {
        if (!initializedRef.current) {
          initializedRef.current = true;
          const initialTasks = snapshot.exists()
            && snapshot.data().taskState
            && typeof snapshot.data().taskState === 'object'
            ? snapshot.data().taskState as Record<number, string>
            : readTasks(user.uid);
          taskStateRef.current = initialTasks;
          setTaskState(initialTasks);

          if (!snapshot.exists()) {
            await setDoc(dataRef, { taskState: initialTasks, updatedAt: serverTimestamp() }, { merge: true });
          }
          localStorage.setItem('edu_cloud_migration_v1', 'done');
          if (active) {
            setCloudReady(true);
            setSyncStatus('متصل · بياناتك محفوظة سحابياً');
          }
          return;
        }

        if (!snapshot.metadata.hasPendingWrites && snapshot.exists()) {
          const remoteTasks = snapshot.data().taskState && typeof snapshot.data().taskState === 'object'
            ? snapshot.data().taskState as Record<number, string>
            : {};
          if (JSON.stringify(remoteTasks) !== JSON.stringify(taskStateRef.current)) {
            taskStateRef.current = remoteTasks;
            setTaskState(remoteTasks);
          }
        }
      } catch (error) {
        console.error('EduTrack cloud initialization failed:', error);
        if (active) setSyncStatus('تعذّر تحميل بياناتك · تحقق من قواعد Firestore');
      }
    }, error => {
      console.error('EduTrack Firestore listener failed:', error);
      if (active) setSyncStatus('تعذّر الاتصال بقاعدة البيانات');
    });

    return () => { active = false; unsubscribe(); };
  }, [user.uid]);

  useEffect(() => {
    if (!cloudReady) return;
    taskStateRef.current = taskState;
    try {
      localStorage.setItem(taskStorageKey(user.uid), JSON.stringify(taskState));
    } catch (storageError) {
      console.warn('EduTrack local task cache unavailable:', storageError);
    }

    // Debounce cloud writes while the student is rapidly changing task states.
    const timer = window.setTimeout(() => {
      const dataRef = doc(db, 'users', user.uid, 'private', 'studentData');
      setDoc(dataRef, { taskState, updatedAt: serverTimestamp() }, { merge: true })
        .then(() => setSyncStatus('متصل · بياناتك محفوظة سحابياً'))
        .catch(error => {
          console.error('EduTrack task save failed:', error);
          setSyncStatus('تعذّر حفظ التغييرات · تحقق من الاتصال');
        });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [taskState, cloudReady, user.uid]);

  // A profile is created once for every student account. The account manager
  // can then assign or correct the student's display name.
  useEffect(() => {
    if (isAdmin) return;
    const profileRef = doc(db, 'studentProfiles', user.uid);
    const pendingNameKey = `edutrack:pending-name:${user.uid}`;
    const fallbackName = user.displayName?.trim() || localStorage.getItem(pendingNameKey)?.trim() || '';
    const unsubscribe = onSnapshot(profileRef, snapshot => {
      const pendingKey = `edutrack:pending-username:${user.uid}`;
      const pendingUsername = localStorage.getItem(pendingKey)?.trim().toLowerCase() || '';
      const legacyUsername = `student_${user.uid.slice(0, 12).toLowerCase()}`;

      if (snapshot.exists()) {
        const profile = snapshot.data();
        const storedName = typeof profile.name === 'string' ? profile.name.trim() : '';
        const isPlaceholderName = !storedName || storedName === 'غير محدد' || storedName === 'اسم غير محدد';
        const resolvedName = !isPlaceholderName ? storedName : (fallbackName || storedName);
        setStudentName(resolvedName);

        const username = typeof profile.username === 'string' && profile.username
          ? profile.username
          : (pendingUsername || legacyUsername);
        const needsIdentityMigration = !profile.username || !profile.publicId;        const needsNameRepair = isPlaceholderName && !!fallbackName;

        if (needsIdentityMigration || needsNameRepair) {
          void (async () => {
            const usernameRef = doc(db, 'usernames', username);
            let usernameAlreadyOwned = false;
            try {
              const usernameSnapshot = await getDoc(usernameRef);
              usernameAlreadyOwned = usernameSnapshot.exists();
            } catch (readError) {
              const code = (readError as { code?: string }).code || '';
              // Other users' username claims are intentionally unreadable.
              // For a missing/unreadable claim, attempt an atomic create; Firestore
              // rules reject it if another account already owns that username.
              if (code !== 'permission-denied') throw readError;
            }
            const migration = writeBatch(db);
            if (!usernameAlreadyOwned) {
              migration.set(usernameRef, {
                uid: user.uid, username, createdAt: serverTimestamp(),
              });
            }
            const updates: Record<string, string> = {
              username,
              publicId: profile.publicId || `ET-${user.uid}`,
            };
            if (needsNameRepair) updates.name = fallbackName;
            migration.update(profileRef, updates);
            await migration.commit();
            localStorage.removeItem(pendingKey);
            localStorage.removeItem(pendingNameKey);
            setStudentName(resolvedName);
          })().catch(error => {
            console.error('EduTrack student identity/name migration failed:', error);
            setSyncStatus('تعذّر استكمال بيانات الاسم والهوية · تحقق من توفر اسم المستخدم');
          });
        } else if (pendingUsername || localStorage.getItem(pendingNameKey)) {
          localStorage.removeItem(pendingKey);
          if (!isPlaceholderName || fallbackName) localStorage.removeItem(pendingNameKey);
        }
        return;
      }

      const username = pendingUsername || legacyUsername;
      const batch = writeBatch(db);
      batch.set(doc(db, 'usernames', username), {
        uid: user.uid, username, createdAt: serverTimestamp(),
      });
      batch.set(profileRef, {
        uid: user.uid,
        email: user.email || '',
        name: fallbackName || 'غير محدد',
        username,
        publicId: `ET-${user.uid}`,
        role: 'student',
        createdAt: serverTimestamp(),
      });
      void batch.commit().then(() => {
        localStorage.removeItem(pendingKey);
        localStorage.removeItem(pendingNameKey);
      }).catch(error => {
        console.error('EduTrack student profile creation failed:', error);
        setSyncStatus('تعذّر إنشاء ملف الطالب · قد يكون اسم المستخدم مستخدماً مسبقاً');
      });
    }, error => {
      console.error('EduTrack student profile listener failed:', error);
      setSyncStatus('تعذّر تحميل اسم الطالب · تحقق من قواعد Firestore');
    });
    return () => unsubscribe();
  }, [user.uid, user.email, user.displayName, isAdmin]);

  // Students have read-only access to their own grade documents.
  useEffect(() => {
    if (isAdmin) return;
    setGradesError('');
    const gradesCollection = collection(db, 'studentRecords', user.uid, 'grades');
    const unsubscribe = onSnapshot(gradesCollection, snapshot => {
      setGradesError('');
      const rows = snapshot.docs.map(item => {
        const data = item.data();
        return {
          id: item.id,
          subject: typeof data.subject === 'string' ? data.subject : '',
          title: typeof data.title === 'string' ? data.title : '',
          date: typeof data.date === 'string' ? data.date : '',
          mark: Number(data.mark),
          total: Number(data.total),
          note: typeof data.note === 'string' ? data.note : '',
          type: typeof data.type === 'string' ? data.type : '',
        } as Grade;
      });
      rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      setGrades(rows);
    }, error => {
      console.error('EduTrack grade listener failed:', error);
      setGradesError((error as { code?: string }).code === 'permission-denied'
        ? 'رفضت قواعد Firestore قراءة علامات هذا الحساب. يجب نشر ملف firestore.rules المحدّث على مشروع edutrack-13bae.'
        : 'تعذّر الاتصال بسجل العلامات. تحقق من اتصال الإنترنت ثم أعد فتح الصفحة.');
      setSyncStatus('تعذّر تحميل العلامات · تحقق من الاتصال والصلاحيات');
    });
    return () => unsubscribe();
  }, [user.uid, isAdmin]);

  async function openAccountMenu() {
    setSavedAccounts(getSavedAccounts());
    setAccountMenuOpen(value => !value);
  }
  async function chooseAccount(account: SavedAccount) {
    setAccountMenuOpen(false);
    if (switchingAccount || account.uid === user.uid) return;
    setSwitchingAccount(true);
    try {
      await activateSavedAccount(account);
    } catch (error) {
      console.error('EduTrack saved account switch failed:', error);
      setSyncStatus('تعذّر تحديث الحساب. حاول مرة أخرى.');
    } finally {
      setSwitchingAccount(false);
    }
  }
  async function addAnotherAccount() {
    setAccountMenuOpen(false);
    try {
      await prepareNewAccount();
    } catch (error) {
      console.error('EduTrack add account failed:', error);
      setSyncStatus('تعذّر فتح إضافة حساب');
    }
  }

  function go(next: Page) {
    setPage(current => current === next ? current : next);
    setMobileMenu(false);
    // Avoid long main-thread scroll animations when changing sections on mobile.
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function toggleTaskCompleted(index: number) {
    setTaskState(current => ({
      ...current,
      [index]: current[index] === 'مكتمل' ? 'قيد العمل' : 'مكتمل',
    }));
  }

  const visibleNav = isAdmin ? [
    { id: 'admin' as Page, label: 'الطلاب والعلامات', short: '01' },
    { id: 'admin-units' as Page, label: 'إدارة وحدات الأعمال', short: '02' },
    { id: 'admin-exams' as Page, label: 'الامتحانات النهائية', short: '03' },
    { id: 'admin-teachers' as Page, label: 'المعلمون والمواد', short: '04' },
  ] : nav;
  const title = (isAdmin ? visibleNav.find(item => item.id === page)?.label : nav.find(item => item.id === page)?.label) || (page === 'settings' ? 'الإعدادات' : page === 'updates' ? 'التحديثات' : 'الرئيسية');
  const mobileNav = isAdmin ? [
    { id: 'admin' as Page, label: 'الطلاب', icon: 'users' },
    { id: 'admin-units' as Page, label: 'الوحدات', icon: 'bookOpen' },
    { id: 'admin-exams' as Page, label: 'الامتحانات', icon: 'calendar' },
    { id: 'admin-teachers' as Page, label: 'المعلمون', icon: 'users' },
    { id: 'settings' as Page, label: 'المزيد', icon: 'award' },
  ] : [
    { id: 'dashboard' as Page, label: 'الرئيسية', icon: 'home' },
    { id: 'timetable' as Page, label: 'الجدول', icon: 'calendar' },
    { id: 'btec' as Page, label: 'المهام', icon: 'bookOpen' },
    { id: 'grades' as Page, label: 'العلامات', icon: 'chart' },
    { id: 'library' as Page, label: 'المصادر', icon: 'book' },
  ];
  return (
    <div className="app-shell" dir="rtl">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="sidebar-ambient" aria-hidden="true">
          <span className="sidebar-ambient-orb orb-one" />
          <span className="sidebar-ambient-orb orb-two" />
          <span className="sidebar-ambient-cloud cloud-one" />
          <span className="sidebar-ambient-cloud cloud-two" />
        </div>
        <div className="brand">
          <div className="brand-mark"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
          <div><strong>EduTrack</strong><small>منصة التعليم المتكاملة</small></div>
        </div>
        <div className="side-caption">
          <span>{isAdmin ? 'مساحة إدارة المنصة' : 'مساحة التعلّم'}</span>
          <span className="sidebar-role-pill">{isAdmin ? 'ADMIN' : 'STUDENT'}</span>
        </div>
        <div className="sidebar-account-actions">
          <button className={`sidebar-action-button ${page === 'settings' ? 'active' : ''}`} type="button" onClick={() => go('settings')}>
            <span className="sidebar-action-icon">⚙</span><span>الإعدادات</span><span className="sidebar-action-arrow">←</span>
          </button>
          <button className={`sidebar-action-button sidebar-updates-button ${page === 'updates' ? 'active' : ''}`} type="button" onClick={() => go('updates')}>
            <span className="sidebar-action-icon">↻</span><span>التحديثات</span>{updateAvailable && <span className="update-availability-dot" role="status" aria-label="يتوفر تحديث جديد" title="يتوفر تحديث جديد" />}<span className="sidebar-action-arrow">←</span>
          </button>
          <div className="account-switcher-wrap sidebar-account-switcher">
            <button className="sidebar-action-button" type="button" onClick={() => void openAccountMenu()} aria-expanded={accountMenuOpen}>
              <span className="sidebar-action-icon">⇄</span><span>تبديل الحسابات</span><span className="sidebar-action-arrow">⌄</span>
            </button>
            {accountMenuOpen && createPortal(
              <div className="account-switcher-overlay" role="presentation" onMouseDown={event => {
                if (event.target === event.currentTarget) setAccountMenuOpen(false);
              }}>
                <section className="account-switcher-menu account-switcher-dialog" role="dialog" aria-modal="true" aria-label="تبديل الحساب">
                  <div className="account-switcher-dialog-heading">
                    <div className="account-switcher-menu-head"><b>حساباتك المحفوظة</b><small>اختر حساباً للانتقال إليه على هذا الجهاز</small></div>
                    <button className="account-switcher-close" type="button" aria-label="إغلاق" onClick={() => setAccountMenuOpen(false)}>×</button>
                  </div>
                  {savedAccounts.length ? savedAccounts.map(account => <button className="account-switcher-option" type="button" key={account.appName} onClick={() => void chooseAccount(account)}>
                    <span className="account-switcher-avatar">{(account.displayName || account.email || 'ح').slice(0,1).toUpperCase()}</span>
                    <span><b>{account.displayName || 'حساب EduTrack'}</b><small>{account.email}</small></span>
                    {account.uid === user.uid && <i>الحساب الحالي</i>}
                  </button>) : <p className="account-switcher-empty">لا توجد حسابات محفوظة بعد.</p>}
                  <button className="account-switcher-add" type="button" onClick={() => void addAnotherAccount()}>＋ إضافة حساب آخر</button>
                </section>
              </div>,
              document.body
            )}
          </div>
        </div>
        <nav className="side-nav" aria-label="التنقل الرئيسي">
          {visibleNav.map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'selected' : ''}`} onClick={() => go(item.id)} aria-current={page === item.id ? 'page' : undefined}>
            <span className="nav-item-icon"><Icon name={
              item.id === 'dashboard' ? 'home'
                : item.id === 'timetable' || item.id === 'admin-exams' || item.id === 'final-exams' ? 'calendar'
                : item.id === 'btec' || item.id === 'admin-units' ? 'award'
                : item.id === 'grades' || item.id === 'performance' ? 'chart'
                : item.id === 'teachers' || item.id === 'admin' ? 'users'
                : item.id === 'updates' ? 'refresh'
                : item.id === 'alarm' ? 'alarm'
                : item.id === 'library' ? 'bookOpen' : 'book'
            } /></span>
            <span className="nav-item-label">{item.label}</span>
            <span className="nav-item-index">{item.short}</span>
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-cloud-visual" aria-hidden="true">
            <span className="sidebar-cloud-shape cloud-main" />
            <span className="sidebar-cloud-shape cloud-small" />
            <span className="sidebar-cloud-dot dot-one" />
            <span className="sidebar-cloud-dot dot-two" />
            <svg viewBox="0 0 88 52" focusable="false">
              <path d="M22 39h43a13 13 0 0 0 0-26 18 18 0 0 0-34-2 14 14 0 0 0-9 28Z" />
              <path d="m33 28 8 7 15-16" />
            </svg>
          </div>
          <div className="sidebar-cloud-copy">
            <span className="cloud-kicker">EDUTRACK · CLOUD</span>
            <b>مساحتك التعليمية</b>
            <p>كل أدواتك الدراسية والإدارية في تجربة واحدة مترابطة.</p>
          </div>
          <div className="sidebar-cloud-footer"><span /><small>منصة متصلة بالخدمات السحابية</small></div>
        </div>
        <div className="side-foot">EDUTRACK · BTEC</div>
      </aside>

      <main className="main-area">
        <Suspense fallback={<div className="page-loading" role="status">جارٍ تحميل القسم…</div>}>
        <header className="topbar">
          <button className="menu-toggle" onClick={() => setMobileMenu(v => !v)} aria-label="فتح القائمة">☰</button>
          <div className="breadcrumb"><span>EduTrack</span><i>/</i><b>{title}</b></div>
          <div className="topbar-right"><span className="live-dot" /><span className="account-email">{isAdmin ? 'مدير الحسابات' : studentName || 'اسم الطالب'}</span><span className="sync-label">{syncStatus}</span><div className="avatar">{(isAdmin ? 'م' : studentName || user.email || 'ط').slice(0, 1).toUpperCase()}</div></div>
        </header>

        {isAdmin && page === 'admin' && <AdminGrades adminUid={user.uid} />}
        {isAdmin && page === 'admin-units' && <AdminBusinessUnits adminUid={user.uid} />}
        {isAdmin && page === 'admin-exams' && <AdminFinalExams adminUid={user.uid} />}
        {isAdmin && page === 'admin-teachers' && <AdminTeachers adminUid={user.uid} emailVerified={user.emailVerified} />}
        {!isAdmin && page === 'final-exams' && <StudentFinalExams userId={user.uid} />}

        {page === 'dashboard' && <section className="page-content">
          <div className="welcome-panel">
            <div className="welcome-glow glow-one" /><div className="welcome-glow glow-two" />
            <div className="welcome-copy"><span className="eyebrow"><i /> مساحة التعلّم الخاصة بـ {studentName || 'الطالب'}</span><h1>خطّط ليومك،<br /><em>وابنِ إنجازك.</em></h1><p>كل ما تحتاجه لمتابعة دراستك في مكان واحد؛ من الجدول والمهام إلى العلامات والتحصيل الأكاديمي.</p>
              <button className="primary-btn" onClick={() => go('timetable')}>استعرض جدولك <span>←</span></button>
            </div>
            <div className="welcome-art" aria-hidden="true"><div className="orbit orbit-a" /><div className="orbit orbit-b" /><div className="art-core"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><small>LEARN<br />TRACK<br />GROW</small></div><div className="float-card float-top">✦ <b>تعلّم مستمر</b></div><div className="float-card float-bottom"><span>↗</span><b>تقدّم بخطوات ثابتة</b></div></div>
            <div className="panel-index">01 <span>—</span> 07</div>
          </div>

          <DayInfoPanel />
          <TomorrowSchedule timetable={timetableForDisplay} userId={user.uid} />

          <div className="section-heading"><div><span className="section-kicker">نظرة عامة</span><h2>ملخصك الدراسي</h2></div><span className="muted-date">{new Intl.DateTimeFormat('ar-JO', { dateStyle: 'full' }).format(new Date())}</span></div>
          <div className="stats-grid">
            <button className="stat-card" onClick={() => go('timetable')}><span className="stat-icon teal">▦</span><span className="stat-label">أيام الجدول</span><strong>5 <small>أيام</small></strong><span className="stat-foot">عرض الجدول الأسبوعي ↗</span></button>
            <button className="stat-card" onClick={() => go('btec')}><span className="stat-icon gold">✦</span><span className="stat-label">تمارين الوحدة الأولى</span><strong>3 <small>تمارين</small></strong><span className="stat-foot">متابعة متطلبات BTEC ↗</span></button>
            <button className="stat-card" onClick={() => go('grades')}><span className="stat-icon blue">▤</span><span className="stat-label">التقييمات المسجلة</span><strong>{grades.length} <small>تقييمات</small></strong><span className="stat-foot">إدارة سجل العلامات ↗</span></button>
            <button className="stat-card" onClick={() => go('performance')}><span className="stat-icon violet">↗</span><span className="stat-label">مجموع العلامات</span><strong>{totalScoreLabel}</strong><span className="stat-foot">تحليل التحصيل الأكاديمي ↗</span></button>
          </div>

          <div className="dashboard-lower">
            <div className="content-card task-preview"><div className="card-heading"><div><span className="section-kicker">BTEC · الوحدة الأولى</span><h3>استكشاف الأعمال</h3></div><button className="text-action" onClick={() => go('btec')}>عرض الكل ↗</button></div><p className="card-desc">تابع حالة التمارين ومتطلبات التقييم.</p>
              {tasks.map((task, i) => <div className="task-row" key={task.title}><div className="task-number">0{i + 1}</div><div className="task-info"><b>{task.title}</b><small>{task.criteria}</small></div><span className={`status ${taskState[i] === 'مكتمل' ? 'done' : taskState[i] === 'قيد العمل' ? 'working' : ''}`}>{taskState[i] || 'لم يبدأ'}</span></div>)}
            </div>
            <div className="content-card quick-card"><span className="section-kicker">وصول سريع</span><h3>ماذا تريد أن تنجز؟</h3><p className="card-desc">انتقل مباشرة إلى القسم الذي تحتاجه.</p>
              <button className="quick-link" onClick={() => go('grades')}><span className="quick-symbol">＋</span><span><b>إضافة علامة جديدة</b><small>سجّل نتائج تقييماتك</small></span><i>←</i></button>
              <button className="quick-link" onClick={() => go('library')}><span className="quick-symbol">▤</span><span><b>الكتب المدرسية</b><small>الوصول إلى ملفات الكتب</small></span><i>←</i></button>
              <button className="quick-link" onClick={() => go('teachers')}><span className="quick-symbol">♧</span><span><b>دليل المعلمين</b><small>المواد وأسماء المعلمين</small></span><i>←</i></button>
            </div>          </div>
          <footer className="page-footer"><span>EduTrack</span><span>منصة متابعة الصف الحادي عشر · BTEC</span></footer>
        </section>}

        {page === 'timetable' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">تنظيم الأسبوع</span><h1>الجدول المدرسي</h1><p>الجدول الذي زوّدتني به، موزّع على الحصص الست لكل يوم مدرج.</p></div>
          <div className="timetable-grid">{timetableForDisplay.map((day, index) => <article className="day-card" key={day.day}><div className="day-head"><div><small>DAY 0{index + 1}</small><h3>{day.day}</h3></div><span>{day.lessons.length} حصص</span></div>{day.lessons.map((lesson, i) => <div className="lesson" key={i}><span className="lesson-no">{String(i + 1).padStart(2, '0')}</span><span className={`subject-dot dot-${lesson === 'استكشاف الأعمال' ? 'green' : lesson === 'تمويل الأعمال' ? 'gold' : lesson === 'اللغة الإنجليزية' ? 'blue' : 'muted'}`} /><b>{lesson}</b></div>)}</article>)}</div>
          
        </section>}

        {page === 'btec' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">BTEC · BUSINESS PATHWAY</span><h1>مسار الأعمال</h1><p>يجمع هذا المسار مادتي استكشاف الأعمال وتمويل الأعمال في قسم واحد، مع فصل محتوى كل مادة.</p></div>
          <StudentBusinessUnits userId={user.uid} />
          <div className="content-card criteria-card">
            <div className="card-heading"><div><span className="section-kicker">المادة الأولى · Exploring Business</span><h3>استكشاف الأعمال — الوحدة الأولى</h3></div><span className="unit-chip">UNIT 01</span></div>
            <p className="card-desc">نوع الوحدة: تقييم داخلي (Internal Assessment). الهدف العام: دراسة أهداف المؤسسات، هياكلها، وبيئة أعمالها.</p>
            <div className="criteria-table">
              <div className="criteria-head"><span>نتاج التعلم</span><span>Pass</span><span>Merit</span><span>Distinction</span></div>
              <div className="criteria-row"><b>نتاج التعلم (أ): استكشاف سمات مؤسسات الأعمال وتحليل أسباب نجاحها</b><span>A.P1: شرح سمات مؤسستي أعمال متباينتين<br/>A.P2: شرح كيفية تأثير أصحاب المصلحة في مؤسستي أعمال متباينتين</span><span>A.M1: تقييم العلاقة والتواصل مع أصحاب المصلحة في مؤسستي أعمال متباينتين باستخدام بحث مستقل</span><span className="distinction">AB.D1: تقييم أسباب نجاح مؤسستي أعمال متباينتين، مع التفكير والربط بالأدلة المجمعة حول الهيكل والهدف والعمليات</span></div>
              <div className="criteria-row"><b>نتاج التعلم (ب): دراسة كيفية تنظيم مؤسسات الأعمال</b><span>B.P3: دراسة الهياكل التنظيمية والغايات والأهداف لمؤسستي أعمال متباينتين</span><span>B.M2: تحليل الكيفية التي يسمح من خلالها هيكلا مؤسستي أعمال متباينتين لكل منهما بتحقيق غاياتها وأهدافها</span><span className="empty-cell">—</span></div>
              <div className="criteria-row"><b>نتاج التعلم (ج): دراسة بيئة عمل مؤسسات الأعمال</b><span>C.P4: مناقشة البيئة الداخلية والخارجية والتنافسية في شركة معينة<br/>C.P5: تحديد مجموعة متنوعة من التقنيات لإجراء تحليل الحالة لشركة معينة</span><span>C.M3: تقييم تأثير بيئة الأعمال في شركة معينة ومدى استجابتها المتوقعة للتغيرات السوقية</span><span className="distinction">C.D2: تقييم مدى تأثير بيئة الأعمال في شركة معينة، باستخدام مجموعة متنوعة من تقنيات تحليل الحالة التنافسية والابتكار</span></div>
            </div>
          </div>
          <div className="section-heading"><div><span className="section-kicker">ASSESSMENT TASKS</span><h2>التمارين التقييمية — استكشاف الأعمال</h2></div><span className="muted-date">3 تمارين</span></div>
          <div className="task-list">{tasks.map((task, i) => <article className="content-card full-task" key={task.title}><div className="task-number large">0{i + 1}</div><div className="full-task-body"><div className="task-title-line"><h3>{task.title}</h3><span className={`status ${taskState[i] === 'مكتمل' ? 'done' : taskState[i] === 'قيد العمل' ? 'working' : ''}`}>{taskState[i] || 'لم يبدأ'}</span></div><p>{task.detail}</p><small>المعايير: {task.criteria}</small><label className="task-completion-toggle">
                <input
                  type="checkbox"
                  checked={taskState[i] === 'مكتمل'}
                  onChange={() => toggleTaskCompleted(i)}
                  aria-label={`تحديد التمرين ${i + 1} كمكتمل`}
                />
                <span className="task-completion-check" aria-hidden="true">{taskState[i] === 'مكتمل' ? '✓' : ''}</span>
                <span>{taskState[i] === 'مكتمل' ? 'تم الإنجاز' : 'تحديد كمكتمل'}</span>
              </label></div></article>)}</div>
          <div className="content-card criteria-card">
            <div className="card-heading"><div><span className="section-kicker">المادة الثانية · BUSINESS FINANCE</span><h3>تمويل الأعمال</h3></div><span className="unit-chip">BTEC</span></div>
            <p className="card-desc">الوحدة الثالثة · تمويل الأعمال. تشمل نتاجات التعلم A وB وC ومعايير النجاح والتفوق والامتياز والتمارين التقييمية 3.1 و3.2.</p>
            <div className="section-heading"><div><span className="section-kicker">ASSESSMENT CRITERIA</span><h2>معايير التقييم — تمويل الأعمال</h2></div></div>
            <div className="criteria-table">
              <div className="criteria-head"><span>نتاج التعلم</span><span>Pass · النجاح</span><span>Merit · التفوق</span><span>Distinction · الامتياز</span></div>
              <div className="criteria-row"><b>نتاج التعلم (أ): استكشاف أنواع تمويل الأعمال المتاحة في مراحل مختلفة من نمو الشركة</b><span>A.P1: شرح مصادر ومدى ملاءمة التمويل المتاح في سياقات الأعمال المختلفة.<br/>A.P2: شرح مصادر ومدى ملاءمة الإيرادات المتاحة في سياق أعمال محدد.</span><span>A.M1: تحليل أنواع تمويل الأعمال المطلوبة في سياق أعمال محدد.</span><span className="distinction">A.D1: تقييم الأنواع المناسبة لتمويل الأعمال المستخدمة في سياق أعمال محدد.</span></div>
              <div className="criteria-row"><b>نتاج التعلم (ب): فهم آلية استخدام أدوات التخطيط المالي لتحليل البيانات المالية وتقييم مخاطر الأعمال التجارية</b><span>B.P3: شرح الغرض من أدوات التخطيط المالي في مراجعة البيانات المالية في سياق أعمال محدد.<br/>B.P4: إجراء الحسابات المناسبة باستخدام أدوات التخطيط المالي لتحديد المخاطر المالية في سياق أعمال محدد.</span><span>B.M2: تحليل العوامل التي تؤثر في المخاطر المالية في سياق أعمال محدد.</span><span className="distinction">B.D2: تقييم تأثير العوامل المختلفة في المخاطر المالية في سياق أعمال معين.</span></div>
              <div className="criteria-row"><b>نتاج التعلم (ج): فهم كيفية إعداد القوائم المالية لمنشأة فردية واستخدامها لتحليل وتقييم أداء الشركة</b><span>C.P5: إعداد وتفسير القوائم المالية للمنشآت الفردية.<br/>C.P6: شرح طرق تحسين الربحية والسيولة والكفاءة في سياق أعمال معين.</span><span>C.M3: تقييم أداء الأعمال لمنشأة فردية من خلال معالجة البيانات المالية وتقديم اقتراحات لتحسين أداء المنشأة.</span><span className="distinction">C.D3: تقديم أساس لتوصيات تحسين أداء الأعمال لمنشأة فردية، الناشئة عن الإعداد الشخصي وتفسير البيانات المالية للأعمال.</span></div>
            </div>
            <div className="section-heading"><div><span className="section-kicker">ASSESSMENT TASKS</span><h2>التمارين التقييمية — تمويل الأعمال</h2></div><span className="muted-date">تمرينان</span></div>
            <div className="task-list">
              <article className="content-card full-task"><div className="task-number large">01</div><div className="full-task-body"><div className="task-title-line"><h3>تمرين تقييمي 3.1: مصادر التمويل والإيرادات</h3></div><small>المعايير: A.P1 · A.P2 · A.M1 · A.D1</small><p>إعداد تقرير أو عرض تقديمي لعرض نتائج البحث حول مصادر التمويل والإيرادات المتاحة لثلاثة عملاء تجاريين: شركة جديدة، وشركة قائمة، وشركة غير ربحية، مع أدلة مستمدة من مصادر ذات صلة.</p><p><b>المتطلبات:</b> التمييز بين مصادر تمويل الأعمال ومصادر إيرادات الأعمال، وتحديد السمات الرئيسة لمصادر التمويل والإيرادات المختلفة. شرح كيفية وصول الشركات إلى مصادر التمويل والإيرادات في مراحل تطورها أو قطاعاتها المختلفة، ومقارنة أوجه التشابه والاختلاف والمزايا والعيوب والمخاطر، ثم تقييم مدى ملاءمة أنواع التمويل وتقديم استنتاج مبرر.</p></div></article>
              <article className="content-card full-task"><div className="task-number large">02</div><div className="full-task-body"><div className="task-title-line"><h3>تمرين تقييمي 3.2: التخطيط المالي والقوائم المالية</h3></div><small>المعايير: B.P3 · B.P4 · B.M2 · B.D2 · C.P5 · C.P6 · C.M3 · C.D3</small><p>إعداد محاضرة في يوم مهني لتعريف الطلاب بتمويل الأعمال، مقسمة إلى ثلاثة أجزاء:</p><p><b>الجزء الأول — أدوات التخطيط المالي:</b> شرح استخدام توقعات التدفق النقدي، وقوائم التدفق النقدي، وتحليل نقطة التعادل، مع توضيح الغرض والقيود.</p><p><b>الجزء الثاني — دراسة حالة وتحليل المخاطر:</b> استخدام بيانات النشاط التجاري المختار أو البيانات المقدمة لإعداد توقعات التدفق النقدي ومخطط تعادل معنْون بالكامل. تحليل مخاطر مثل زيادة التكاليف أو انخفاض سعر البيع أو إيرادات المبيعات، وإظهار أثر التغييرات في التوقعات والتعادل والمركز المالي، وتحديد الإجراءات المناسبة. يجب أن تكون التوقعات والحسابات دقيقة.</p><p><b>الجزء الثالث — القوائم المالية وتقييم الأداء:</b> شرح الغرض والمكونات الرئيسة لقائمة الدخل الشامل وقائمة المركز المالي، وإعدادهما من بيانات المنشأة الفردية بشكل عمودي مهني ودقيق وكامل. تحليل الأداء باستخدام نسب الربحية والكفاءة والفعالية، واقتراح تحسينات مالية تستند إلى تحليل النسب.</p></div></article>
            </div>
          </div>
        </section>}
        
        {page === 'grades' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">RECORD & REVIEW</span><h1>سجل العلامات</h1><p>هذا السجل مخصص لعرض العلامات التي يدخلها مدير الحسابات. لا يمكن للطالب إضافة العلامات أو تعديلها أو حذفها.</p></div>
          <div className="grade-layout">
            <div className="content-card grade-summary">
              <span className="section-kicker">ملخص السجل</span><h3>نظرة على نتائجك</h3>
              <div className="summary-big">{totalScoreLabel}<small>مجموع العلامات المحصّلة / الكلية</small></div>
              <div className="summary-divider" />
              <div className="summary-line"><span>عدد التقييمات</span><b>{grades.length}</b></div>
              <div className="summary-line"><span>الواجبات</span><b>{grades.filter(g => g.type === 'واجب').length}</b></div>
              <div className="summary-line"><span>الامتحانات</span><b>{grades.filter(g => g.type === 'امتحان').length}</b></div>
              <div className="summary-line"><span>المشاركة</span><b>{grades.filter(g => g.type === 'علامات مشاركة').length}</b></div>
            </div>
            <div className="content-card grade-readonly-note">
              <span className="section-kicker">تحديث مركزي</span>
              <h3>علاماتك مرتبطة بحسابك</h3>
              <p>عند تعديل مدير الحسابات لعلاماتك، ستظهر التغييرات هنا تلقائياً بعد مزامنتها مع قاعدة البيانات.</p>
              <span className="grade-readonly-status">● عرض فقط · {studentName || 'اسم الطالب'}</span>
            </div>
          </div>
          {gradesError && <div className="content-card" role="alert"><b>تعذّر مزامنة العلامات</b><p>{gradesError}</p></div>}
          <div className="content-card records-card"><div className="card-heading"><div><span className="section-kicker">YOUR RECORDS</span><h3>التقييمات المسجلة</h3></div><span className="record-count">{grades.length} سجل</span></div>
            {grades.length === 0 ? <div className="empty-state"><span>▤</span><b>لا توجد علامات مسجلة بعد</b><small>ستظهر العلامات هنا عندما يضيفها مدير الحسابات.</small></div> : <div className="records-table-wrap"><table className="records-table"><thead><tr><th>المادة</th><th>التقييم</th><th>التاريخ</th><th>النتيجة</th><th>النوع</th></tr></thead><tbody>{grades.map(g => <tr key={g.id}><td>{g.subject}</td><td>{g.title}<small>{g.note}</small></td><td>{g.date || '—'}</td><td><b>{formatScore(g.mark)} / {formatScore(g.total)}</b></td><td>{g.type}</td></tr>)}</tbody></table></div>}
          </div>
        </section>}

        {page === 'performance' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">ACADEMIC INSIGHTS</span><h1>التحصيل الأكاديمي</h1><p>ملخص مبني على العلامات التي سجّلها مدير الحسابات في ملفك الدراسي.</p></div>
          <div className="performance-hero content-card"><div><span className="section-kicker">مجموع العلامات</span><div className="performance-number">{totalScoreLabel}</div><p>{grades.length ? `مجموع العلامات المحصّلة من أصل الدرجة الكلية في ${grades.length} تقييم.` : 'ستظهر النتائج هنا عندما يضيف مدير الحسابات علاماتك.'}</p></div><div className="ring-wrap"><strong>{grades.length}</strong><small>عدد التقييمات</small></div></div>
          <div className="section-heading"><div><span className="section-kicker">حسب المادة</span><h2>تفصيل الأداء</h2></div></div>
          {grades.length === 0 ? <div className="content-card empty-state"><span>◌</span><b>لا تتوفر بيانات كافية</b><small>ستظهر مقارنة المواد بعد تسجيل التقييمات.</small><button className="outline-btn" onClick={() => go('grades')}>اذهب إلى سجل العلامات</button></div> : <div className="subject-performance">{Object.entries(grades.reduce<Record<string, { mark: number; total: number; count: number }>>((acc, grade) => { const item = acc[grade.subject] || { mark: 0, total: 0, count: 0 }; item.mark += Number(grade.mark) || 0; item.total += Number(grade.total) || 0; item.count += 1; acc[grade.subject] = item; return acc; }, {})).map(([subject, totals]) => { const progress = totals.total > 0 ? Math.min(100, Math.max(0, totals.mark / totals.total * 100)) : 0; return <div className="content-card subject-progress" key={subject}><div><b>{subject}</b><span>{formatScore(totals.mark)} / {formatScore(totals.total)}</span></div><div className="progress-track"><i style={{ width: `${progress}%` }} /></div><small>{totals.count} تقييم</small></div>; })}</div>}
        </section>}

        {page === 'teachers' && <section className="page-content"><div className="page-intro"><span className="section-kicker">PEOPLE & SUBJECTS</span><h1>دليل المعلمين</h1><p>الأسماء والمواد المعتمدة من إدارة المنصة.</p></div>{schoolDirectoryError && <div className="content-card" role="alert"><b>تعذّر تحديث دليل المعلمين</b><p>{schoolDirectoryError}</p></div>}<div className="teacher-grid">{schoolDirectory.teachers.map((teacher, i) => <article className="content-card teacher-card" key={teacher.id}><div className={`teacher-avatar avatar-${i % 4}`}>{teacher.name.trim().split(/\s+/).filter(Boolean).slice(-2).map(word => word[0]).join('')}</div><div><h3>{teacher.name}</h3><p>{schoolDirectory.subjects.find(subject => subject.id === teacher.subjectId)?.name || 'بدون مادة'}</p></div><span className="teacher-index">{String(i + 1).padStart(2, '0')}</span></article>)}</div>{!schoolDirectory.teachers.length && <div className="content-card admin-empty">لم تتم إضافة معلمين بعد.</div>}</section>}

        <AlarmCenter key={user.uid} userId={user.uid} subjects={alarmSubjectsForUser} visible={page === 'alarm'} />

        {page === 'updates' && <section className="page-content"><UpdateCenter isAdmin={isAdmin} /></section>}

        {page === 'settings' && <SettingsCenter user={user} isAdmin={isAdmin} accountName={studentName} />}

        {page === 'library' && <Library key={user.uid} userId={user.uid} />}
        </Suspense>
      </main>
      <nav className="mobile-bottom-nav" aria-label="التنقل الرئيسي">
        {mobileNav.map(item => (
          <button key={item.id} type="button" className={page === item.id ? 'active' : ''} aria-current={page === item.id ? 'page' : undefined} onClick={() => go(item.id)}>
            <span className="mobile-nav-icon"><Icon name={item.icon} /></span>
            <small>{item.label}</small>
          </button>
        ))}
      </nav>
      {switchingAccount && createPortal(
        <div className="account-switch-loading" role="status" aria-live="polite" aria-busy="true">
          <div className="account-switch-loading-card"><span className="account-switch-spinner" /><b>جارٍ تحديث بيانات الحساب</b><small>يتم تجهيز معلومات الحساب الجديد…</small></div>
        </div>,
        document.body
      )}
      <LiveUpdateNotice />
      {mobileMenu && <button className="mobile-scrim" aria-label="إغلاق القائمة" onClick={() => setMobileMenu(false)} />}
    </div>
  );
}