import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { syncUpdateBackgroundPreferences } from './update-background';
import { installScopedCopyBehavior } from './copy-behavior';
import type { User } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  activateSavedAccount,
  db,
  getSavedAccounts,
  prepareNewAccount,
} from './firebase';
import type { SavedAccount } from './firebase';
import { DEFAULT_SCHOOL_DIRECTORY, resolveSubjectName, normalizeSchoolDirectory } from './school-directory';
import type { SchoolDirectory } from './school-directory';
import { isAcademicProfileComplete, isBusinessBtecSpecialization, normalizeBtecSpecialization } from './academic-profile';
import { getLibrarySubjectNames } from './library-catalog';
import type { AcademicProfile } from './academic-profile';
const DayInfoPanel = lazy(() => import('./components/DayInfoPanel'));
import DashboardOverview from './components/DashboardOverview';
import { AdminFeedbackCenter } from './components/FeedbackCenter';
const UpdateCenter = lazy(() => import('./components/UpdateCenter'));
import FocusCenter from './components/FocusCenter';
import StudentProgressReport from './components/StudentProgressReport';
import LiveUpdateNotice from './LiveUpdateNotice';
const Library = lazy(() => import('./components/Library'));
const SettingsCenter = lazy(() => import('./components/SettingsCenter'));
const AlarmCenter = lazy(() => import('./components/AlarmCenter'));
const AdminGrades = lazy(() => import('./components/AdminGrades'));
const AdminAcademicStructure = lazy(() => import('./components/AdminAcademicStructure'));
const AdminTeachers = lazy(() => import('./components/AdminTeachers'));
const AdminBusinessUnits = lazy(() => import('./components/AdminLearningManager').then(module => ({ default: module.AdminBusinessUnits })));
const AdminFinalExams = lazy(() => import('./components/AdminLearningManager').then(module => ({ default: module.AdminFinalExams })));
const AdminSharedLibrary = lazy(() => import('./components/AdminSharedLibrary'));
const StudentBusinessUnits = lazy(() => import('./components/StudentPublishedContent').then(module => ({ default: module.StudentBusinessUnits })));
const StudentFinalExams = lazy(() => import('./components/StudentPublishedContent').then(module => ({ default: module.StudentFinalExams })));
import './components/alarm.css';
import { searchEduTrack, type SmartSearchEntry } from './smart-search';
import './app-smart-navigation.css';
import './ux-system.css';
import './login-inspired-theme.css';
import './dashboard-aqua-theme.css';
import './universal-aqua-accent-theme.css';
import './micro-interactions.css';

const UpdateCheckNative = registerPlugin<{
  consumePendingNotificationRoute(): Promise<{ route: string }>;
}>('UpdateCheckNative');

type Page = 'dashboard' | 'timetable' | 'btec' | 'grades' | 'performance' | 'focus' | 'teachers' | 'library' | 'alarm' | 'updates' | 'final-exams' | 'admin' | 'admin-units' | 'admin-exams' | 'admin-teachers' | 'admin-library' | 'admin-academic' | 'settings' | 'feedback';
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
  { id: 'performance', label: 'تقريري الدراسي', short: '05' }, 
  { id: 'focus', label: 'وضع التركيز', short: '06' },
  { id: 'teachers', label: 'المعلمون', short: '07' },
  { id: 'library', label: 'المكتبة', short: '08' },
  { id: 'alarm', label: 'المنبّه الدراسي', short: '09' },
  { id: 'final-exams', label: 'الامتحانات النهائية', short: '10' },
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





function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    home: 'M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6',
    calendar: 'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16',
    book: 'M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 0 4 22zM4 4.5V22',
    chart: 'M4 19V5M4 19h17M8 15l3-4 3 2 5-7',
    users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 8v6M23 11h-6',
    school: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-7h6v7M8 10h.01M16 10h.01',
    award: 'm12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    bookOpen: 'M3 5.5A2.5 2.5 0 0 1 5.5 3H12v17H5.5A2.5 2.5 0 0 0 3 22zM21 5.5A2.5 2.5 0 0 0 18.5 3H12v17h6.5a2.5 2.5 0 0 1 2.5 2z',
    refresh: 'M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3',
    alarm: 'M12 8v4l2.5 2.5M5.6 3.8 3 6.5M18.4 3.8 21 6.5M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0',
    focus: 'M12 3v3m0 12v3M3 12h3m12 0h3M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    message: 'M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4zM8 9h8M8 13h5',
    settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.7 2.94-.08-.02a1.7 1.7 0 0 0-1.78.55l-.05.07h-3.4l-.04-.08a1.7 1.7 0 0 0-1.55-1.03h-.1l-2.95-1.7.02-.08a1.7 1.7 0 0 0-.55-1.78l-.07-.05v-3.4l.08-.04a1.7 1.7 0 0 0 1.03-1.55v-.1l1.7-2.95.08.02a1.7 1.7 0 0 0 1.78-.55l.05-.07h3.4l.04.08a1.7 1.7 0 0 0 1.55 1.03h.1l2.95 1.7-.02.08a1.7 1.7 0 0 0 .55 1.78l.07.05v3.4z',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="nav-icon"><path d={paths[name] || paths.home} /></svg>;
}

export default function App({ user }: { user: User }) {
  const isAdmin = user.email?.trim().toLowerCase() === ADMIN_EMAIL;
  const homePage: Page = isAdmin ? 'admin' : 'dashboard';
  const [page, setPage] = useState<Page>(homePage);
  const [pageHistory, setPageHistory] = useState<Page[]>([homePage]);
  const pageHistoryRef = useRef<Page[]>([homePage]);
  const [searchQuery, setSearchQuery] = useState('');
  const [librarySearchEntries, setLibrarySearchEntries] = useState<SmartSearchEntry[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchWrapperRef = useRef<HTMLDivElement>(null);
  const [librarySubject, setLibrarySubject] = useState<string | null>(null);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [gradesError, setGradesError] = useState('');
  const [studentName, setStudentName] = useState(user.displayName || '');
  const [academicProfile, setAcademicProfile] = useState<AcademicProfile | null>(null);
  const [academicProfileLoaded, setAcademicProfileLoaded] = useState(isAdmin);
  const [academicProfileUid, setAcademicProfileUid] = useState(isAdmin ? user.uid : '');
  const [syncStatus, setSyncStatus] = useState('');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(() => {
    try { return Boolean(localStorage.getItem('edutrack:update-available')); } catch { return false; }
  });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileOpenRequest, setProfileOpenRequest] = useState(0);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [schoolDirectory, setSchoolDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  const [schoolDirectoryError, setSchoolDirectoryError] = useState('');
  useEffect(() => installScopedCopyBehavior(), []);

  const gradeTotals = useMemo(() => sumGradeScores(grades), [grades]);
  const totalScoreLabel = gradeTotals.total > 0 ? `${formatScore(gradeTotals.mark)} / ${formatScore(gradeTotals.total)}` : '—';
  const hasBusinessWorkspace = isAdmin || (
    academicProfile?.educationSystem === 'vocational_technical'
    && isBusinessBtecSpecialization(academicProfile.specialization)
  );
  const hasLoadedAcademicProfile = isAdmin || (academicProfileLoaded && academicProfileUid === user.uid);
  const requiresAcademicProfile = !isAdmin && hasLoadedAcademicProfile && !isAcademicProfileComplete(academicProfile);
  const timetableForDisplay = useMemo(() => timetable.map(day => ({
    ...day,
    lessons: day.lessons
      .filter(lesson => hasBusinessWorkspace || !['استكشاف الأعمال', 'تمويل الأعمال'].includes(lesson))
      .map(lesson => resolveSubjectName(lesson, schoolDirectory.subjects)),
  })), [schoolDirectory.subjects, hasBusinessWorkspace]);
  const alarmSubjectsForUser = useMemo(() => [...new Set([
    ...timetableForDisplay.flatMap(day => day.lessons),
    resolveSubjectName('مذاكرة عامة', schoolDirectory.subjects),
    ...schoolDirectory.subjects.map(subject => subject.name),
  ])], [timetableForDisplay, schoolDirectory.subjects]);

  const smartSearchEntries = useMemo<SmartSearchEntry[]>(() => {
    const entries: SmartSearchEntry[] = [
      ...librarySearchEntries,
      { id: 'settings', page: 'settings', title: 'الإعدادات', description: 'إدارة الحساب والملف الشخصي وخيارات المنصة.', keywords: ['الحساب', 'الملف الشخصي', 'تاريخ الميلاد', 'خيارات', 'الخصوصية'] },
      { id: 'updates', page: 'updates', title: 'تحديثات EduTrack', description: 'معرفة إصدار المنصة وفحص التحديثات المتاحة.', keywords: ['تحديث', 'إصدار', 'نسخة جديدة', 'تثبيت', 'update'] },
    ];

    if (isAdmin) {
      entries.push(
        { id: 'admin-students', page: 'admin', title: 'إدارة الطلاب والعلامات', description: 'إدارة حسابات الطلاب وسجلات العلامات والتقييمات.', keywords: ['الطلاب', 'الطالب', 'علامات', 'درجات', 'نتائج', 'إدارة الحسابات'] },
        { id: 'admin-academic', page: 'admin-academic', title: 'الهيكل الأكاديمي', description: 'إدارة تخصصات BTEC والشعب الدراسية في مدرسة معدي.', keywords: ['التخصصات', 'الشعب', 'الهيكل الأكاديمي', 'المسارات'] },
        { id: 'admin-units', page: 'admin-units', title: 'إدارة وحدات الأعمال', description: 'إضافة وحدات وتمارين ومسارات الأعمال ونشرها للطلاب.', keywords: ['BTEC', 'وحدات', 'استكشاف الأعمال', 'تمويل الأعمال', 'تمارين', 'واجبات', 'مهام'] },
        { id: 'admin-exams', page: 'admin-exams', title: 'إدارة الامتحانات النهائية', description: 'إدارة محتوى الامتحانات النهائية ونشره.', keywords: ['امتحانات', 'امتحان', 'اختبارات', 'نهائي', 'اختبار'] },
        { id: 'admin-teachers', page: 'admin-teachers', title: 'إدارة المعلمين والمواد', description: 'تحديث أسماء المعلمين والمواد الدراسية.', keywords: ['معلمون', 'معلمين', 'مدرسون', 'مواد', 'دليل المعلمين'] },
        { id: 'admin-library', page: 'admin-library', title: 'إدارة المكتبة المدرسية', description: 'نشر الكتب المدرسية وإدارة محتوى مكتبة الطلاب.', keywords: ['كتاب', 'كتب', 'PDF', 'مناهج', 'مقرر', 'نشر الكتب'] },
      );
    } else {
      entries.push(
        { id: 'dashboard', page: 'dashboard', title: 'الرئيسية', description: 'الملخص الدراسي والاختصارات والمعلومات اليومية.', keywords: ['لوحة الطالب', 'الصفحة الرئيسية', 'ملخص', 'الرئيسية'] },
        { id: 'timetable', page: 'timetable', title: 'الجدول المدرسي', description: 'أيام الأسبوع والحصص والمواد الدراسية.', keywords: ['جدول', 'الجدول الدراسي', 'الحصص', 'دوام', 'مواعيد', 'متى', 'غدا', 'بكرة', 'درس'] },
        { id: 'grades', page: 'grades', title: 'سجل العلامات', description: 'عرض العلامات والنتائج التي نشرتها إدارة المنصة.', keywords: ['علامات', 'علاماتي', 'درجات', 'نتيجة', 'نتائجي', 'معدل', 'سجل الدرجات'] },
        { id: 'performance', page: 'performance', title: 'التقرير الدراسي', description: 'متابعة الأداء والتقدم والنتائج الدراسية.', keywords: ['التقرير', 'الأداء', 'مستواي', 'تقدمي', 'التقدم', 'إنجاز', 'تحليل'] },
        { id: 'focus', page: 'focus', title: 'وضع التركيز', description: 'تنظيم جلسات المذاكرة ووقت الدراسة.', keywords: ['تركيز', 'مذاكرة', 'دراسة', 'مؤقت', 'جلسة', 'تنظيم الوقت', 'بومودورو'] },
        { id: 'teachers', page: 'teachers', title: 'دليل المعلمين', description: 'البحث عن أسماء المعلمين والمواد التي يدرّسونها.', keywords: ['معلم', 'معلمين', 'مدرس', 'مدرسين', 'أستاذ', 'دليل'] },
        { id: 'library', page: 'library', title: 'المكتبة المدرسية', description: 'الوصول إلى الكتب المدرسية والملفات الدراسية بصيغة PDF.', keywords: ['المكتبة', 'كتب', 'كتاب', 'منهج', 'مناهج', 'مقرر', 'PDF', 'الكتب المدرسية'] },
        { id: 'alarm', page: 'alarm', title: 'المنبّه الدراسي', description: 'إنشاء تنبيهات وتذكيرات لمواعيد الدراسة.', keywords: ['منبه', 'تنبيه', 'تذكير', 'موعد', 'مواعيد', 'جرس'] },
        { id: 'final-exams', page: 'final-exams', title: 'الامتحانات النهائية', description: 'الوصول إلى محتوى الامتحانات والاختبارات النهائية.', keywords: ['امتحان', 'امتحانات', 'اختبار', 'اختبارات', 'نهائي', 'النهائي'] },
        { id: 'feedback', page: 'settings', title: 'التقييم والملاحظات', description: 'إرسال تقييم أو ملاحظة إلى إدارة المنصة من الإعدادات.', keywords: ['شكوى', 'مشكلة', 'عطل', 'لا يعمل', 'بطيء', 'اقتراح', 'تقييم', 'ملاحظة'] },
      );

      if (academicProfile?.educationSystem === 'vocational_technical') {
        entries.push({
          id: 'btec',
          page: 'btec',
          title: isBusinessBtecSpecialization(academicProfile.specialization) ? 'مسار الأعمال BTEC' : 'المواد المهنية والتقنية',
          description: academicProfile.specialization ? `المحتوى المرتبط بتخصص ${academicProfile.specialization}.` : 'المواد والوحدات المهنية والتقنية.',
          keywords: ['BTEC', 'المهني', 'التقني', 'تخصص', academicProfile.specialization || ''],
        });
      }

      const librarySubjects = getLibrarySubjectNames(
        academicProfile?.educationSystem === 'vocational_technical' ? 'vocational_technical' : 'academic',
        academicProfile?.gradeLevel || '',
      ).map(name => ({ name, aliases: [name, name.replace(/^ال/, ''), name.replace(/ة/g, 'ه')] }));
      librarySubjects.forEach(subject => entries.push({
        id: 'library-' + subject.name,
        page: 'library',
        subject: subject.name,
        title: 'كتب ' + subject.name,
        description: 'فتح كتب وملفات مادة ' + subject.name + ' في المكتبة المدرسية.',
        keywords: ['كتاب', 'كتب', 'مكتبة', 'منهج', 'مقرر', ...subject.aliases],
      }));

      timetableForDisplay.forEach(day => entries.push({
        id: 'timetable-' + day.day,
        page: 'timetable',
        title: 'جدول يوم ' + day.day,
        description: 'عرض حصص يوم ' + day.day + ': ' + day.lessons.join('، '),
        keywords: ['الجدول', 'الحصص', day.day, ...day.lessons],
      }));

      grades.forEach(grade => entries.push({
        id: 'grade-' + grade.id,
        page: 'grades',
        title: grade.subject + ' · ' + grade.title,
        description: 'العثور على هذا التقييم في سجل العلامات.',
        keywords: ['علامة', 'علامات', 'درجة', 'نتيجة', grade.subject, grade.title, grade.type],
      }));
    }

    schoolDirectory.subjects.forEach(subject => {
      const teacherNames = schoolDirectory.teachers
        .filter(teacher => teacher.subjectId === subject.id)
        .map(teacher => teacher.name);
      entries.push({
        id: 'subject-' + subject.id,
        page: isAdmin ? 'admin-teachers' : 'teachers',
        title: subject.name,
        description: 'المادة الدراسية والمعلمون المرتبطون بها.',
        keywords: ['مادة', 'مواد', 'معلم', 'مدرس', ...teacherNames, subject.name],
      });
    });

    schoolDirectory.teachers.forEach(teacher => {
      const subjectName = schoolDirectory.subjects.find(subject => subject.id === teacher.subjectId)?.name || '';
      entries.push({
        id: 'teacher-' + teacher.id,
        page: isAdmin ? 'admin-teachers' : 'teachers',
        title: teacher.name,
        description: subjectName ? 'معلم مادة ' + subjectName : 'بيانات المعلم في دليل المدرسة.',
        keywords: ['معلم', 'مدرس', 'استاذ', subjectName, teacher.name],
      });
    });

    return entries;
  }, [isAdmin, academicProfile?.educationSystem, academicProfile?.gradeLevel, academicProfile?.specialization, schoolDirectory, timetableForDisplay, grades, librarySearchEntries]);

  const smartSearchResults = useMemo(
    () => searchEduTrack(searchQuery, smartSearchEntries, 7),
    [searchQuery, smartSearchEntries],
  );
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let notificationListener: { remove: () => Promise<void> } | undefined;

    void LocalNotifications.addListener('localNotificationActionPerformed', event => {
      if (event.notification.extra?.route !== 'updates') return;
      navigateTo('updates');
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
          navigateTo('updates');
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
        setSchoolDirectoryError('لم يتم نشر دليل المواد والخيارات الأكاديمية بعد. اطلب من المدير حفظ الدليل من لوحة الإدارة.');
      }
    }, error => {
      console.warn('EduTrack school directory listener failed:', error);
      setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
      const code = (error as { code?: string }).code || '';
      setSchoolDirectoryError(code === 'permission-denied'
        ? 'تعذّر تحميل الدليل الأكاديمي بسبب صلاحيات قاعدة البيانات. تحقق من قواعد Firestore في مشروع edutrack-13bae.'
        : 'تعذّر تحديث الدليل الأكاديمي. تحقق من الاتصال بالإنترنت ثم أعد فتح الصفحة.');
    });
  }, [user.uid]);

  useEffect(() => {
    if (isAdmin) return;
    const openAlarms = () => navigateTo('alarm');
    window.addEventListener('edutrack:open-alarms', openAlarms);
    return () => window.removeEventListener('edutrack:open-alarms', openAlarms);
  }, [isAdmin]);

  // Keep browser navigation, the visible back button, and Android's system
  // back button synchronized with the same in-app route history.
  useEffect(() => {
    const initialHistory: Page[] = [homePage];
    pageHistoryRef.current = initialHistory;
    setPageHistory(initialHistory);
    setPage(homePage);
    setLibrarySearchEntries([]);
    window.history.replaceState({ edutrackRoute: homePage, edutrackUid: user.uid }, '');
  }, [homePage, user.uid]);

  useEffect(() => {
    const handlePopState = () => {
      const currentHistory = pageHistoryRef.current;

      // A single browser, iOS-style, or Android back action removes one
      // in-app destination only. Never jump to the last matching route.
      if (currentHistory.length > 1) {
        const nextHistory = currentHistory.slice(0, -1);
        const previousPage = nextHistory[nextHistory.length - 1];
        pageHistoryRef.current = nextHistory;
        setPageHistory(nextHistory);
        setPage(previousPage);
      }

      setMobileMenu(false);
      setAccountMenuOpen(false);
      setSearchOpen(false);
      setSearchQuery('');
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    void StatusBar.setStyle({ style: Style.Light });
    void StatusBar.setBackgroundColor({ color: '#49665A' });

    const backButtonListener = CapacitorApp.addListener('backButton', () => {
      if (searchOpen) {
        setSearchOpen(false);
        setSearchQuery('');
      } else if (mobileMenu) {
        setMobileMenu(false);
      } else if (accountMenuOpen) {
        setAccountMenuOpen(false);
      } else if (mobileMoreOpen) {
        setMobileMoreOpen(false);
      } else if (pageHistoryRef.current.length > 1) {
        goBack();
      } else {
        void CapacitorApp.exitApp();
      }
    });

    return () => {
      void backButtonListener.then(listener => listener.remove());
    };
  }, [mobileMenu, mobileMoreOpen, pageHistory.length, isAdmin, searchOpen, accountMenuOpen]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const isEditable = (target: EventTarget | null) => target instanceof HTMLElement
      && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === '/' && !isEditable(event.target) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
        setSearchQuery('');
      }
    };
    window.addEventListener('keydown', handleSearchShortcut);
    return () => window.removeEventListener('keydown', handleSearchShortcut);
  }, [searchOpen]);

  useEffect(() => {
    const handleOutsideSearchClick = (event: PointerEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsideSearchClick);
    return () => document.removeEventListener('pointerdown', handleOutsideSearchClick);
  }, []);

  useEffect(() => {
    if (isAdmin) return;
    return onSnapshot(doc(db, 'users', user.uid, 'private', 'studentData'), snapshot => {
      const preferredName = snapshot.data()?.profileName;
      if (typeof preferredName === 'string' && preferredName.trim()) setStudentName(preferredName.trim());
    }, error => console.warn('EduTrack private display name listener failed:', error));
  }, [user.uid, isAdmin]);

  // A profile is created once for every student account. The account manager
  // can then assign or correct the student's display name.
  useEffect(() => {
    if (isAdmin) return;
    const profileRef = doc(db, 'studentProfiles', user.uid);
    const pendingNameKey = `edutrack:pending-name:${user.uid}`;
    const fallbackName = user.displayName?.trim() || localStorage.getItem(pendingNameKey)?.trim() || '';
    const unsubscribe = onSnapshot(profileRef, { includeMetadataChanges: true }, snapshot => {
      const serverConfirmed = !snapshot.metadata.fromCache;
      const pendingKey = `edutrack:pending-username:${user.uid}`;
      const pendingUsername = localStorage.getItem(pendingKey)?.trim().toLowerCase() || '';
      const legacyUsername = `student_${user.uid.slice(0, 12).toLowerCase()}`;

      if (snapshot.exists()) {
        const profile = snapshot.data();
        setAcademicProfileUid(user.uid);
        setAcademicProfile({
          educationSystem: profile.educationSystem === 'academic' || profile.educationSystem === 'vocational_technical'
            ? profile.educationSystem
            : '',
          gradeLevel: typeof profile.gradeLevel === 'string' ? profile.gradeLevel : '',
          specialization: typeof profile.specialization === 'string'
            ? normalizeBtecSpecialization(profile.specialization)
            : '',
          section: typeof profile.section === 'string' ? profile.section : '',
          schoolId: typeof profile.schoolId === 'string' ? profile.schoolId : undefined,
        });
        setAcademicProfileLoaded(true);
        const storedName = typeof profile.name === 'string' ? profile.name.trim() : '';
        const isPlaceholderName = !storedName || storedName === 'غير محدد' || storedName === 'اسم غير محدد';
        const resolvedName = !isPlaceholderName ? storedName : (fallbackName || storedName);
        setStudentName(resolvedName);

        // Cached profile data can be displayed offline, but migrations must wait
        // until Firestore confirms that this snapshot came from the server.
        if (!serverConfirmed) return;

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

      // A cache miss is not proof that the account has no profile.
      // Wait for the server-confirmed snapshot before creating one.
      if (!serverConfirmed) return;
      setAcademicProfile(null);
      setAcademicProfileUid(user.uid);
      setAcademicProfileLoaded(true);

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
      setAcademicProfile(null);
      setAcademicProfileUid(user.uid);
      setAcademicProfileLoaded(true);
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
    setAccountMenuOpen(true);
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

  function navigateTo(next: Page, options?: { librarySubject?: string | null }) {
    if (next === 'library') setLibrarySubject(options?.librarySubject ?? null);
    else if (options?.librarySubject !== undefined) setLibrarySubject(options.librarySubject);

    const currentHistory = pageHistoryRef.current;
    if (currentHistory[currentHistory.length - 1] !== next) {
      const nextHistory = [...currentHistory, next].slice(-40);
      pageHistoryRef.current = nextHistory;
      setPageHistory(nextHistory);
      window.history.pushState({ edutrackRoute: next, edutrackUid: user.uid }, '');
    }

    setPage(next);
    setMobileMenu(false);
    setSearchOpen(false);
    setSearchQuery('');
    setActiveSearchIndex(0);
  }

  function go(next: Page) {
    navigateTo(next, next === 'library' ? { librarySubject: null } : undefined);
  }

  function openProfile() {
    if (isAdmin) {
      go('settings');
      return;
    }
    setProfileOpenRequest(request => request + 1);
    go('settings');
  }

  function goBack() {
    if (pageHistoryRef.current.length <= 1) return;
    window.history.back();
  }

  function openLibrary(subject?: string) {
    navigateTo('library', { librarySubject: subject || null });
  }

  function selectSmartSearchResult(entry: SmartSearchEntry) {
    if (entry.page === 'library') {
      openLibrary(entry.subject);
    } else {
      navigateTo(entry.page as Page);
    }
  }

  useEffect(() => {
    if (!isAdmin && academicProfile?.educationSystem !== 'vocational_technical' && page === 'btec') {
      navigateTo('dashboard');
    }
  }, [isAdmin, academicProfile?.educationSystem, page]);

  // Reset the page scroll after the new route has replaced the previous view.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [page]);
  const studentNav = nav
    .filter(item => item.id !== 'btec' || academicProfile?.educationSystem === 'vocational_technical')
    .map(item => item.id === 'btec' && !isBusinessBtecSpecialization(academicProfile?.specialization)
      ? { ...item, label: 'المواد المهنية والتقنية' }
      : item);
  const visibleNav = isAdmin ? [
    { id: 'admin' as Page, label: 'الطلاب والعلامات', short: '01' },
    { id: 'admin-academic' as Page, label: 'الهيكل الأكاديمي', short: '02' },
    { id: 'admin-units' as Page, label: 'إدارة وحدات الأعمال', short: '03' },
    { id: 'admin-exams' as Page, label: 'الامتحانات النهائية', short: '04' },
    { id: 'admin-teachers' as Page, label: 'المعلمون والمواد', short: '05' },
    { id: 'admin-library' as Page, label: 'إدارة المكتبة', short: '06' },
  ] : studentNav;
  const getPageTitle = (route: Page) =>
    visibleNav.find(item => item.id === route)?.label
    || (route === 'settings' ? 'الإعدادات' : route === 'updates' ? 'التحديثات' : route === 'alarm' ? 'التنبيهات' : route === 'focus' ? 'التركيز' : route === 'performance' ? 'التقرير' : 'الرئيسية');
  const title = getPageTitle(page);
  const previousPage = pageHistory.length > 1 ? pageHistory[pageHistory.length - 2] : null;
  const previousPageTitle = previousPage ? getPageTitle(previousPage) : 'رجوع';
  const moreAdminRoutes: Page[] = ['admin-units', 'admin-exams', 'admin-teachers'];
  const mobileNav = isAdmin ? [
    { id: 'admin' as Page, label: 'الطلاب', icon: 'users' },
    { id: 'admin-academic' as Page, label: 'الهيكل', icon: 'school' },
    { id: 'admin-library' as Page, label: 'المكتبة', icon: 'bookOpen' },
    { id: 'more' as const, label: 'المزيد', icon: 'more' },
  ] : [
    { id: 'dashboard' as Page, label: 'الرئيسية', icon: 'home' },
    { id: 'library' as Page, label: 'المكتبة', icon: 'bookOpen' },
    { id: 'timetable' as Page, label: 'الجدول', icon: 'calendar' },
    { id: 'focus' as Page, label: 'التركيز', icon: 'focus' },
    { id: 'performance' as Page, label: 'التقرير', icon: 'chart' },
  ];
  if (!isAdmin && !hasLoadedAcademicProfile) {
    return <main className="auth-loading-screen" dir="rtl" role="status" aria-live="polite">
      <section className="auth-loading-card"><b>EduTrack</b><h1>جارٍ تحميل ملفك الأكاديمي</h1><p>نجهّز النظام والصف المناسبين لحسابك…</p></section>
    </main>;
  }

  if (requiresAcademicProfile) {
    return <div className="academic-onboarding-shell" dir="rtl">
      <Suspense fallback={<main className="auth-loading-screen" role="status"><section className="auth-loading-card">جارٍ تجهيز الملف الأكاديمي…</section></main>}>
        <SettingsCenter
          user={user}
          isAdmin={false}
          accountName={studentName}
          requireAcademicProfile
          updateAvailable={updateAvailable}
          onOpenUpdates={() => {}}
          onOpenAccountSwitcher={() => {}}
          onAddAccount={() => {}}
        />
      </Suspense>
    </div>;
  }

  return (
    <div className={isAdmin ? "app-shell admin-shell" : "app-shell"} dir="rtl">
      <aside id="edutrack-sidebar" className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`} aria-label="القائمة الجانبية">
        <div className="sidebar-ambient" aria-hidden="true">
          <span className="sidebar-ambient-orb orb-one" />
          <span className="sidebar-ambient-orb orb-two" />
          <span className="sidebar-ambient-cloud cloud-one" />
          <span className="sidebar-ambient-cloud cloud-two" />
        </div>
        <div className="brand">
          <div className="brand-mark"><svg viewBox="0 0 48 48" role="img" aria-label="EduTrack"><path d="M8 12.5c6.2-3.1 12-2.5 16 1.4v24c-4-3.9-9.8-4.5-16-1.4zM40 12.5c-6.2-3.1-12-2.5-16 1.4v24c4-3.9 9.8-4.5 16-1.4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.5 19.5c3.5-1.1 6.7-.7 9.5 1.2M36.5 19.5c-3.5-1.1-6.7-.7-9.5 1.2M18 10.5 24 5l6 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
          <div><strong>EduTrack</strong><small>منصة التعليم المتكاملة</small></div>
          <button className="sidebar-close" type="button" aria-label="إغلاق القائمة" onClick={() => setMobileMenu(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="side-caption">
          <span>{isAdmin ? 'مساحة إدارة المنصة' : 'مساحة التعلّم'}</span>
          <span className="sidebar-role-pill">{isAdmin ? 'ADMIN' : 'STUDENT'}</span>
        </div>
        <div className="sidebar-account-actions">
          <button className={`sidebar-action-button ${page === 'settings' ? 'active' : ''}`} type="button" onClick={() => go('settings')}>
            <span className="sidebar-action-icon">⚙</span><span>الإعدادات</span><span className="sidebar-action-arrow">←</span>
          </button>


        </div>
        <nav className="side-nav" aria-label="التنقل الرئيسي">
          {isAdmin ? (
            <div className="side-nav-group">
              <span className="side-nav-group-title">إدارة المنصة</span>
              {visibleNav.map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'selected' : ''}`} onClick={() => go(item.id)} aria-current={page === item.id ? 'page' : undefined}>
                <span className="nav-item-icon"><Icon name={item.id === 'admin' || item.id === 'admin-teachers' ? 'users' : item.id === 'admin-exams' ? 'calendar' : item.id === 'admin-units' ? 'award' : 'bookOpen'} /></span>
                <span className="nav-item-label">{item.label}</span><span className="nav-item-index">{item.short}</span>
              </button>)}
            </div>
          ) : (
            <>
              <div className="side-nav-group">
                <span className="side-nav-group-title">الدراسة والمتابعة</span>
                {visibleNav.filter(item => new Set<Page>(['dashboard','timetable','btec','grades','performance','final-exams']).has(item.id)).map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'selected' : ''}`} onClick={() => go(item.id)} aria-current={page === item.id ? 'page' : undefined}>
                  <span className="nav-item-icon"><Icon name={item.id === 'dashboard' ? 'home' : item.id === 'timetable' || item.id === 'final-exams' ? 'calendar' : item.id === 'btec' ? 'award' : 'chart'} /></span>
                  <span className="nav-item-label">{item.label}</span><span className="nav-item-index">{item.short}</span>
                </button>)}
              </div>
              <div className="side-nav-group">
                <span className="side-nav-group-title">المصادر والخدمات</span>
                {visibleNav.filter(item => new Set<Page>(['library','teachers','focus','alarm']).has(item.id)).map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'selected' : ''}`} onClick={() => go(item.id)} aria-current={page === item.id ? 'page' : undefined}>
                  <span className="nav-item-icon"><Icon name={item.id === 'library' ? 'bookOpen' : item.id === 'teachers' ? 'users' : item.id === 'focus' ? 'focus' : 'alarm'} /></span>
                  <span className="nav-item-label">{item.label}</span><span className="nav-item-index">{item.short}</span>
                </button>)}
              </div>
            </>
          )}
        </nav>
        <div className="side-foot">EDUTRACK · BTEC</div>
      </aside>

      <main className="main-area">
        <header className={page === "settings" ? "topbar settings-topbar" : "topbar"}>
          <div className="topbar-leading">
            <button className="menu-toggle" type="button" onClick={() => setMobileMenu(v => !v)} aria-label={mobileMenu ? "إغلاق القائمة" : "فتح القائمة"} aria-expanded={mobileMenu} aria-controls="edutrack-sidebar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={mobileMenu ? "M6 6 18 18M18 6 6 18" : "M3 6h18M3 12h18M3 18h18"} /></svg></button>
            <button
              className="smart-back-button"
              type="button"
              onClick={goBack}
              disabled={pageHistory.length <= 1}
              aria-label={previousPage ? `العودة خطوة واحدة إلى ${previousPageTitle}` : 'لا توجد صفحة سابقة'}
              title={previousPage ? `العودة إلى ${previousPageTitle}` : 'لا توجد صفحة سابقة'}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18 15 12 9 6M15 12H4" /></svg>
              <span>{previousPageTitle}</span>
            </button>
            <div className="breadcrumb"><span>EduTrack</span><i>/</i><b>{title}</b></div>
          </div>

          <div className={`smart-search ${searchOpen ? 'is-open' : ''}`} ref={searchWrapperRef}>
            <button
              className="smart-search-trigger"
              type="button"
              aria-label="فتح البحث الذكي"
              onClick={() => setSearchOpen(true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg>
            </button>
            <div className="smart-search-input-wrap">
              <label className="smart-search-field">
                <svg className="smart-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg>
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={event => { setSearchQuery(event.target.value); setActiveSearchIndex(0); setSearchOpen(true); }}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      setSearchOpen(false);
                      setSearchQuery('');
                    } else if (event.key === 'ArrowDown' && smartSearchResults.length) {
                      event.preventDefault();
                      setActiveSearchIndex(index => (index + 1) % smartSearchResults.length);
                    } else if (event.key === 'ArrowUp' && smartSearchResults.length) {
                      event.preventDefault();
                      setActiveSearchIndex(index => (index - 1 + smartSearchResults.length) % smartSearchResults.length);
                    } else if (event.key === 'Enter' && smartSearchResults[activeSearchIndex]) {
                      event.preventDefault();
                      selectSmartSearchResult(smartSearchResults[activeSearchIndex]);
                    }
                  }}
                  placeholder="ابحث بكلمات بسيطة..."
                  aria-label="البحث الذكي في EduTrack"
                  aria-controls="smart-search-results"
                  aria-activedescendant={searchOpen && smartSearchResults[activeSearchIndex] ? `smart-search-result-${activeSearchIndex}` : undefined}
                  autoComplete="off"
                  dir="auto"
                />
                {searchQuery && <button className="smart-search-clear" type="button" aria-label="مسح البحث" onClick={() => { setSearchQuery(''); setActiveSearchIndex(0); searchInputRef.current?.focus(); }}>×</button>}
                <kbd className="smart-search-shortcut">Ctrl K</kbd>
              </label>
            </div>

            {searchOpen && (
              <div className="smart-search-results" id="smart-search-results" role="listbox" aria-label="نتائج البحث">
                {searchQuery.trim() ? (
                  smartSearchResults.length ? (
                    <>
                      <div className="smart-search-results-heading"><span>نتائج مقترحة</span><small>{smartSearchResults.length} نتائج</small></div>
                      {smartSearchResults.map((entry, index) => (
                        <button
                          id={`smart-search-result-${index}`}
                          key={entry.id}
                          type="button"
                          role="option"
                          aria-selected={activeSearchIndex === index}
                          className={`smart-search-result ${activeSearchIndex === index ? 'active' : ''}`}
                          onMouseEnter={() => setActiveSearchIndex(index)}
                          onMouseDown={event => event.preventDefault()}
                          onClick={() => selectSmartSearchResult(entry)}
                        >
                          <span className="smart-search-result-icon">{entry.page === 'library' || entry.page === 'admin-library' ? '▤' : entry.page.includes('exam') ? '▦' : entry.page.includes('teacher') ? '♙' : entry.page.includes('grade') || entry.page === 'performance' ? '◫' : entry.page === 'focus' || entry.page === 'alarm' ? '◷' : '⌕'}</span>
                          <span className="smart-search-result-copy"><strong>{entry.title}</strong><small>{entry.description}</small></span>
                          <span className="smart-search-result-arrow" aria-hidden="true">←</span>
                        </button>
                      ))}
                    </>
                  ) : (
                    <div className="smart-search-empty">لم أجد نتيجة قريبة من هذه العبارة.
                      <small>جرّب اسم المادة أو فكرة عامة مثل: الكتب، العلامات، الحصص، المعلمين.</small>
                    </div>
                  )
                ) : (
                  <>
                    <div className="smart-search-results-heading"><span>ابدأ بكلمة أو وصف بسيط</span><small>بحث مرن</small></div>
                    <div className="smart-search-hints">
                      {['الكتب المدرسية', 'علاماتي', 'جدول الحصص', 'المعلمين'].map(hint => (
                        <button type="button" key={hint} onMouseDown={event => event.preventDefault()} onClick={() => { setSearchQuery(hint); setActiveSearchIndex(0); }}>
                          {hint}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="topbar-right"><span className="live-dot" /><span className="account-email">{isAdmin ? 'مدير الحسابات' : studentName || 'اسم الطالب'}</span><span className="sync-label">{syncStatus}</span><button className="avatar avatar-profile-trigger" type="button" onClick={openProfile} aria-label="فتح الملف الشخصي" title="الملف الشخصي">{(isAdmin ? 'م' : studentName || user.email || 'ط').slice(0, 1).toUpperCase()}</button></div>
        </header>

        <Suspense fallback={<div className="page-loading" role="status">جارٍ تحميل القسم…</div>}>
          <div className="route-content" key={user.uid + ':' + page} data-current-route={page}>
        {isAdmin && page === 'admin' && <AdminGrades adminUid={user.uid} />}
        {isAdmin && page === 'admin-academic' && <AdminAcademicStructure adminUid={user.uid} emailVerified={user.emailVerified} />}
        {isAdmin && page === 'admin' && <section className="page-content"><AdminFeedbackCenter /></section>}
        {isAdmin && page === 'admin-units' && <AdminBusinessUnits adminUid={user.uid} />}
        {isAdmin && page === 'admin-exams' && <AdminFinalExams adminUid={user.uid} />}
        {isAdmin && page === 'admin-teachers' && <AdminTeachers adminUid={user.uid} emailVerified={user.emailVerified} />}
        {isAdmin && page === 'admin-library' && <AdminSharedLibrary />}
        {!isAdmin && page === 'final-exams' && <StudentFinalExams userId={user.uid} />}

        {page === 'dashboard' && <section className="page-content home-page-content">
          <section className="home-welcome-panel home-hero-redesign home-hero-earth" aria-label="EduTrack">
            <div className="home-hero-topline">
              <div className="home-hero-brand">
                <span className="home-hero-mark" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" />
                    <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 1 2.5 2V5.5Z" />
                    <path d="M7 7h2m-2 3h2m6-3h2m-2 3h2" />
                  </svg>
                </span>
                <span className="home-hero-brand-copy">
                  <strong>EduTrack</strong>
                  <small>منصة تعليمية رقمية</small>
                </span>
              </div>
              <span className="home-date-pill">{new Intl.DateTimeFormat('ar-JO', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</span>
            </div>
            <div className="home-hero-main">
              <div className="home-hero-greeting">
                <span className="home-hero-eyebrow">مسارك الدراسي</span>
                <h1>كل ما تحتاجه لدراستك، بوضوح أكبر.</h1>
                <p>موادك وكتبك وأدوات تنظيم الدراسة، ضمن مساحة تعليمية واحدة.</p>
                <div className="home-hero-actions">
                  <button className="primary-btn" type="button" onClick={() => openLibrary()}>استعراض المكتبة <span aria-hidden="true">←</span></button>
                  <span className="home-hero-note">التعلّم يبدأ بخطوة واضحة</span>
                </div>
              </div>
              <div className="home-hero-visual" aria-hidden="true">
                <div className="home-hero-art">
                  <div className="home-hero-art-glow"></div>
                  <div className="home-hero-art-sheet">
                    <span>LEARNING SPACE</span>
                    <strong>تعلّم</strong>
                    <small>بخطوة واضحة</small>
                  </div>
                  <div className="home-hero-art-card">
                    <span>EDUTRACK / 01</span>
                    <strong>مسار</strong>
                    <small>يوم دراسي أوضح</small>
                  </div>
                  <span className="home-hero-art-index">ET / 26</span>
                </div>
              </div>
            </div>
            <div className="home-hero-bottomline"><span>EDUTRACK / LEARNING SPACE</span><span>مساحة دراسية تجمع يومك</span></div>
          </section>
          <DashboardOverview
            showBusinessShortcut={academicProfile?.educationSystem === 'vocational_technical' && isBusinessBtecSpecialization(academicProfile.specialization)}
            activeDays={timetableForDisplay.filter(day => day.lessons.length > 0).length}
            subjectNames={[...new Set(timetableForDisplay.flatMap(day => day.lessons))].sort((a, b) => a.localeCompare(b, 'ar'))}
            gradeCount={grades.length}
            onNavigate={(destination) => destination === 'library' ? openLibrary() : go(destination)}
            onOpenLibrarySubject={openLibrary}
          />

          <div className="section-heading home-important-heading">
            <div><span className="section-kicker">مواعيدك ومعلوماتك</span><h2>نظرة على يومك الدراسي</h2></div>
            <span className="muted-date">{new Intl.DateTimeFormat('ar-JO', { dateStyle: 'full' }).format(new Date())}</span>
          </div>
          <DayInfoPanel />
        </section>}

        {page === 'timetable' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">تنظيم الأسبوع</span><h1>الجدول المدرسي</h1></div>
          <div className="timetable-grid">{timetableForDisplay.map((day, index) => <article className="day-card" key={day.day}><div className="day-head"><div><small>DAY 0{index + 1}</small><h3>{day.day}</h3></div><span>{day.lessons.length} حصص</span></div>{day.lessons.map((lesson, i) => <div className="lesson" key={i}><span className="lesson-no">{String(i + 1).padStart(2, '0')}</span><span className={`subject-dot dot-${lesson === 'استكشاف الأعمال' ? 'green' : lesson === 'تمويل الأعمال' ? 'gold' : lesson === 'اللغة الإنجليزية' ? 'blue' : 'muted'}`} /><b>{lesson}</b></div>)}</article>)}</div>
          
        </section>}

        {!isAdmin && academicProfile?.educationSystem === 'vocational_technical' && page === 'btec' && !isBusinessBtecSpecialization(academicProfile.specialization) && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">BTEC · VOCATIONAL & TECHNICAL</span><h1>{academicProfile.specialization || 'المسار المهني والتقني'}</h1></div>
          <div className="content-card">
            <h3>مساحة التخصص</h3>
            <p>تم ربط حسابك بتخصص {academicProfile.specialization || 'المسار المهني والتقني'}. ستظهر هنا الوحدات والمواد والموارد المرتبطة بتخصصك بعد نشرها من الإدارة.</p>
          </div>
        </section>}
        {!isAdmin && academicProfile?.educationSystem === 'vocational_technical' && isBusinessBtecSpecialization(academicProfile.specialization) && page === 'btec' && <section className="page-content">
          <div className="page-intro"><span className="section-kicker">BTEC · BUSINESS PATHWAY</span><h1>مسار الأعمال</h1></div>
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
          <div className="task-list">
            {tasks.map((task, i) => (
              <article className="content-card full-task" key={task.title}>
                <div className="task-number large">0{i + 1}</div>
                <div className="full-task-body">
                  <h3 className="btec-exercise-title">{task.title}</h3>
                  <p>{task.detail}</p>
                  <small>المعايير: {task.criteria}</small>
                </div>
              </article>
            ))}
          </div>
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
          <div className="page-intro"><span className="section-kicker">RECORD & REVIEW</span><h1>سجل العلامات</h1></div>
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

        {page === 'performance' && <StudentProgressReport key={user.uid} userId={user.uid} grades={grades} />}

        {page === 'teachers' && <section className="page-content"><div className="page-intro"><span className="section-kicker">PEOPLE & SUBJECTS</span><h1>دليل المعلمين</h1></div>{schoolDirectoryError && <div className="content-card" role="alert"><b>تعذّر تحديث دليل المعلمين</b><p>{schoolDirectoryError}</p></div>}<div className="teacher-grid">{schoolDirectory.teachers.map((teacher, i) => <article className="content-card teacher-card" key={teacher.id}><div className={`teacher-avatar avatar-${i % 4}`}>{teacher.name.trim().split(/\s+/).filter(Boolean).slice(-2).map(word => word[0]).join('')}</div><div><h3>{teacher.name}</h3><p>{schoolDirectory.subjects.find(subject => subject.id === teacher.subjectId)?.name || 'بدون مادة'}</p></div><span className="teacher-index">{String(i + 1).padStart(2, '0')}</span></article>)}</div>{!schoolDirectory.teachers.length && <div className="content-card admin-empty">لم تتم إضافة معلمين بعد.</div>}</section>}

        {page === 'alarm' && <AlarmCenter key={user.uid} userId={user.uid} subjects={alarmSubjectsForUser} visible />}
        {!isAdmin && page === 'focus' && <FocusCenter key={user.uid} userId={user.uid} subjects={alarmSubjectsForUser} />}

        {page === 'updates' && <section className="page-content"><UpdateCenter isAdmin={isAdmin} /></section>}

        {page === 'settings' && <SettingsCenter user={user} isAdmin={isAdmin} accountName={studentName} requireAcademicProfile={requiresAcademicProfile} updateAvailable={updateAvailable} profileOpenRequest={profileOpenRequest} onOpenUpdates={() => go('updates')} onOpenAccountSwitcher={() => void openAccountMenu()} onAddAccount={() => void addAnotherAccount()} />}

        {page === 'library' && <Library key={user.uid} userId={user.uid} educationSystem={academicProfile?.educationSystem === 'vocational_technical' ? 'vocational_technical' : 'academic'} gradeLevel={academicProfile?.gradeLevel || ''} initialSubject={librarySubject} onSearchIndexChange={setLibrarySearchEntries} />}
          </div>
        </Suspense>
      </main>
      <nav className={page === "settings" ? "mobile-bottom-nav settings-bottom-nav" : "mobile-bottom-nav"} aria-label="التنقل الرئيسي">
        {mobileNav.map(item => {
          const isMore = item.id === 'more';
          const moreActive = isAdmin && moreAdminRoutes.includes(page);
          const isActive = isMore ? moreActive || mobileMoreOpen : page === item.id;
          return <button key={item.id} type="button" className={isActive ? 'active' : ''}
            aria-current={isMore ? (moreActive ? 'page' : undefined) : page === item.id ? 'page' : undefined}
            aria-expanded={isMore ? mobileMoreOpen : undefined}
            onClick={() => isMore ? setMobileMoreOpen(value => !value) : go(item.id)}>
            <span className="mobile-nav-icon"><Icon name={item.icon} /></span>
            <small>{item.label}</small>
          </button>;
        })}
      </nav>
      {isAdmin && mobileMoreOpen && <div className="mobile-more-layer" role="presentation" onClick={() => setMobileMoreOpen(false)}>
        <section className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="المزيد من أدوات الإدارة" onClick={event => event.stopPropagation()}>
          <div className="mobile-more-heading"><div><b>أدوات الإدارة</b><small>أقسام إضافية مرتبة هنا لتبقى القائمة الرئيسية بسيطة.</small></div><button type="button" aria-label="إغلاق" onClick={() => setMobileMoreOpen(false)}>×</button></div>
          <button type="button" className="mobile-more-option" onClick={() => { setMobileMoreOpen(false); go('admin-units'); }}><span>إدارة وحدات الأعمال</span><small>المحتوى والوحدات التعليمية</small></button>
          <button type="button" className="mobile-more-option" onClick={() => { setMobileMoreOpen(false); go('admin-exams'); }}><span>الامتحانات النهائية</span><small>الجداول ومحتوى الامتحانات</small></button>
          <button type="button" className="mobile-more-option" onClick={() => { setMobileMoreOpen(false); go('admin-teachers'); }}><span>المعلمون والمواد</span><small>دليل المعلمين والمواد الدراسية</small></button>
        </section>
      </div>}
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