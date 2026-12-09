import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface StudyAlarmNativePlugin {
  schedule(options: { alarms: { id: number; at: number; title: string; body: string; soundUri?: string }[] }): Promise<void>;
  cancel(options: { ids: number[] }): Promise<void>;
  canUseFullScreenIntent(): Promise<{ allowed: boolean }>;
  openFullScreenIntentSettings(): Promise<void>;
  listRingtones(): Promise<{ ringtones: { title: string; uri: string }[] }>;
  previewRingtone(options: { uri: string }): Promise<void>;
  stopRingtonePreview(): Promise<void>;
}
const StudyAlarmNative = registerPlugin<StudyAlarmNativePlugin>('StudyAlarmNative');
import { LocalNotifications } from '@capacitor/local-notifications';

type StudyAlarm = {
  id: number;
  title: string;
  subject: string;
  time: string;
  days: number[];
  enabled: boolean;
  notificationIds: number[];
  ringtoneUri?: string;
};

const STORAGE_PREFIX = 'edutrack_study_alarms_v1_';
const weekDays = [
  { value: 0, label: 'الأحد', short: 'ح' },
  { value: 1, label: 'الاثنين', short: 'ن' },
  { value: 2, label: 'الثلاثاء', short: 'ث' },
  { value: 3, label: 'الأربعاء', short: 'ر' },
  { value: 4, label: 'الخميس', short: 'خ' },
  { value: 5, label: 'الجمعة', short: 'ج' },
  { value: 6, label: 'السبت', short: 'س' },
];
function readAlarms(key: string): StudyAlarm[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.map((alarm: StudyAlarm) => ({
      ...alarm,
      // Migrate alarms saved before seconds were supported.
      time: /^\d{2}:\d{2}$/.test(alarm.time) ? `${alarm.time}:00` : alarm.time,
    })) : [];
  } catch {
    return [];
  }
}

function nextOccurrence(time: string, days: number[]) {
  const [hour, minute, second = 0] = time.split(':').map(Number);
  const now = new Date();
  for (let offset = 0; offset < 8; offset += 1) {
    const candidate = new Date(now);
    candidate.setDate(now.getDate() + offset);
    candidate.setHours(hour, minute, second, 0);
    if (days.includes(candidate.getDay()) && candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

function alarmNotificationIds(alarm: StudyAlarm): number[] {
  const recurringIds = Array.isArray(alarm.notificationIds) ? alarm.notificationIds : [];
  return [...new Set([...recurringIds, alarm.id + 1000000000])];
}

function formatDays(days: number[]) {
  if (days.length === 7) return 'كل أيام الأسبوع';
  if (days.length === 5 && [0, 1, 2, 3, 4].every(day => days.includes(day))) return 'أيام الدراسة';
  return weekDays.filter(day => days.includes(day.value)).map(day => day.label).join('، ');
}

function AlarmCenter({ userId, subjects, visible }: { userId: string; subjects: string[]; visible: boolean }) {
  const storageKey = STORAGE_PREFIX + userId;
  const [alarms, setAlarms] = useState<StudyAlarm[]>(() => readAlarms(storageKey));
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState('جارٍ تحميل إعدادات المنبهات...');
  const cloudSnapshotRef = useRef('');
  const [title, setTitle] = useState('موعد المذاكرة');
  const [subject, setSubject] = useState(subjects[0] || 'مذاكرة عامة');
  const [editingAlarmId, setEditingAlarmId] = useState<number | null>(null);
  const [time, setTime] = useState('16:00:00');
  const [ringtoneUri, setRingtoneUri] = useState('default');
  const [ringtoneOptions, setRingtoneOptions] = useState<{ title: string; uri: string }[]>([]);
  const [ringtoneMessage, setRingtoneMessage] = useState(Capacitor.isNativePlatform() ? 'جارٍ تحميل نغمات الهاتف...' : 'تتوفر معاينة النغمة داخل تطبيق Android.');
  const [ringtonePreviewMessage, setRingtonePreviewMessage] = useState('');
  const [ringtonePreviewPlaying, setRingtonePreviewPlaying] = useState(false);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [message, setMessage] = useState('');
  const [activeAlarm, setActiveAlarm] = useState<StudyAlarm | null>(null);
  const [permission, setPermission] = useState('unknown');
  const [exactPermission, setExactPermission] = useState('unknown');
  const [fullScreenAllowed, setFullScreenAllowed] = useState(true);
  const alarmsRef = useRef(alarms);
  useEffect(() => { alarmsRef.current = alarms; }, [alarms]);

  useEffect(() => {
    setCloudReady(false);
    cloudSnapshotRef.current = '';
    const alarmRef = doc(db, 'studentWorkspace', userId, 'settings', 'alarms');
    const unsubscribe = onSnapshot(alarmRef, snapshot => {
      if (!snapshot.exists()) {
        cloudSnapshotRef.current = '__missing__';
        setCloudSyncStatus('سيتم حفظ إعداداتك على السحابة عند أول مزامنة.');
        setCloudReady(true);
        return;
      }
      const raw = snapshot.data().alarms;
      const remote = Array.isArray(raw) ? raw.filter((item): item is Record<string, unknown> =>
        !!item && typeof item === 'object' && Number.isFinite(Number((item as Record<string, unknown>).id))
        && typeof (item as Record<string, unknown>).title === 'string'
        && typeof (item as Record<string, unknown>).subject === 'string'
        && typeof (item as Record<string, unknown>).time === 'string'
        && Array.isArray((item as Record<string, unknown>).days)
      ).map(item => ({
        id: Number(item.id),
        title: String(item.title).slice(0, 48),
        subject: String(item.subject).slice(0, 80),
        time: String(item.time),
        days: (item.days as unknown[]).map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6),
        enabled: item.enabled === true,
      })).filter(item => item.days.length > 0) : [];
      cloudSnapshotRef.current = JSON.stringify(remote);
      setAlarms(current => {
        const localById = new Map(current.map(item => [item.id, item]));
        return remote.map(item => {
          const local = localById.get(item.id);
          return {
            ...item,
            notificationIds: item.days.map(day => item.id + day + 1),
            ringtoneUri: local?.ringtoneUri || 'default',
          };
        }).sort((a, b) => a.time.localeCompare(b.time));
      });
      setCloudSyncStatus('إعدادات المنبهات متزامنة مع حسابك.');
      setCloudReady(true);
    }, error => {
      console.error('[EduTrack] Alarm cloud sync failed:', error);
      setCloudSyncStatus('تعذّرت مزامنة المنبهات؛ ستبقى النسخة المحلية متاحة.');
      setCloudReady(true);
    });
    return () => unsubscribe();
  }, [userId]);

  useEffect(() => {
    if (!cloudReady) return;
    const cloudAlarms = alarms.map(({ id, title, subject, time, days, enabled }) => ({
      id, title, subject, time, days, enabled,
    }));
    const serialized = JSON.stringify(cloudAlarms);
    if (serialized === cloudSnapshotRef.current) return;
    const timer = window.setTimeout(() => {
      setDoc(doc(db, 'studentWorkspace', userId, 'settings', 'alarms'), {
        alarms: cloudAlarms,
        updatedAt: serverTimestamp(),
      }, { merge: true }).then(() => {
        cloudSnapshotRef.current = serialized;
        setCloudSyncStatus('إعدادات المنبهات محفوظة سحابياً.');
      }).catch(error => {
        console.error('[EduTrack] Alarm cloud write failed:', error);
        setCloudSyncStatus('تعذّر حفظ المنبهات سحابياً؛ لم تُحذف نسختك المحلية.');
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [alarms, cloudReady, userId]);

  const enabledCount = useMemo(() => alarms.filter(alarm => alarm.enabled).length, [alarms]);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(alarms));
  }, [alarms, storageKey]);

  useEffect(() => {
    // Defer device queries until the student actually opens the alarm section.
    if (!visible) return;
    if (Capacitor.isNativePlatform()) {
      let active = true;
      StudyAlarmNative.listRingtones().then(result => {
        const available = Array.isArray(result.ringtones)
          ? result.ringtones.filter(item => item && typeof item.uri === 'string' && item.uri.length > 0)
          : [];
        if (!active) return;
        setRingtoneOptions(available);
        setRingtoneMessage(available.length
          ? `تم العثور على ${available.length} نغمة من الهاتف.`
          : 'لم يعرض الهاتف نغمات إضافية؛ يمكنك استخدام النغمة الافتراضية للهاتف.');
      }).catch(error => {
        console.warn('EduTrack ringtone list failed:', error);
        if (active) setRingtoneMessage('تعذّر قراءة قائمة النغمات؛ ستبقى النغمة الافتراضية متاحة.');
      });
      Promise.all([LocalNotifications.checkPermissions(), LocalNotifications.checkExactNotificationSetting()])
        .then(([display, exact]) => { setPermission(display.display); setExactPermission(exact.exact_alarm); })
        .catch(error => { console.error('EduTrack permission check failed:', error); setPermission('unknown'); setExactPermission('unknown'); });
      return () => { active = false; };
    }
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  }, [visible]);

  useEffect(() => {
    if (!visible || !Capacitor.isNativePlatform()) return;
    const refreshFullScreenPermission = () => {
      StudyAlarmNative.canUseFullScreenIntent()
        .then(result => setFullScreenAllowed(result.allowed))
        .catch(error => {
          console.warn('EduTrack full-screen intent permission check failed:', error);
          setFullScreenAllowed(true);
        });
    };
    refreshFullScreenPermission();
    document.addEventListener('visibilitychange', refreshFullScreenPermission);
    window.addEventListener('focus', refreshFullScreenPermission);
    return () => {
      document.removeEventListener('visibilitychange', refreshFullScreenPermission);
      window.removeEventListener('focus', refreshFullScreenPermission);
    };
  }, [visible]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let handles: { remove: () => Promise<void> }[] = [];
    Promise.all([
      LocalNotifications.addListener('localNotificationReceived', notification => {
        const alarmId = Number(notification.extra?.alarmId);
        const found = alarmsRef.current.find(alarm => alarm.id === alarmId);
        if (found) setActiveAlarm(found);
      }),
      LocalNotifications.addListener('localNotificationActionPerformed', event => {
        // Update notifications share the Android notification service, but they
        // must never be interpreted as study alarms.
        const rawAlarmId = event.notification.extra?.alarmId;
        if (rawAlarmId === undefined || rawAlarmId === null) return;
        const alarmId = Number(rawAlarmId);
        if (!Number.isFinite(alarmId)) return;
        const found = alarmsRef.current.find(alarm => alarm.id === alarmId);
        if (!found) return;
        setActiveAlarm(found);
        window.dispatchEvent(new Event('edutrack:open-alarms'));
      }),
    ]).then(listeners => {
      if (active) handles = listeners;
      else listeners.forEach(listener => void listener.remove());
    }).catch(error => console.warn('EduTrack alarm listeners failed:', error));
    return () => {
      active = false;
      handles.forEach(listener => void listener.remove());
    };
  }, []);

  // Keep the alarm service mounted while the student navigates between EduTrack pages.
  // Browser alarms are foreground-only: browsers do not guarantee timers after a tab is closed.
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const timers: number[] = [];
    alarms.filter(alarm => alarm.enabled).forEach(alarm => {
      const next = nextOccurrence(alarm.time, alarm.days);
      if (!next) return;
      const delay = Math.max(0, next.getTime() - Date.now());
      const timer = window.setTimeout(() => {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('حان وقت الدراسة | EduTrack', {
            body: alarm.subject + ' · ' + alarm.title,
            tag: 'edutrack-alarm-' + alarm.id,
            requireInteraction: true,
          });
        }
        if ('vibrate' in navigator) navigator.vibrate([300, 150, 300, 150, 500]);
        setActiveAlarm(alarm);
        setAlarms(current => [...current]);
      }, delay);
      timers.push(timer);
    });
    return () => timers.forEach(window.clearTimeout);
  }, [alarms]);

  async function requestAlarmPermission() {
    if (Capacitor.isNativePlatform()) {
      const result = await LocalNotifications.requestPermissions();
      setPermission(result.display);
      return result.display === 'granted';
    }
    if (typeof Notification === 'undefined') {
      setPermission('unsupported');
      return false;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    return result === 'granted';
  }

  async function toggleRingtonePreview() {
    if (!Capacitor.isNativePlatform()) {
      setRingtonePreviewMessage('معاينة النغمة متاحة داخل تطبيق Android فقط.');
      return;
    }
    try {
      if (ringtonePreviewPlaying) {
        await StudyAlarmNative.stopRingtonePreview();
        setRingtonePreviewPlaying(false);
        setRingtonePreviewMessage('تم إيقاف معاينة النغمة.');
      } else {
        await StudyAlarmNative.previewRingtone({ uri: ringtoneUri });
        setRingtonePreviewPlaying(true);
        setRingtonePreviewMessage('تعمل المعاينة الآن؛ اضغط إيقاف عند الانتهاء.');
      }
    } catch (error) {
      console.warn('EduTrack ringtone preview failed:', error);
      setRingtonePreviewPlaying(false);
      setRingtonePreviewMessage('تعذّر تشغيل هذه النغمة. جرّب النغمة الافتراضية أو نغمة أخرى.');
    }
  }

  async function ensureExactAlarmPermission() {
    if (!Capacitor.isNativePlatform()) return true;
    let status = await LocalNotifications.checkExactNotificationSetting();
    setExactPermission(status.exact_alarm);
    if (status.exact_alarm !== 'granted') {
      setMessage('افتح إعداد «المنبّهات والتذكيرات» لـ EduTrack واسمح به، ثم ارجع إلى التطبيق.');
      await LocalNotifications.changeExactNotificationSetting();
      status = await LocalNotifications.checkExactNotificationSetting();
      setExactPermission(status.exact_alarm);
    }
    return status.exact_alarm === 'granted';
  }

  async function scheduleNative(alarm: StudyAlarm, oldIds: number[] = alarmNotificationIds(alarm)) {
    if (!Capacitor.isNativePlatform()) return null;
    // Android uses ONE native AlarmManager pipeline. Do not also schedule
    // Capacitor LocalNotifications with the same IDs: that second notification
    // can overwrite the full-screen notification and downgrade it to a normal
    // shade notification, which only opens after the student taps it.
    if (oldIds.length) {
      try { await LocalNotifications.cancel({ notifications: oldIds.map(id => ({ id })) }); } catch { /* already cancelled */ }
      try { await StudyAlarmNative.cancel({ ids: oldIds }); } catch (error) { console.warn('Native alarm cancellation failed:', error); }
    }
    if (!alarm.enabled) return null;
    const nativeEntries = alarm.days.map(day => {
      const occurrence = nextOccurrence(alarm.time, [day]);
      return occurrence ? { id: alarm.id + day + 1, at: occurrence.getTime(), title: 'حان وقت الدراسة', body: alarm.subject + ' · ' + alarm.title, soundUri: alarm.ringtoneUri || 'default' } : null;
    }).filter((entry): entry is { id: number; at: number; title: string; body: string; soundUri: string } => entry !== null);
    await StudyAlarmNative.schedule({ alarms: nativeEntries });
    return null;
  }

  useEffect(() => {
    if (!cloudReady || !Capacitor.isNativePlatform()) return;
    void Promise.all(alarms.map(alarm => scheduleNative(alarm, alarmNotificationIds(alarm))))
      .catch(error => console.warn('[EduTrack] Could not refresh synced native alarms:', error));
  }, [alarms, cloudReady]);

  async function addAlarm() {
    if (!time || days.length === 0 || !title.trim()) {
      setMessage('أدخل اسم المنبّه والوقت وحدد يوماً واحداً على الأقل.');
      return;
    }
    try {
      const granted = await requestAlarmPermission();
      if (!granted) {
        setMessage(Capacitor.isNativePlatform()
          ? 'اسمح بإشعارات EduTrack من إعدادات الهاتف لتفعيل المنبّه.'
          : 'اسمح بالإشعارات من المتصفح. يعمل منبّه الويب ما دامت صفحة المنصة مفتوحة.');
        return;
      }
      const exactAllowed = Capacitor.isNativePlatform() ? await ensureExactAlarmPermission() : true;
      const existing = editingAlarmId === null ? null : alarms.find(item => item.id === editingAlarmId) || null;
      const id = existing ? existing.id : Math.floor(Date.now() % 1000000000);
      const alarm: StudyAlarm = {
        id,
        title: title.trim(),
        subject,
        time,
        days: [...days].sort(),
        enabled: true,
        notificationIds: days.map(day => id + day + 1),
        ringtoneUri,
      };
      const scheduleWarning = Capacitor.isNativePlatform() ? await scheduleNative(alarm, existing ? alarmNotificationIds(existing) : []) : null;
      if (ringtonePreviewPlaying && Capacitor.isNativePlatform()) {
        try { await StudyAlarmNative.stopRingtonePreview(); } catch { /* preview may have ended */ }
        setRingtonePreviewPlaying(false);
        setRingtonePreviewMessage('');
      }
      setAlarms(current => (existing
        ? current.map(item => item.id === existing.id ? alarm : item)
        : [...current, alarm]).sort((a, b) => a.time.localeCompare(b.time)));
      setEditingAlarmId(null);
      setTitle('موعد المذاكرة');
      setRingtoneUri('default');
      setMessage(!exactAllowed
        ? 'تم حفظ المنبّه بإشعار احتياطي؛ اسمح بالمنبّهات الدقيقة ليعمل في وقته المحدد.'
        : scheduleWarning
        ? 'تم ضبط المنبّه، لكن قد يتأخر التنبيه لأن إذن المنبّهات الدقيقة غير مفعّل.'
        : Capacitor.isNativePlatform()
          ? 'تم ضبط المنبّه على أندرويد. سيصل إشعار مجدول حتى عند إغلاق التطبيق.'
          : 'تم ضبط المنبّه. اترك صفحة EduTrack مفتوحة ليعمل في الوقت المحدد.');
    } catch (error) {
      console.error('EduTrack alarm scheduling failed:', error);
      const detail = error instanceof Error ? error.message : String(error);
      const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code || '') : '';
      console.error('EduTrack alarm scheduling details:', { code, detail });
      setMessage(code ? `تعذّر ضبط المنبّه (${code}): ${detail}` : `تعذّر ضبط المنبّه: ${detail}`);
    }
  }

  async function toggleAlarm(alarm: StudyAlarm) {
    const updated = { ...alarm, enabled: !alarm.enabled };
    try {
      const exactAllowed = Capacitor.isNativePlatform() && updated.enabled
        ? await ensureExactAlarmPermission()
        : true;
      const scheduleWarning = Capacitor.isNativePlatform()
        ? await scheduleNative(updated, alarmNotificationIds(alarm))
        : null;
      setAlarms(current => current.map(item => item.id === alarm.id ? updated : item));
      setMessage(updated.enabled && !exactAllowed
        ? 'تم تفعيل المنبّه بإشعار احتياطي؛ اسمح بالمنبّهات الدقيقة ليعمل في وقته المحدد.'
        : scheduleWarning
          ? 'تم التفعيل، لكن قد يتأخر التنبيه دون إذن المنبّهات الدقيقة.'
          : (updated.enabled ? 'تم تفعيل المنبّه.' : 'تم إيقاف المنبّه.'));
    } catch (error) {
      console.error('EduTrack alarm update failed:', error);
      setMessage('تعذّر تحديث المنبّه. تحقق من صلاحيات الإشعارات.');
    }
  }

  async function deleteAlarm(alarm: StudyAlarm) {
    try {
      if (Capacitor.isNativePlatform()) {
        const ids = alarmNotificationIds(alarm);
        await LocalNotifications.cancel({ notifications: ids.map(id => ({ id })) });
        await StudyAlarmNative.cancel({ ids });
      }
      setAlarms(current => current.filter(item => item.id !== alarm.id));
      setMessage('تم حذف المنبّه.');
    } catch (error) {
      console.error('EduTrack alarm deletion failed:', error);
      setMessage('تعذّر حذف الإشعار المجدول.');
    }
  }

  function snooze() {
    if (!activeAlarm) return;
    const alarm = activeAlarm;
    setActiveAlarm(null);
    if (Capacitor.isNativePlatform()) {
      const id = alarm.id + 1000000000;
      void StudyAlarmNative.schedule({
        alarms: [{
          id,
          at: Date.now() + 5 * 60 * 1000,
          title: 'تذكير الدراسة | EduTrack',
          body: alarm.subject + ' · ' + alarm.title,
          soundUri: alarm.ringtoneUri || 'default',
        }],
      }).catch(error => {
        console.error('EduTrack native snooze failed:', error);
        setMessage('تعذّر تأجيل المنبّه. تحقق من صلاحيات المنبّهات.');
      });
    } else {
      window.setTimeout(() => {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('تذكير الدراسة | EduTrack', { body: alarm.subject + ' · ' + alarm.title });
        }
        setActiveAlarm(alarm);
      }, 5 * 60 * 1000);
    }
  }

  return (
    <>
    <section className="page-content alarm-page" style={{ display: visible ? undefined : 'none' }}>
      <div className="page-intro alarm-intro">
        <span className="section-kicker">STUDY PLANNER · SMART ALARM</span>
        <h1>منبّهك الدراسي</h1>
        <p>نظّم مواعيد المذاكرة، واختر المادة وأيام التكرار، واترك EduTrack يذكّرك بوقتك.</p>
        <p className="alarm-cloud-status" role="status">{cloudSyncStatus}</p>
      </div>

      <div className="alarm-hero content-card">
        <div className="alarm-hero-copy">
          <span className="alarm-live-label"><i /> تنظيم وقتك يبدأ من هنا</span>
          <h2>كل موعد دراسة،<br /><em>خطوة نحو إنجازك.</em></h2>
          <p>منبّهات مرتبطة بموادك الدراسية، بتكرار أسبوعي وإشعارات مخصصة.</p>
          <div className="alarm-hero-stats">
            <div><b>{alarms.length}</b><small>إجمالي المنبّهات</small></div>
            <div><b>{enabledCount}</b><small>منبّهات مفعّلة</small></div>
          </div>
        </div>
        <div className="alarm-hero-art" aria-hidden="true">
          <div className="alarm-orbit alarm-orbit-one" />
          <div className="alarm-orbit alarm-orbit-two" />
          <div className="alarm-clock-face"><span>EDU</span><b>⏰</b><small>TIME TO LEARN</small></div>
        </div>
      </div>

      <div className="alarm-layout">
        <div className="content-card alarm-form-card">
          <div className="card-heading"><div><span className="section-kicker">NEW REMINDER</span><h3>إنشاء منبّه جديد</h3></div><span className="alarm-form-icon">＋</span></div>
          <label className="alarm-field">اسم المنبّه<input value={title} onChange={event => setTitle(event.target.value)} maxLength={48} placeholder="مثلاً: مراجعة قبل الاختبار" /></label>
          <label className="alarm-field">المادة الدراسية<select value={subject} onChange={event => setSubject(event.target.value)}>{subjects.map(item => <option key={item}>{item}</option>)}</select></label>
          <label className="alarm-field">وقت التنبيه<input type="time" step="1" value={time} onChange={event => setTime(event.target.value)} aria-label="اختر الساعة والدقيقة والثانية" /></label>
          <div className="alarm-field alarm-ringtone-field">
            <label htmlFor="alarm-ringtone-select">نغمة المنبّه</label>
            <div className="alarm-ringtone-controls">
              <select id="alarm-ringtone-select" value={ringtoneUri} onChange={async event => {
                const value = event.target.value;
                setRingtoneUri(value);
                setRingtonePreviewMessage('');
                if (ringtonePreviewPlaying && Capacitor.isNativePlatform()) {
                  try { await StudyAlarmNative.stopRingtonePreview(); } catch { /* preview may have ended */ }
                  setRingtonePreviewPlaying(false);
                }
              }}>
                <option value="default">النغمة الافتراضية للمنبّه</option>
                {ringtoneOptions.map(option => <option key={option.uri} value={option.uri}>{option.title}</option>)}
              </select>
              <button type="button" className="alarm-ringtone-preview" onClick={() => void toggleRingtonePreview()} disabled={!Capacitor.isNativePlatform()}>
                {ringtonePreviewPlaying ? 'إيقاف الصوت' : 'استمع للنغمة'}
              </button>
            </div>
            <small className="alarm-ringtone-status" aria-live="polite">{ringtoneMessage} {ringtonePreviewMessage}</small>
          </div>
          <div className="alarm-field"><span>تكرار المنبّه</span><div className="alarm-days">{weekDays.map(day => <button type="button" key={day.value} className={days.includes(day.value) ? 'selected' : ''} aria-pressed={days.includes(day.value)} onClick={() => setDays(current => current.includes(day.value) ? current.filter(value => value !== day.value) : [...current, day.value])}><b>{day.short}</b><small>{day.label}</small></button>)}</div></div>
          <div className="alarm-form-actions">
            <button className="primary-btn alarm-submit" onClick={addAlarm}>{editingAlarmId === null ? 'حفظ وضبط المنبّه' : 'حفظ التعديلات'} <span>←</span></button>
            {editingAlarmId !== null && <button type="button" className="alarm-cancel-edit" onClick={() => { setEditingAlarmId(null); setTitle('موعد المذاكرة'); setSubject(subjects[0] || 'مذاكرة عامة'); setTime('16:00:00'); setDays([0, 1, 2, 3, 4]); setRingtoneUri('default'); }}>إلغاء</button>}
          </div>
          {message && <p className="alarm-message" role="status">{message}</p>}
          <div className="alarm-permission-note"><span>◈</span><p>{Capacitor.isNativePlatform() ? 'تعمل إشعارات أندرويد المجدولة بعد إغلاق التطبيق، وفق صلاحيات النظام وإعدادات توفير البطارية.' : 'في الويب، يجب إبقاء صفحة EduTrack مفتوحة؛ المتصفح لا يضمن تشغيل المؤقت بعد إغلاق الصفحة.'}<small className="alarm-permission-status">حالة الإشعارات: {permission === 'granted' ? 'مسموح' : permission === 'denied' ? 'مرفوض' : permission === 'unsupported' ? 'غير مدعوم' : 'لم يتم التحقق بعد'} · دقة المنبّه: {exactPermission === 'granted' ? 'مسموح' : exactPermission === 'denied' ? 'غير مسموح' : exactPermission === 'prompt' || exactPermission === 'prompt-with-rationale' ? 'يتطلب موافقة' : 'لم يتم التحقق'} · الظهور على الشاشة: {fullScreenAllowed ? 'مسموح' : 'يتطلب تفعيلاً'}</small>{Capacitor.isNativePlatform() && !fullScreenAllowed && <button type="button" className="primary-btn" style={{ marginTop: 10 }} onClick={() => void StudyAlarmNative.openFullScreenIntentSettings()}>السماح بظهور المنبّه على الشاشة</button>}</p></div>
        </div>

        <div className="content-card alarm-list-card">
          <div className="card-heading"><div><span className="section-kicker">YOUR SCHEDULE</span><h3>منبّهاتك الحالية</h3></div><span className="alarm-count">{enabledCount} نشط</span></div>
          {alarms.length === 0 ? <div className="empty-state alarm-empty"><span>◷</span><b>لا توجد منبّهات بعد</b><small>أنشئ أول منبّه لتنظيم مواعيد دراستك.</small></div> : <div className="alarm-list">{alarms.map(alarm => <article className={'alarm-item ' + (!alarm.enabled ? 'is-disabled' : '')} key={alarm.id}>
            <div className="alarm-time"><b>{alarm.time.length === 5 ? `${alarm.time}:00` : alarm.time}</b><small>{alarm.enabled ? 'مفعّل' : 'متوقف'}</small></div>
            <div className="alarm-details"><b>{alarm.title}</b><span>{alarm.subject}</span><small>{formatDays(alarm.days)}</small></div>
            <div className="alarm-actions"><button type="button" onClick={() => { setEditingAlarmId(alarm.id); setTitle(alarm.title); setSubject(alarm.subject); setTime(alarm.time); setDays([...alarm.days]); setRingtoneUri(alarm.ringtoneUri || 'default'); }} className="alarm-edit" aria-label="تعديل المنبّه">✎</button><button type="button" onClick={() => void toggleAlarm(alarm)} aria-label={alarm.enabled ? 'إيقاف المنبّه' : 'تشغيل المنبّه'} className={'alarm-switch ' + (alarm.enabled ? 'on' : '')}><i /></button><button type="button" onClick={() => void deleteAlarm(alarm)} className="alarm-delete" aria-label="حذف المنبّه">×</button></div>
          </article>)}</div>}
        </div>
      </div>

    </section>
    {activeAlarm && <div className="alarm-ringing" role="alertdialog" aria-modal="true" aria-label="منبّه الدراسة">
      <div className="alarm-ringing-card">
        <div className="alarm-ringing-icon">⏰</div>
        <span>EDUTRACK · STUDY TIME</span>
        <h2>حان وقت الدراسة!</h2>
        <p>{activeAlarm.subject}</p>
        <small>{activeAlarm.title}</small>
        <div className="alarm-ringing-actions"><button onClick={snooze}>غفوة 5 دقائق</button><button onClick={() => setActiveAlarm(null)}>إيقاف</button></div>
      </div>
    </div>}
    </>
  );
}

// The alarm service remains mounted, but its large hidden UI must not rerender on every page change.
export default memo(AlarmCenter);
