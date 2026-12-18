import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import './focus-center.css';

type FocusSession = {
  id: string;
  subject: string;
  seconds: number;
  completedAt: number;
};

type ActiveTimer = {
  mode: 'focus' | 'break';
  subject: string;
  durationSeconds: number;
  remainingSeconds: number;
  endAt: number;
  startedAt: number;
  paused: boolean;
};

type FocusData = {
  dailyGoalMinutes: number;
  sessions: FocusSession[];
  active: ActiveTimer | null;
};

const BREAK_SECONDS = 5 * 60;
const DURATION_OPTIONS = [25, 45, 60];
const GOAL_OPTIONS = [60, 90, 120, 180];

function emptyData(): FocusData {
  return { dailyGoalMinutes: 120, sessions: [], active: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function loadFocusData(key: string): FocusData {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return emptyData();
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return emptyData();

    const goal = Number(parsed.dailyGoalMinutes);
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions.filter((item): item is FocusSession => {
          if (!isRecord(item)) return false;
          return typeof item.id === 'string'
            && typeof item.subject === 'string'
            && Number.isFinite(Number(item.seconds))
            && Number(item.seconds) > 0
            && Number.isFinite(Number(item.completedAt));
        }).map(item => ({
          id: item.id,
          subject: item.subject.slice(0, 80),
          seconds: Math.min(14400, Number(item.seconds)),
          completedAt: Number(item.completedAt),
        })).slice(0, 180)
      : [];

    let active: ActiveTimer | null = null;
    if (isRecord(parsed.active)
      && (parsed.active.mode === 'focus' || parsed.active.mode === 'break')
      && typeof parsed.active.subject === 'string'
      && Number.isFinite(Number(parsed.active.durationSeconds))
      && Number.isFinite(Number(parsed.active.remainingSeconds))
      && Number.isFinite(Number(parsed.active.endAt))
      && Number.isFinite(Number(parsed.active.startedAt))) {
      active = {
        mode: parsed.active.mode,
        subject: parsed.active.subject.slice(0, 80),
        durationSeconds: Math.max(1, Math.min(14400, Number(parsed.active.durationSeconds))),
        remainingSeconds: Math.max(0, Math.min(14400, Number(parsed.active.remainingSeconds))),
        endAt: Number(parsed.active.endAt),
        startedAt: Number(parsed.active.startedAt),
        paused: parsed.active.paused === true,
      };
    }

    return {
      dailyGoalMinutes: Number.isFinite(goal) ? Math.max(30, Math.min(360, goal)) : 120,
      sessions,
      active,
    };
  } catch {
    return emptyData();
  }
}

function localDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  return date.getFullYear() + '-'
    + String(date.getMonth() + 1).padStart(2, '0') + '-'
    + String(date.getDate()).padStart(2, '0');
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours > 0) return hours + ' س ' + remainder + ' د';
  return minutes + ' د';
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0');
}

function makeSession(subject: string, seconds: number, startedAt = Date.now()): FocusSession {
  const completedAt = Date.now();
  // Stable IDs prevent two devices finishing the same timer from creating duplicate sessions.
  return { id: 'focus-' + startedAt, subject, seconds, completedAt };
}

function normalizeCloudActive(value: unknown): ActiveTimer | null {
  if (!isRecord(value)
    || (value.mode !== 'focus' && value.mode !== 'break')
    || typeof value.subject !== 'string'
    || !Number.isFinite(Number(value.durationSeconds))
    || !Number.isFinite(Number(value.remainingSeconds))
    || !Number.isFinite(Number(value.endAt))
    || !Number.isFinite(Number(value.startedAt))) return null;

  return {
    mode: value.mode,
    subject: value.subject.slice(0, 80),
    durationSeconds: Math.max(1, Math.min(14400, Math.floor(Number(value.durationSeconds)))),
    remainingSeconds: Math.max(0, Math.min(14400, Math.floor(Number(value.remainingSeconds)))),
    endAt: Math.max(0, Math.floor(Number(value.endAt))),
    startedAt: Math.max(0, Math.floor(Number(value.startedAt))),
    paused: value.paused === true,
  };
}

function normalizeCloudSession(value: unknown, documentId: string): FocusSession | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id : documentId;
  const seconds = Number(value.seconds);
  const completedAt = Number(value.completedAt);
  if (!id || id !== documentId || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)
    || typeof value.subject !== 'string' || !value.subject.trim()
    || !Number.isInteger(seconds) || seconds < 1 || seconds > 14400
    || !Number.isFinite(completedAt) || completedAt <= 0) return null;
  return { id, subject: value.subject.slice(0, 80), seconds, completedAt };
}

function focusStateSignature(value: Pick<FocusData, 'dailyGoalMinutes' | 'active'>): string {
  return JSON.stringify({ dailyGoalMinutes: value.dailyGoalMinutes, active: value.active });
}

function mergeFocusSessions(local: FocusSession[], remote: FocusSession[]): FocusSession[] {
  const sessionsById = new Map<string, FocusSession>();
  local.forEach(session => sessionsById.set(session.id, session));
  remote.forEach(session => sessionsById.set(session.id, session));
  return [...sessionsById.values()].sort((a, b) => b.completedAt - a.completedAt).slice(0, 180);
}

export default function FocusCenter({
  userId,
  subjects,
}: {
  userId: string;
  subjects: string[];
}) {
  const storageKey = 'edutrack:focus:' + userId;
  const [data, setData] = useState<FocusData>(() => loadFocusData(storageKey));
  const [selectedSubject, setSelectedSubject] = useState(subjects[0] || 'مذاكرة عامة');
  const [durationMinutes, setDurationMinutes] = useState(25);
  const [now, setNow] = useState(() => Date.now());
  const [storageWarning, setStorageWarning] = useState('');
  const [cloudStatus, setCloudStatus] = useState<'loading' | 'synced' | 'offline' | 'error'>('loading');
  const cloudReadyRef = useRef(false);
  const remoteSessionIdsRef = useRef<Set<string>>(new Set());
  const uploadedSessionIdsRef = useRef<Set<string>>(new Set());
  const lastCloudStateSignatureRef = useRef('');
  const migrationCompleteRef = useRef(false);
  const latestDataRef = useRef(data);

  useEffect(() => {
    if (subjects.length && !subjects.includes(selectedSubject)) {
      setSelectedSubject(subjects[0]);
    }
  }, [subjects, selectedSubject]);

  useEffect(() => {
    latestDataRef.current = data;
    try {
      localStorage.setItem(storageKey, JSON.stringify(data));
      setStorageWarning('');
    } catch (error) {
      console.warn('[EduTrack] Could not save focus data locally:', error);
      setStorageWarning('تعذّر حفظ السجل على هذا الجهاز. تحقق من مساحة التخزين المتاحة.');
    }
  }, [data, storageKey]);

  // Sync the running timer, daily target, and completed sessions to this student's private cloud workspace.
  useEffect(() => {
    cloudReadyRef.current = false;
    setCloudStatus('loading');
    let stateReady = false;
    let sessionsReady = false;
    let initialized = false;
    let remoteStateExists = false;
    let remoteGoal = 120;
    let remoteActive: ActiveTimer | null = null;
    let remoteMigrationComplete = false;
    let remoteSessions: FocusSession[] = [];

    const stateRef = doc(db, 'studentWorkspace', userId, 'focusState', 'main');
    const sessionsQuery = query(
      collection(db, 'studentWorkspace', userId, 'focusSessions'),
      orderBy('completedAt', 'desc'),
      limit(180),
    );

    const initializeCloudState = () => {
      if (initialized || !stateReady || !sessionsReady) return;
      initialized = true;

      const local = latestDataRef.current;
      const hasLegacyLocalData = local.sessions.length > 0
        || local.active !== null
        || local.dailyGoalMinutes !== 120;
      const shouldMigrateLocal = hasLegacyLocalData && !remoteMigrationComplete;
      const initialState = remoteStateExists
        ? {
            dailyGoalMinutes: shouldMigrateLocal && remoteGoal === 120 && local.dailyGoalMinutes !== 120
              ? local.dailyGoalMinutes
              : remoteGoal,
            active: remoteActive ?? (shouldMigrateLocal ? local.active : null),
          }
        : { dailyGoalMinutes: local.dailyGoalMinutes, active: local.active };
      const migrationComplete = remoteMigrationComplete || shouldMigrateLocal;

      remoteSessionIdsRef.current = new Set(remoteSessions.map(session => session.id));
      lastCloudStateSignatureRef.current = focusStateSignature(initialState);
      migrationCompleteRef.current = migrationComplete;
      cloudReadyRef.current = true;
      setData(current => ({
        ...current,
        dailyGoalMinutes: initialState.dailyGoalMinutes,
        active: initialState.active,
        sessions: mergeFocusSessions(current.sessions, remoteSessions),
      }));

      // Preserve old device-only state even when another device created an empty cloud document first.
      // Once the legacy data is imported, the marker prevents stale devices from restoring it again.
      if (!remoteStateExists || shouldMigrateLocal) {
        void setDoc(stateRef, {
          dailyGoalMinutes: initialState.dailyGoalMinutes,
          active: initialState.active,
          migrationComplete,
          updatedAt: serverTimestamp(),
        }).catch(error => {
          console.error('[EduTrack] Could not initialize cloud focus state:', error);
          setCloudStatus('error');
        });
      }
      setCloudStatus('synced');
    };

    const stopState = onSnapshot(stateRef, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) {
        setCloudStatus('offline');
        return;
      }
      stateReady = true;
      remoteStateExists = snapshot.exists();
      if (remoteStateExists) {
        const value = snapshot.data();
        if (value) {
          const parsedGoal = Number(value.dailyGoalMinutes);
          remoteGoal = Number.isInteger(parsedGoal) && parsedGoal >= 30 && parsedGoal <= 360
            ? parsedGoal
            : 120;
          remoteActive = normalizeCloudActive(value.active);
          remoteMigrationComplete = value.migrationComplete === true;
          migrationCompleteRef.current = remoteMigrationComplete;
        }
      }

      if (!initialized) {
        initializeCloudState();
        return;
      }
      if (remoteStateExists) {
        const nextState = { dailyGoalMinutes: remoteGoal, active: remoteActive };
        const signature = focusStateSignature(nextState);
        if (signature !== lastCloudStateSignatureRef.current) {
          lastCloudStateSignatureRef.current = signature;
          setData(current => ({
            ...current,
            dailyGoalMinutes: nextState.dailyGoalMinutes,
            active: nextState.active,
          }));
        }
      }
      setCloudStatus('synced');
    }, error => {
      console.error('[EduTrack] Cloud focus state listener failed:', error);
      setCloudStatus('error');
    });

    const stopSessions = onSnapshot(sessionsQuery, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) {
        setCloudStatus('offline');
        return;
      }
      sessionsReady = true;
      remoteSessions = snapshot.docs
        .map(item => normalizeCloudSession(item.data(), item.id))
        .filter((item): item is FocusSession => item !== null);
      remoteSessionIdsRef.current = new Set(remoteSessions.map(session => session.id));

      if (!initialized) {
        initializeCloudState();
        return;
      }
      setData(current => ({
        ...current,
        sessions: mergeFocusSessions(current.sessions, remoteSessions),
      }));
      setCloudStatus('synced');
    }, error => {
      console.error('[EduTrack] Cloud focus history listener failed:', error);
      setCloudStatus('error');
    });

    return () => {
      stopState();
      stopSessions();
      cloudReadyRef.current = false;
    };
  }, [storageKey, userId]);

  useEffect(() => {
    if (!cloudReadyRef.current) return;
    const state = { dailyGoalMinutes: data.dailyGoalMinutes, active: data.active };
    const signature = focusStateSignature(state);
    if (signature === lastCloudStateSignatureRef.current) return;
    lastCloudStateSignatureRef.current = signature;
    void setDoc(doc(db, 'studentWorkspace', userId, 'focusState', 'main'), {
      ...state,
      migrationComplete: migrationCompleteRef.current,
      updatedAt: serverTimestamp(),
    }).then(() => {
      setCloudStatus('synced');
    }).catch(error => {
      console.error('[EduTrack] Cloud focus state save failed:', error);
      setCloudStatus('offline');
    });
  }, [data.dailyGoalMinutes, data.active, userId]);

  useEffect(() => {
    if (!cloudReadyRef.current) return;
    const missingSessions = data.sessions.filter(session =>
      session.id.length <= 128
      && /^[A-Za-z0-9_-]+$/.test(session.id)
      && !remoteSessionIdsRef.current.has(session.id)
      && !uploadedSessionIdsRef.current.has(session.id),
    );
    if (!missingSessions.length) return;

    const batch = writeBatch(db);
    missingSessions.forEach(session => {
      uploadedSessionIdsRef.current.add(session.id);
      batch.set(doc(db, 'studentWorkspace', userId, 'focusSessions', session.id), {
        id: session.id,
        subject: session.subject.slice(0, 80),
        seconds: Math.floor(session.seconds),
        completedAt: Math.floor(session.completedAt),
      });
    });
    void batch.commit().then(() => {
      missingSessions.forEach(session => remoteSessionIdsRef.current.add(session.id));
      setCloudStatus('synced');
    }).catch(error => {
      missingSessions.forEach(session => uploadedSessionIdsRef.current.delete(session.id));
      console.error('[EduTrack] Cloud focus session sync failed:', error);
      setCloudStatus('offline');
    });
  }, [data.sessions, userId]);

  useEffect(() => {
    if (!data.active || data.active.paused) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [data.active?.endAt, data.active?.paused]);

  const active = data.active;
  const remainingSeconds = active
    ? active.paused
      ? active.remainingSeconds
      : Math.max(0, Math.ceil((active.endAt - now) / 1000))
    : 0;

  useEffect(() => {
    if (!active || active.paused || remainingSeconds > 0) return;
    setData(current => {
      const currentActive = current.active;
      if (!currentActive || currentActive.paused || currentActive.endAt > Date.now()) return current;
      const completedAt = Date.now();
      if (currentActive.mode === 'focus') {
        const session = makeSession(currentActive.subject, currentActive.durationSeconds, currentActive.startedAt);
        return {
          ...current,
          sessions: [session, ...current.sessions].slice(0, 180),
          active: {
            mode: 'break',
            subject: 'استراحة قصيرة',
            durationSeconds: BREAK_SECONDS,
            remainingSeconds: BREAK_SECONDS,
            endAt: completedAt + BREAK_SECONDS * 1000,
            startedAt: completedAt,
            paused: false,
          },
        };
      }
      return { ...current, active: null };
    });
  }, [active?.endAt, active?.paused, remainingSeconds]);

  const todayKey = localDateKey(now);
  const weekStart = useMemo(() => {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - date.getDay());
    return date.getTime();
  }, [todayKey]);

  const todaySessions = useMemo(
    () => data.sessions.filter(session => localDateKey(session.completedAt) === todayKey),
    [data.sessions, todayKey],
  );
  const weekSessions = useMemo(
    () => data.sessions.filter(session => session.completedAt >= weekStart),
    [data.sessions, weekStart],
  );
  const todaySeconds = todaySessions.reduce((total, session) => total + session.seconds, 0);
  const weekSeconds = weekSessions.reduce((total, session) => total + session.seconds, 0);
  const progress = active?.mode === 'focus'
    ? Math.min(100, Math.max(0, (1 - remainingSeconds / active.durationSeconds) * 100))
    : 0;
  const timerLabel = formatClock(remainingSeconds);

  function startFocus() {
    const startedAt = Date.now();
    const seconds = durationMinutes * 60;
    setNow(startedAt);
    setData(current => ({
      ...current,
      active: {
        mode: 'focus',
        subject: selectedSubject,
        durationSeconds: seconds,
        remainingSeconds: seconds,
        endAt: startedAt + seconds * 1000,
        startedAt,
        paused: false,
      },
    }));
  }

  function togglePause() {
    const actionAt = Date.now();
    setNow(actionAt);
    setData(current => {
      if (!current.active) return current;
      if (current.active.paused) {
        return {
          ...current,
          active: {
            ...current.active,
            endAt: actionAt + current.active.remainingSeconds * 1000,
            paused: false,
          },
        };
      }
      const remaining = Math.max(0, Math.ceil((current.active.endAt - actionAt) / 1000));
      return {
        ...current,
        active: { ...current.active, remainingSeconds: remaining, endAt: 0, paused: true },
      };
    });
  }

  function finishEarly() {
    setData(current => {
      if (!current.active || current.active.mode !== 'focus') return current;
      const remaining = current.active.paused
        ? current.active.remainingSeconds
        : Math.max(0, Math.ceil((current.active.endAt - Date.now()) / 1000));
      const elapsed = Math.max(0, current.active.durationSeconds - remaining);
      const sessions = elapsed > 0
        ? [makeSession(current.active.subject, elapsed, current.active.startedAt), ...current.sessions].slice(0, 180)
        : current.sessions;
      return { ...current, sessions, active: null };
    });
  }

  function cancelTimer() {
    setData(current => ({ ...current, active: null }));
  }

  function changeGoal(goal: number) {
    setData(current => ({ ...current, dailyGoalMinutes: goal }));
  }

  const latestSessions = data.sessions.slice(0, 6);
  const isBreak = active?.mode === 'break';

  return (
    <section className="page-content focus-page">
      <div className="page-intro focus-intro">
        <span className="section-kicker">FOCUS · STUDY ROUTINE</span>
        <h1>وضع التركيز</h1>
        <p>جلسات دراسة محددة الوقت، استراحات قصيرة، ومتابعة ساعات إنجازك يومًا بعد يوم.</p>
      </div>

      <div className="focus-layout">
        <section className="content-card focus-session-card" aria-label="مؤقت الدراسة">
          <div className="focus-card-heading">
            <div>
              <span className="section-kicker">{isBreak ? 'TIME TO REST' : active ? 'SESSION IN PROGRESS' : 'READY WHEN YOU ARE'}</span>
              <h2>{isBreak ? 'استراحة مستحقة' : active ? 'حافظ على تركيزك' : 'ابدأ جلسة هادئة'}</h2>
              <p>{isBreak ? 'ابتعد قليلًا عن الشاشة، ثم عُد بطاقة أفضل.' : active ? 'أغلق المشتتات وركّز على مهمة واحدة.' : 'اختر المادة والمدة، ثم ابدأ دون الحاجة إلى إعدادات معقدة.'}</p>
            </div>
            <span className="focus-status-mark" aria-hidden="true">{isBreak ? '☕' : '◎'}</span>
          </div>

          {!active && (
            <div className="focus-setup">
              <label className="focus-field">
                <span>المادة الدراسية</span>
                <select value={selectedSubject} onChange={event => setSelectedSubject(event.target.value)}>
                  {subjects.map(subject => <option key={subject} value={subject}>{subject}</option>)}
                  {!subjects.includes(selectedSubject) && <option value={selectedSubject}>{selectedSubject}</option>}
                </select>
              </label>
              <div className="focus-duration-picker">
                <span>مدة الجلسة</span>
                <div>
                  {DURATION_OPTIONS.map(minutes => (
                    <button key={minutes} type="button" className={durationMinutes === minutes ? 'selected' : ''} onClick={() => setDurationMinutes(minutes)}>
                      {minutes} دقيقة
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {active && (
            <div className="focus-active-subject">
              <span>{isBreak ? 'الآن' : 'المادة الحالية'}</span>
              <strong>{active.subject}</strong>
              {active.paused && <small>المؤقّت متوقف مؤقتًا</small>}
            </div>
          )}

          <div className="focus-timer-area">
            <div className="focus-timer-ring" style={{ background: 'conic-gradient(#dfbd78 ' + (isBreak ? (1 - remainingSeconds / BREAK_SECONDS) * 100 : progress) + '%, #30413c 0)' }}>
              <div className="focus-timer-inner">
                <span>{isBreak ? 'استراحة' : 'الوقت المتبقي'}</span>
                <strong>{timerLabel}</strong>
                <small>{active?.paused ? 'متوقف' : active ? 'قيد التشغيل' : 'جاهز للبدء'}</small>
              </div>
            </div>
          </div>

          {active ? (
            <div className="focus-action-row">
              <button type="button" className="focus-primary-action" onClick={togglePause}>
                {active.paused ? 'استئناف' : 'إيقاف مؤقت'}
              </button>
              {isBreak ? (
                <button type="button" className="focus-secondary-action" onClick={cancelTimer}>إنهاء الاستراحة</button>
              ) : (
                <button type="button" className="focus-secondary-action" onClick={finishEarly}>إنهاء وتسجيل الوقت</button>
              )}
              {!isBreak && <button type="button" className="focus-text-action" onClick={cancelTimer}>إلغاء دون تسجيل</button>}
            </div>
          ) : (
            <button type="button" className="focus-primary-action focus-start-action" onClick={startFocus}>
              <span aria-hidden="true">▶</span> ابدأ جلسة التركيز
            </button>
          )}
          <p className="focus-local-note" role="status">
            {cloudStatus === 'synced'
              ? '✓ سجل التركيز مرتبط بحسابك ويُزامن بين أجهزتك.'
              : cloudStatus === 'loading'
                ? 'جارٍ ربط سجل التركيز بحسابك…'
                : cloudStatus === 'offline'
                  ? 'لا يوجد اتصال سحابي حالياً؛ سيبقى السجل محفوظاً على هذا الجهاز ويُزامن عند عودة الاتصال.'
                  : 'تعذّرت مزامنة سجل التركيز. بقيت بياناتك المحلية محفوظة.'}
          </p>
          {storageWarning && <p className="focus-storage-warning" role="status">{storageWarning}</p>}
        </section>

        <aside className="focus-stats-column">
          <section className="content-card focus-goal-card">
            <div className="focus-small-heading"><div><span className="section-kicker">DAILY TARGET</span><h3>هدفك اليومي</h3></div><span>◷</span></div>
            <div className="focus-goal-value"><strong>{formatDuration(todaySeconds)}</strong><small>من {data.dailyGoalMinutes} دقيقة</small></div>
            <div className="focus-goal-track"><i style={{ width: Math.min(100, todaySeconds / (data.dailyGoalMinutes * 60) * 100) + '%' }} /></div>
            <div className="focus-goal-options" aria-label="تغيير الهدف اليومي">
              {GOAL_OPTIONS.map(goal => <button key={goal} type="button" className={data.dailyGoalMinutes === goal ? 'selected' : ''} onClick={() => changeGoal(goal)}>{goal / 60} س</button>)}
            </div>
          </section>

          <section className="content-card focus-stats-card">
            <div className="focus-small-heading"><div><span className="section-kicker">YOUR PROGRESS</span><h3>ملخص وقتك</h3></div><span>↗</span></div>
            <div className="focus-stat-row"><span>اليوم</span><strong>{formatDuration(todaySeconds)}</strong></div>
            <div className="focus-stat-row"><span>هذا الأسبوع</span><strong>{formatDuration(weekSeconds)}</strong></div>
            <div className="focus-stat-row"><span>جلسات اليوم</span><strong>{todaySessions.length}</strong></div>
            <div className="focus-stat-row"><span>جلسات الأسبوع</span><strong>{weekSessions.length}</strong></div>
          </section>
        </aside>
      </div>

      <section className="content-card focus-history-card">
        <div className="focus-small-heading">
          <div><span className="section-kicker">RECENT SESSIONS</span><h3>آخر جلساتك</h3></div>
          <span className="focus-history-count">{data.sessions.length} جلسة محفوظة</span>
        </div>
        {latestSessions.length ? (
          <div className="focus-session-history">
            {latestSessions.map(session => (
              <article className="focus-history-item" key={session.id}>
                <span className="focus-history-icon">✓</span>
                <div><strong>{session.subject}</strong><small>{new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(session.completedAt))}</small></div>
                <b>{formatDuration(session.seconds)}</b>
              </article>
            ))}
          </div>
        ) : (
          <div className="focus-history-empty"><span>◌</span><b>لم تبدأ جلسة بعد</b><small>ستظهر جلساتك هنا تلقائيًا بعد إكمالها أو تسجيل وقتها.</small></div>
        )}
      </section>
    </section>
  );
}
