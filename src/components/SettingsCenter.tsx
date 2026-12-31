import { useEffect, useMemo, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { verifyBeforeUpdateEmail } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { StudentFeedbackPanel } from './FeedbackCenter';
import { db } from '../firebase';
import {
  BTEC_GRADE_OPTIONS,
  BTEC_SPECIALIZATION_OPTIONS,
  SCHOOL_ACADEMIC_GRADE_OPTIONS,
  EDUCATION_SYSTEM_OPTIONS,
  getEducationSystemLabel,
  getGradeLabel,
  isAcademicProfileComplete,
  normalizeBtecSpecialization,
} from '../academic-profile';
import type { AcademicProfile, EducationSystem } from '../academic-profile';
import {
  getUpdateBackgroundPreferences,
  getUpdateNotificationPermission,
  openUpdateNotificationSettings,
  requestUpdateNotificationPermission,
  saveUpdateBackgroundPreferences,
  sendUpdateNotificationTest,
} from '../update-background';
import type { UpdateBackgroundPreferences } from '../update-background';
import { DEFAULT_SCHOOL_DIRECTORY, normalizeSchoolDirectory } from '../school-directory';
import type { SchoolDirectory } from '../school-directory';
import './settings-center.css';

type Props = {
  user: User;
  isAdmin: boolean;
  accountName: string;
  updateAvailable: boolean;
  onOpenUpdates: () => void;
  onOpenAccountSwitcher: () => void;
  onAddAccount: () => void;
  requireAcademicProfile: boolean;
  profileOpenRequest?: number;
};

type Section = 'menu' | 'profile' | 'academic' | 'about' | 'terms' | 'safety' | 'updates' | 'feedback';

function ageFromBirthDate(value: string): number | null {
  if (!value) return null;
  const birth = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const beforeBirthday = now.getMonth() < birth.getMonth()
    || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

export default function SettingsCenter({ user, isAdmin, accountName, updateAvailable, onOpenUpdates, onOpenAccountSwitcher, onAddAccount, requireAcademicProfile, profileOpenRequest = 0 }: Props) {
  const [section, setSection] = useState<Section>(() => requireAcademicProfile ? 'academic' : 'menu');
  const [profileName, setProfileName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [emailDraft, setEmailDraft] = useState(user.email || '');
  const [emailVerificationBusy, setEmailVerificationBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [updatePreferences, setUpdatePreferences] = useState<UpdateBackgroundPreferences>(() => getUpdateBackgroundPreferences());
  const [notificationPermission, setNotificationPermission] = useState('unknown');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [academicProfile, setAcademicProfile] = useState<AcademicProfile | null>(null);
  const [academicDocumentExists, setAcademicDocumentExists] = useState(false);
  const [academicLoading, setAcademicLoading] = useState(true);
  const [academicEditing, setAcademicEditing] = useState(requireAcademicProfile);
  const [academicStep, setAcademicStep] = useState(1);
  const [educationSystemDraft, setEducationSystemDraft] = useState<EducationSystem | ''>('');
  const [gradeLevelDraft, setGradeLevelDraft] = useState('');
  const [specializationDraft, setSpecializationDraft] = useState('');

  const [sectionDraft, setSectionDraft] = useState('');
  const [customSectionDraft, setCustomSectionDraft] = useState('');
  const [schoolDirectory, setSchoolDirectory] = useState<SchoolDirectory>(DEFAULT_SCHOOL_DIRECTORY);
  useEffect(() => {
    let active = true;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    const refreshPermission = () => {
      void getUpdateNotificationPermission().then(status => {
        if (active) setNotificationPermission(status);
      });
    };
    refreshPermission();
    const onFocus = () => refreshPermission();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshPermission();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) refreshPermission();
    }).then(listener => {
      if (active) appStateListener = listener;
      else void listener.remove();
    }).catch(error => console.warn('[EduTrack] Notification permission refresh listener failed:', error));
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if (appStateListener) void appStateListener.remove();
    };
  }, []);

  useEffect(() => {
    if (requireAcademicProfile) {
      setSection('academic');
      setAcademicEditing(true);
      setAcademicStep(1);
    }
  }, [requireAcademicProfile]);

  useEffect(() => {
    if (profileOpenRequest > 0 && !requireAcademicProfile) setSection('profile');
  }, [profileOpenRequest, requireAcademicProfile]);

  useEffect(() => {
    if (isAdmin) return;
    return onSnapshot(doc(db, 'schoolDirectory', 'main'), snapshot => {
      if (snapshot.exists()) setSchoolDirectory(normalizeSchoolDirectory(snapshot.data()));
      else setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
    }, error => {
      console.warn('EduTrack student school directory read failed:', error);
      setSchoolDirectory(DEFAULT_SCHOOL_DIRECTORY);
    });
  }, [isAdmin, user.uid]);

  useEffect(() => {
    if (isAdmin) {
      setAcademicLoading(false);
      return;
    }

    return onSnapshot(doc(db, 'studentProfiles', user.uid), snapshot => {
      const data = snapshot.data() || {};
      const educationSystem = data.educationSystem === 'academic' || data.educationSystem === 'vocational_technical'
        ? data.educationSystem as EducationSystem
        : '';
      const storedSpecialization = typeof data.specialization === 'string' ? data.specialization : '';
      const storedSection = typeof data.section === 'string' ? data.section : '';
      const nextProfile: AcademicProfile = {
        educationSystem,
        gradeLevel: typeof data.gradeLevel === 'string' ? data.gradeLevel : '',
        specialization: storedSpecialization,
        section: storedSection,
        schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
      };

      setAcademicProfile(nextProfile);
      setAcademicDocumentExists(snapshot.exists());
      setAcademicLoading(false);
      setEducationSystemDraft(educationSystem);
      setGradeLevelDraft(nextProfile.gradeLevel || '');
      const normalizedSpecialization = normalizeBtecSpecialization(storedSpecialization);
      setSpecializationDraft(BTEC_SPECIALIZATION_OPTIONS.includes(
        normalizedSpecialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
      ) ? normalizedSpecialization : '');
      setSectionDraft(schoolDirectory.sections.includes(storedSection) ? storedSection : storedSection ? 'other' : '');
      setCustomSectionDraft(schoolDirectory.sections.includes(storedSection) ? '' : storedSection);

      if (isAcademicProfileComplete(nextProfile)) {
        setAcademicEditing(false);
      } else {
        setAcademicEditing(true);
        setAcademicStep(1);
      }
    }, error => {
      console.error('EduTrack academic profile read failed:', error);
      setAcademicLoading(false);
      setNotice('تعذّر تحميل الملف الأكاديمي. تحقق من الاتصال والصلاحيات.');
    });
  }, [user.uid, isAdmin]);

  const age = useMemo(() => ageFromBirthDate(birthDate), [birthDate]);
  const currentDate = new Date();
  const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (isAdmin) { setLoading(false); return; }
    const ref = doc(db, 'users', user.uid, 'private', 'studentData');
    return onSnapshot(ref, snapshot => {
      const data = snapshot.data() || {};
      setProfileName(typeof data.profileName === 'string' ? data.profileName : '');
      setBirthDate(typeof data.birthDate === 'string' ? data.birthDate : '');
      setPhoneNumber(typeof data.phoneNumber === 'string' ? data.phoneNumber : '');
      setEmailDraft(user.email || '');
      setLoading(false);
    }, error => {
      console.error('EduTrack profile settings read failed:', error);
      setNotice('تعذّر تحميل الملف الشخصي. تحقق من الاتصال.');
      setLoading(false);
    });
  }, [user.uid, isAdmin]);

  function continueAcademicSetup() {
    setNotice('');
    if (academicStep === 1) {
      if (!educationSystemDraft) {
        setNotice('اختر النظام الدراسي أولاً للانتقال إلى الخطوة التالية.');
        return;
      }
      setGradeLevelDraft('');
      setSpecializationDraft('');
      setAcademicStep(2);
      return;
    }
    if (academicStep === 2) {
      const options = educationSystemDraft === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS : BTEC_GRADE_OPTIONS;
      if (!options.some(option => option.value === gradeLevelDraft)) {
        setNotice('اختر الصف الدراسي المتاح في النظام المحدد.');
        return;
      }
      setAcademicStep(3);
      return;
    }
    if (academicStep === 3) {
      const specialization = normalizeBtecSpecialization(specializationDraft);
      if (!BTEC_SPECIALIZATION_OPTIONS.includes(
        specialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
      )) {
        setNotice('اختر أحد تخصصي BTEC المعتمدين.');
        return;
      }
      return;
    }
  }

  function previousAcademicStep() {
    setNotice('');
    setAcademicStep(current => Math.max(1, current - 1));
  }

  async function saveAcademicProfile() {
    if (!academicDocumentExists) {
      setNotice('يتم تجهيز ملف الطالب. انتظر ظهور سجل الحساب ثم احفظ البيانات الأكاديمية.');
      return;
    }

    const section = educationSystemDraft === 'academic'
      ? (sectionDraft === 'other' ? customSectionDraft.trim() : sectionDraft)
      : '';
    const specialization = normalizeBtecSpecialization(specializationDraft);
    const gradeOptions = educationSystemDraft === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS : BTEC_GRADE_OPTIONS;

    if (!educationSystemDraft || !gradeOptions.some(option => option.value === gradeLevelDraft)) {
      setNotice('النظام أو الصف الدراسي غير صالح.');
      return;
    }
    if (educationSystemDraft === 'vocational_technical'
      && !BTEC_SPECIALIZATION_OPTIONS.includes(
        specialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
      )) {
      setNotice('اختر أحد تخصصي BTEC المعتمدين.');
      return;
    }
    if (educationSystemDraft === 'academic' && (!section || section.length > 30)) {
      setNotice('حدد الشعبة الأكاديمية، وبحد أقصى 30 حرفاً.');
      return;
    }

    setSaving(true);
    setNotice('');
    try {
      await updateDoc(doc(db, 'studentProfiles', user.uid), {
        educationSystem: educationSystemDraft,
        gradeLevel: gradeLevelDraft,
        specialization: educationSystemDraft === 'vocational_technical' ? specialization : '',
        section,
        academicProfileUpdatedAt: serverTimestamp(),
      });
      setAcademicProfile({
        educationSystem: educationSystemDraft,
        gradeLevel: gradeLevelDraft,
        specialization: educationSystemDraft === 'vocational_technical' ? specialization : '',
        section,
        schoolId: academicProfile?.schoolId,
      });
      setAcademicEditing(false);
      setNotice('تم حفظ بياناتك الأكاديمية. ستظهر لك أقسام المنصة المناسبة لنظامك وتخصصك.');
    } catch (error) {
      console.error('EduTrack academic profile save failed:', error);
      setNotice('تعذّر حفظ الملف الأكاديمي. تحقق من الاتصال ثم حاول مجدداً.');
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile() {
    if (isAdmin) return;
    const cleanName = profileName.trim();
    const cleanPhone = phoneNumber.trim();
    if (cleanName.length > 80) { setNotice('الاسم يجب ألا يتجاوز 80 حرفاً.'); return; }
    if (cleanPhone && !/^[+0-9 ()-]{7,25}$/.test(cleanPhone)) {
      setNotice('رقم الهاتف غير صالح. استخدم الأرقام مع رمز الدولة عند الحاجة.'); return;
    }
    if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || birthDate > today || age === null)) {
      setNotice('تاريخ الميلاد غير صالح.'); return;
    }
    setSaving(true);
    setNotice('');
    try {
      await setDoc(doc(db, 'users', user.uid, 'private', 'studentData'), {
        profileName: cleanName,
        birthDate,
        phoneNumber: cleanPhone,
        profileUpdatedAt: serverTimestamp(),
      }, { merge: true });
      setNotice('تم حفظ بيانات الملف الشخصي.');
    } catch (error) {
      console.error('EduTrack profile settings save failed:', error);
      setNotice('تعذّر حفظ البيانات. تحقق من الاتصال ثم حاول مجدداً.');
    } finally { setSaving(false); }
  }

  async function requestEmailChange() {
    const nextEmail = emailDraft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      setNotice('أدخل بريداً إلكترونياً صحيحاً.'); return;
    }
    if (nextEmail === (user.email || '').trim().toLowerCase()) {
      setNotice('هذا هو البريد الإلكتروني الحالي للحساب.'); return;
    }
    setEmailVerificationBusy(true);
    setNotice('');
    try {
      await verifyBeforeUpdateEmail(user, nextEmail);
      setNotice('أرسلنا رابط تأكيد إلى البريد الجديد. سيبقى بريد الحساب الحالي كما هو حتى تفتح الرابط وتؤكد التغيير.');
    } catch (error) {
      console.error('EduTrack email change verification failed:', error);
      const code = (error as { code?: string }).code || '';
      setNotice(code === 'auth/requires-recent-login'
        ? 'لأمان الحساب، سجّل الخروج ثم ادخل مجدداً قبل تغيير البريد الإلكتروني.'
        : code === 'auth/email-already-in-use'
          ? 'هذا البريد مرتبط بحساب آخر.'
          : 'تعذّر إرسال رابط تأكيد البريد. تحقق من الاتصال وصحة البريد ثم حاول مجدداً.');
    } finally {
      setEmailVerificationBusy(false);
    }
  }

  async function saveNotificationSettings() {
    setNotificationBusy(true);
    setNotice('');
    let next = { ...updatePreferences };
    try {
      if (next.notificationsEnabled) {
        const granted = await requestUpdateNotificationPermission();
        setNotificationPermission(granted ? 'granted' : await getUpdateNotificationPermission());
        if (!granted) {
          next = { ...next, notificationsEnabled: false };
          setUpdatePreferences(next);
          setNotice('لم يُمنح إذن إشعارات النظام. فعّله من إعدادات Android ثم احفظ الخيارات مجدداً.');
          return;
        }
      }
      saveUpdateBackgroundPreferences(next);
      setNotice(next.backgroundEnabled
        ? 'تم حفظ الإعدادات. سيبحث Android عن تحديثات وفق الفاصل المحدد ويرسل إشعاراً عند توفر إصدار جديد.'
        : 'تم حفظ الإعدادات. فحص التحديثات بالخلفية متوقف.');
    } catch (error) {
      console.error('[EduTrack] Could not save update notification settings:', error);
      setNotice('تعذّر حفظ الإعدادات أو إعداد قناة الإشعارات. حاول مرة أخرى.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function enableUpdateNotifications() {
    setNotificationBusy(true);
    setNotice('');
    try {
      const granted = await requestUpdateNotificationPermission();
      const status = await getUpdateNotificationPermission();
      setNotificationPermission(status);
      if (!granted) {
        setNotice('لم يتم تفعيل الإشعارات بعد. اسمح بإشعارات EduTrack من نافذة Android أو افتح إعدادات إشعارات التطبيق أدناه.');
        return;
      }
      const next = { ...updatePreferences, notificationsEnabled: true, backgroundEnabled: true };
      setUpdatePreferences(next);
      saveUpdateBackgroundPreferences(next);
      setNotice('تم تفعيل إذن إشعارات Android والفحص بالخلفية وإنشاء قناة التحديثات. أرسل إشعاراً تجريبياً للتأكد من ظهوره في لوحة الإشعارات.');
    } catch (error) {
      console.error('[EduTrack] Android notification permission request failed:', error);
      setNotificationPermission(await getUpdateNotificationPermission());
      setNotice(error instanceof Error ? error.message : 'تعذّر طلب إذن إشعارات Android.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function openNotificationSettings() {
    setNotificationBusy(true);
    setNotice('');
    try {
      await openUpdateNotificationSettings();
      setNotice('افتح صفحة إشعارات EduTrack في Android، ثم فعّل السماح بالإشعارات والقنوات.');
    } catch (error) {
      console.error('[EduTrack] Could not open Android notification settings:', error);
      setNotice(error instanceof Error ? error.message : 'تعذّر فتح إعدادات إشعارات التطبيق.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function sendTestNotification() {
    setNotificationBusy(true);
    setNotice('');
    try {
      await sendUpdateNotificationTest();
      setNotificationPermission('granted');
      setNotice('تم جدولة إشعار تجريبي ليظهر في لوحة إشعارات الجهاز.');
    } catch (error) {
      console.error('[EduTrack] Test notification failed:', error);
      setNotificationPermission(await getUpdateNotificationPermission());
      setNotice(error instanceof Error ? error.message : 'تعذّر إرسال الإشعار التجريبي.');
    } finally {
      setNotificationBusy(false);
    }
  }

  const back = () => { setSection('menu'); setNotice(''); };
  return <section className="page-content settings-page">
    <div className="page-intro"><span className="section-kicker">EDUTRACK · SETTINGS</span><h1>الإعدادات</h1><p>إدارة معلومات حسابك والتعرّف على المنصة وضوابط استخدامها.</p></div>
    {section === 'menu' && <div className="settings-grid">
      {!isAdmin && <button className="settings-tile settings-tile-academic" type="button" onClick={() => {
        setSection('academic');
        setAcademicEditing(!isAcademicProfileComplete(academicProfile));
        setAcademicStep(1);
        setNotice('');
      }}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v18H6.5A2.5 2.5 0 0 0 4 23V5.5ZM20 5.5A2.5 2.5 0 0 0 17.5 3H12v18h5.5A2.5 2.5 0 0 1 20 23V5.5Z"/></svg></span><b>النظام والملف الأكاديمي</b><small>{isAcademicProfileComplete(academicProfile)
         ? getEducationSystemLabel(academicProfile?.educationSystem) + ' · ' + getGradeLabel(academicProfile?.gradeLevel) + ' · ' + (academicProfile?.educationSystem === 'academic' ? 'الشعبة ' + academicProfile.section : normalizeBtecSpecialization(academicProfile?.specialization))
         : 'حدد النظام والصف، ثم الشعبة الأكاديمية أو تخصص BTEC'}</small><i>←</i></button>}
      {!isAdmin && <button className="settings-tile" onClick={() => setSection('profile')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-1.5a7 7 0 0 1 14 0V21"/></svg></span><b>الملف الشخصي</b><small>الاسم وتاريخ الميلاد والعمر الحالي</small><i>←</i></button>}
      {!isAdmin && <button className="settings-tile settings-tile-feedback" type="button" onClick={() => setSection('feedback')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H9l-5 4v-6.5z"/></svg></span><b>تقديم الملاحظات</b><small>إرسال اقتراح أو تقييم التجربة أو الإبلاغ عن مشكلة</small><i>←</i></button>}
      <button className="settings-tile" onClick={() => setSection('about')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg></span><b>لمحة عن التطبيق</b><small>تعرف على EduTrack وأقسامه</small><i>←</i></button>
      <button className="settings-tile" onClick={() => setSection('terms')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7m-7 4h7"/></svg></span><b>شروط الاستخدام والتعامل</b><small>حقوق المستخدم ومسؤولياته وقواعد المنصة</small><i>←</i></button>
      <button className="settings-tile" onClick={() => setSection('safety')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 8 3v5.5c0 4.5-3 7.7-8 9.5-5-1.8-8-5-8-9.5V6z"/></svg></span><b>السلامة الرقمية</b><small>وسائل الحماية والخصوصية المتاحة</small><i>←</i></button>
      <button className="settings-tile settings-tile-accent" type="button" onClick={onOpenUpdates}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.5-3"/></svg></span>{updateAvailable && <em className="settings-update-indicator" role="status" aria-label="يتوفر تحديث جديد" title="يتوفر تحديث جديد">تحديث متاح</em>}<b>مركز التحديثات</b><small>عرض الإصدار المثبّت وتنزيل التحديثات المتاحة</small><i>←</i></button>
      <button className="settings-tile" type="button" onClick={onOpenAccountSwitcher}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg></span><b>تبديل الحسابات</b><small>الانتقال إلى حساب محفوظ على هذا الجهاز</small><i>←</i></button>
      <button className="settings-tile" type="button" onClick={onAddAccount}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 21v-1a6.5 6.5 0 0 1 13 0v1M19 8v8m-4-4h8"/></svg></span><b>تسجيل الدخول بحساب آخر</b><small>فتح شاشة الدخول لإضافة حساب جديد</small><i>←</i></button>
      <button className="settings-tile" type="button" onClick={() => setSection('updates')}><span className="settings-tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></span><b>إعدادات إشعارات التحديثات</b><small>إدارة الإشعارات والفحص التلقائي في الخلفية</small><i>←</i></button>
    </div>}
    {section !== 'menu' && <div className="content-card settings-detail">
      {!requireAcademicProfile && <button className="settings-back" onClick={back}>→ العودة إلى الإعدادات</button>}
      {section === 'academic' && !isAdmin && <>
        <span className="section-kicker">ACADEMIC PROFILE</span>
        <h2>النظام والملف الأكاديمي</h2>
        {academicLoading ? <p>جارٍ تحميل بياناتك الأكاديمية…</p> : !academicEditing && isAcademicProfileComplete(academicProfile) ? <>
          <p className="settings-lead">هذا الملف يحدد المواد والأقسام التعليمية التي تظهر في EduTrack. يمكنك طلب تعديل بياناتك من هذه الصفحة.</p>
          <div className="academic-profile-summary">
            <div><span>النظام الدراسي</span><b>{getEducationSystemLabel(academicProfile?.educationSystem)}</b></div>
            <div><span>الصف</span><b>{getGradeLabel(academicProfile?.gradeLevel)}</b></div>
            {academicProfile?.educationSystem === 'vocational_technical' && <div><span>التخصص</span><b>{academicProfile.specialization}</b></div>}
            {academicProfile?.educationSystem === 'academic' && <div><span>الشعبة</span><b>{academicProfile.section || '—'}</b></div>}
          </div>
          <button type="button" className="primary-btn settings-save" onClick={() => {
            setEducationSystemDraft(academicProfile?.educationSystem || '');
            setGradeLevelDraft(academicProfile?.gradeLevel || '');
            const specialization = normalizeBtecSpecialization(academicProfile?.specialization || '');
            setSpecializationDraft(BTEC_SPECIALIZATION_OPTIONS.includes(
              specialization as typeof BTEC_SPECIALIZATION_OPTIONS[number],
            ) ? specialization : '');
            const sectionValue = academicProfile?.section || '';
            setSectionDraft(schoolDirectory.sections.includes(sectionValue) ? sectionValue : sectionValue ? 'other' : '');
            setCustomSectionDraft(schoolDirectory.sections.includes(sectionValue) ? '' : sectionValue);
            setAcademicStep(1);
            setAcademicEditing(true);
            setNotice('');
          }}>تعديل البيانات الأكاديمية</button>
        </> : <>
          <p className="settings-lead">اختر النظام والصف. يحتاج المسار الأكاديمي إلى شعبة، أما BTEC فيعتمد على التخصص ولا يستخدم الشعب.</p>
          <div className="academic-step-indicator"><span>الخطوة {academicStep} من 3</span><b>{academicStep === 1 ? 'اختيار النظام' : academicStep === 2 ? 'اختيار الصف' : (educationSystemDraft === 'academic' ? 'اختيار الشعبة' : 'اختيار التخصص')}</b></div>
          {academicStep === 1 && <div className="academic-system-options">
            {EDUCATION_SYSTEM_OPTIONS.map(option => <button type="button" key={option.value} className={educationSystemDraft === option.value ? 'academic-system-option is-selected' : 'academic-system-option'} onClick={() => {
              setEducationSystemDraft(option.value);
              setGradeLevelDraft('');
              setSpecializationDraft('');
              setSectionDraft('');
              setCustomSectionDraft('');
              setNotice('');
            }}>
              <span className="academic-system-option-mark">{educationSystemDraft === option.value ? '✓' : ''}</span>
              <strong>{option.label}</strong>
              <small>{option.description}</small>
            </button>)}
          </div>}
          {academicStep === 2 && <label className="settings-field">الصف الدراسي
            <select value={gradeLevelDraft} onChange={event => setGradeLevelDraft(event.target.value)}>
              <option value="">اختر الصف</option>
              {(educationSystemDraft === 'academic' ? SCHOOL_ACADEMIC_GRADE_OPTIONS : BTEC_GRADE_OPTIONS).map(option => <option key={option.value} value={option.value}>{getGradeLabel(option.value)}</option>)}
            </select>
          </label>}
          {academicStep === 3 && <div className="academic-specialization-fields">
            {educationSystemDraft === 'vocational_technical' ? <label className="settings-field">التخصص المهني أو التقني
              <select value={specializationDraft} onChange={event => setSpecializationDraft(event.target.value)}>
                <option value="">اختر التخصص</option>
                {BTEC_SPECIALIZATION_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </label> : <>
              <label className="settings-field">الشعبة الأكاديمية
                <select value={sectionDraft} onChange={event => setSectionDraft(event.target.value)}>
                  <option value="">اختر الشعبة</option>
                  {schoolDirectory.sections.map(option => <option key={option} value={option}>الشعبة {option}</option>)}
                  <option value="other">شعبة أخرى</option>
                </select>
              </label>
              {sectionDraft === 'other' && <label className="settings-field">اكتب اسم الشعبة
                <input maxLength={30} value={customSectionDraft} onChange={event => setCustomSectionDraft(event.target.value)} placeholder="مثال: أ أو ب" />
              </label>}
            </>}
          </div>}
          <div className="academic-wizard-actions">
            {academicStep > 1 && <button type="button" className="outline-btn" onClick={previousAcademicStep}>السابق</button>}
            {academicStep < 3
              ? <button type="button" className="primary-btn" onClick={continueAcademicSetup}>متابعة <span>←</span></button>
              : <button type="button" className="primary-btn" onClick={() => void saveAcademicProfile()} disabled={saving || !academicDocumentExists}>{saving ? 'جارٍ الحفظ…' : 'حفظ الملف الأكاديمي'}</button>}
          </div>
          {!academicDocumentExists && <p className="settings-notice" role="status">يتم إنشاء سجل الطالب في قاعدة البيانات. سيصبح الحفظ متاحاً بعد اكتمال التجهيز.</p>}
        </>}
      </>}
      {section === 'profile' && !isAdmin && <>
        <span className="section-kicker">PERSONAL PROFILE</span><h2>الملف الشخصي</h2>
        <p className="settings-lead">بياناتك الشخصية والدراسية في مكان واحد. يمكنك تعديل بيانات التواصل، ويحتاج تغيير البريد الإلكتروني إلى تأكيده من صندوق الوارد.</p>
        {loading || academicLoading ? <p>جارٍ تحميل بياناتك…</p> : <>
          <div className="academic-profile-summary profile-academic-summary">
            <div><span>الاسم الظاهر</span><b>{profileName.trim() || accountName || 'لم يحدد بعد'}</b></div>
            <div><span>العمر</span><b>{age === null ? 'لم يحدد بعد' : `${age} سنة`}</b></div>
            <div><span>الصف</span><b>{academicProfile?.gradeLevel ? getGradeLabel(academicProfile.gradeLevel) : 'لم يحدد بعد'}</b></div>
            <div><span>الشعبة</span><b>{academicProfile?.educationSystem === 'academic' ? academicProfile.section || 'لم تحدد بعد' : academicProfile?.specialization || 'غير مطبق'}</b></div>
          </div>
          <label className="settings-field">الاسم
            <input value={profileName} maxLength={80} onChange={e => setProfileName(e.target.value)} placeholder={accountName || 'اكتب الاسم الذي تفضّل ظهوره'} />
          </label>
          <label className="settings-field">تاريخ الميلاد
            <input type="date" value={birthDate} max={today} onChange={e => setBirthDate(e.target.value)} />
          </label>
          <label className="settings-field">رقم الهاتف
            <input type="tel" inputMode="tel" autoComplete="tel" value={phoneNumber} maxLength={25} onChange={e => setPhoneNumber(e.target.value)} placeholder="+962 7X XXX XXXX" />
          </label>
          <div className="age-display"><span>العمر الحالي</span><strong>{age === null ? '—' : `${age} سنة`}</strong><small>{birthDate ? 'يُحسب تلقائياً من تاريخ الميلاد' : 'أدخل تاريخ الميلاد لاحتساب العمر'}</small></div>
          <label className="settings-field">البريد الإلكتروني
            <input type="email" inputMode="email" autoComplete="email" value={emailDraft} onChange={e => setEmailDraft(e.target.value)} />
          </label>
          <button className="outline-btn profile-email-verify" type="button" onClick={() => void requestEmailChange()} disabled={emailVerificationBusy || !emailDraft.trim()}>
            {emailVerificationBusy ? 'جارٍ إرسال رابط التأكيد…' : 'تأكيد تغيير البريد الإلكتروني'}
          </button>
          <button className="primary-btn settings-save" onClick={() => void saveProfile()} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ البيانات الشخصية'}</button>
        </>}
      </>}
      {section === 'feedback' && <>
        <span className="section-kicker">FEEDBACK · SUPPORT</span>
        <h2>التقييم والملاحظات</h2>
        <p className="settings-lead">أرسل تقييمك أو شارك ملاحظة أو بلّغ عن مشكلة، وستصل إلى إدارة المنصة.</p>
        <StudentFeedbackPanel />
      </>}
      {section === 'updates' && <>
        <span className="section-kicker">BACKGROUND UPDATES</span>
        <h2>إشعارات التحديثات</h2>
        <p className="settings-lead">يمكن للتطبيق فحص ملف الإصدار أثناء وجوده بالخلفية وإظهار إشعار في لوحة إشعارات Android عند اكتشاف إصدار جديد. لا يتم تنزيل التحديث أو تثبيته تلقائياً.</p>
        <div className="settings-info-list">
          <article>
            <b>حالة إذن الإشعارات</b>
            <p>{notificationPermission === 'granted' ? 'الإشعارات مفعّلة لهذا التطبيق. يمكنك إرسال إشعار تجريبي للتحقق.' : notificationPermission === 'denied' ? 'إشعارات EduTrack محظورة من Android. استخدم زر فتح إعدادات الإشعارات وفعّل السماح بالإشعارات.' : notificationPermission === 'unsupported' ? 'هذه الصلاحية تتوفر في تطبيق Android المثبّت، وليست في نسخة الموقع.' : notificationPermission === 'prompt' || notificationPermission === 'prompt-with-rationale' ? 'لم تمنح التطبيق إذن الإشعارات بعد. اضغط زر السماح أدناه لإظهار نافذة Android.' : 'جارٍ التحقق من إذن إشعارات Android.'}</p>
          </article>
        </div>
        {notificationPermission !== 'unsupported' && <div className="update-permission-actions">
          <button className="primary-btn" type="button" onClick={() => void enableUpdateNotifications()} disabled={notificationBusy}>
            {notificationBusy ? 'جارٍ التفعيل…' : notificationPermission === 'granted' && updatePreferences.backgroundEnabled && updatePreferences.notificationsEnabled ? 'إشعارات التحديثات مفعّلة' : notificationPermission === 'granted' ? 'تفعيل فحص التحديثات بالخلفية' : 'السماح بإشعارات التحديثات'}
          </button>
          <button className="outline-btn" type="button" onClick={() => void openNotificationSettings()} disabled={notificationBusy}>
            فتح إعدادات إشعارات EduTrack
          </button>
        </div>}
        <label className="update-preference-row">
          <span><b>فحص التحديثات بالخلفية</b><small>يعمل عبر جدولة النظام حتى عندما لا تكون المنصة مفتوحة</small></span>
          <input type="checkbox" checked={updatePreferences.backgroundEnabled} onChange={e => setUpdatePreferences(current => ({ ...current, backgroundEnabled: e.target.checked }))} />
        </label>
        <label className="update-preference-row">
          <span><b>إظهار إشعار عند توفر تحديث</b><small>يظهر في لوحة إشعارات الجهاز وليس داخل الموقع فقط</small></span>
          <input type="checkbox" checked={updatePreferences.notificationsEnabled} onChange={e => setUpdatePreferences(current => ({ ...current, notificationsEnabled: e.target.checked }))} />
        </label>
        <label className="settings-field">الفاصل المطلوب بين عمليات الفحص
          <select value={String(updatePreferences.intervalMinutes)} onChange={e => setUpdatePreferences(current => ({ ...current, intervalMinutes: Number(e.target.value) as UpdateBackgroundPreferences['intervalMinutes'] }))}>
            <option value="5">كل 5 دقائق (قد يؤخر Android التنفيذ حسب البطارية والاتصال)</option>
            <option value="15">كل 15 دقيقة</option>
            <option value="30">كل 30 دقيقة</option>
            <option value="60">كل ساعة</option>
            <option value="180">كل 3 ساعات</option>
            <option value="360">كل 6 ساعات</option>
          </select>
        </label>
        <label className="update-preference-row">
          <span><b>التنبيهات الأمنية فقط</b><small>أرسل إشعاراً عند تصنيف الإصدار كإصلاح أمني، أو احتوائه على إصلاحات أمنية معلنة</small></span>
          <input type="checkbox" checked={updatePreferences.securityOnly} onChange={e => setUpdatePreferences(current => ({ ...current, securityOnly: e.target.checked }))} />
        </label>
        <label className="update-preference-row">
          <span><b>الفحص عبر Wi-Fi فقط</b><small>لا ينفّذ الفحص بالخلفية عند استخدام بيانات الهاتف</small></span>
          <input type="checkbox" checked={updatePreferences.wifiOnly} onChange={e => setUpdatePreferences(current => ({ ...current, wifiOnly: e.target.checked }))} />
        </label>
        <div className="update-notification-actions">
          <button className="primary-btn settings-save" onClick={() => void saveNotificationSettings()} disabled={notificationBusy}>{notificationBusy ? 'جارٍ الحفظ…' : 'حفظ خيارات الإشعارات'}</button>
          <button className="outline-btn" onClick={() => void sendTestNotification()} disabled={notificationBusy}>إرسال إشعار تجريبي</button>
        </div>
        <p className="settings-disclaimer">ملاحظة: الفاصل 5 دقائق هو طلب جدولة متكرر، وليس موعداً مضموناً؛ قد يؤخر Android التنفيذ بسبب وضع توفير الطاقة أو Doze أو قيود الشبكة. الفواصل الأخرى كذلك قد تتأخر عن الوقت المحدد. يلزم فتح التطبيق بعد تثبيته مرة واحدة ومنح إذن الإشعارات. إيقاف التطبيق قسرياً من إعدادات النظام قد يمنع مهام الخلفية حتى فتحه مجدداً.</p>
      </>}
      {section === 'about' && <><span className="section-kicker">ABOUT EDUTRACK</span><h2>لمحة عن التطبيق</h2><p className="settings-lead">EduTrack منصة تعليمية رقمية تجمع أدوات متابعة التعلّم والمهام والنتائج في مساحة واحدة.</p><div className="settings-info-list"><article><b>المتابعة الدراسية</b><p>عرض الجدول والمهام والمواد التعليمية المنشورة.</p></article><article><b>العلامات والتحصيل</b><p>متابعة العلامات المسجلة من الإدارة ومراجعة ملخص الأداء.</p></article><article><b>أدوات الطالب</b><p>المكتبة والمنبّه الدراسي ومركز التحديثات وإدارة الحساب.</p></article><article><b>الإدارة</b><p>تتيح صلاحيات إدارية محددة إدارة سجلات العلامات والوحدات والامتحانات المنشورة.</p></article></div><small className="settings-version">EduTrack · منصة التعليم المتكاملة</small></>}
      {section === 'terms' && <><span className="section-kicker">TERMS & CONDUCT</span><h2>شروط الاستخدام والتعامل</h2><p className="settings-lead">باستخدام المنصة، يلتزم المستخدم بالقواعد التالية للمحافظة على بيئة تعليمية آمنة ومنظمة.</p><ol className="settings-terms"><li>استخدم حسابك الشخصي فقط، ولا تشارك كلمة المرور أو رموز التحقق مع أي شخص.</li><li>قدّم معلومات صحيحة عند اختيار إدخال بيانات الملف الشخصي، وتذكّر أن الاسم وتاريخ الميلاد اختياريان.</li><li>لا تحاول الوصول إلى حسابات الآخرين أو بياناتهم أو تجاوز الصلاحيات المحددة لحسابك.</li><li>لا تنشر محتوى مسيئاً أو مخالفاً أو ينتهك حقوق الآخرين، وتعامل باحترام مع الطلاب والمعلمين والإدارة.</li><li>العلامات والامتحانات والوحدات الإدارية تُدار من الحساب المخوّل، ولا يجوز العبث بها أو انتحال صفة الإدارة.</li><li>استخدم المواد التعليمية لأغراض التعلّم، واحترم حقوق الملكية الفكرية ومصادر المحتوى.</li><li>أبلغ إدارة المنصة عن أي خلل أمني أو محتوى غير مناسب، ولا تستغل الخلل أو تنشر تفاصيله لاستهداف الآخرين.</li><li>قد تتطلب بعض الخدمات اتصالاً بالإنترنت، وقد تتأخر المزامنة عند انقطاع الاتصال.</li></ol><p className="settings-disclaimer">هذه إرشادات استخدام داخلية للمنصة، وليست بديلاً عن إشعارات أو شروط قانونية رسمية عند اعتمادها من الجهة المالكة.</p></>}
      {section === 'safety' && <><span className="section-kicker">DIGITAL SAFETY</span><h2>أدوات السلامة الرقمية المستخدمة</h2><p className="settings-lead">تعتمد EduTrack على ضوابط تقنية وتنظيمية للحد من الوصول غير المصرح به وحماية بيانات الحسابات.</p><div className="settings-info-list"><article><b>Firebase Authentication</b><p>إدارة تسجيل الدخول والتحقق من البريد الإلكتروني قبل إتاحة الوصول إلى المنصة.</p></article><article><b>Firestore Security Rules</b><p>قواعد تتحقق من هوية المستخدم وملكية سجل الطالب، وتقيّد عمليات الإدارة بالحساب الإداري المخوّل.</p></article><article><b>عزل بيانات الحساب</b><p>تُحفظ بيانات الطالب الخاصة ضمن مساحة مرتبطة بمعرّف حسابه، ولا يُفترض أن تكون قابلة للقراءة من حساب طالب آخر.</p></article><article><b>صلاحيات حسب الدور</b><p>الطالب يطّلع على سجله، بينما تبقى إدارة العلامات والوحدات والامتحانات ضمن صلاحيات الإدارة.</p></article><article><b>جلسات الحساب</b><p>تُدار جلسات الدخول عبر Firebase، مع إمكانية التبديل بين الحسابات المحفوظة على الجهاز.</p></article></div><p className="settings-disclaimer">تنبيه: لا تعرض المنصة حالياً مصادقة ثنائية أو مراقبة أمنية لحظية مخصصة؛ لذلك احمِ جهازك وكلمة مرورك، وسجّل الخروج عند استخدام جهاز مشترك.</p></>}
      {notice && <p className="settings-notice" role="status">{notice}</p>}
    </div>}
  </section>;
}
