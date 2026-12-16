import { useEffect, useMemo, useState } from 'react';
import './progress-report.css';

type Grade = {
  id: string;
  subject: string;
  title: string;
  date: string;
  mark: number;
  total: number;
  note: string;
  type: string;
};

type FocusSession = {
  id: string;
  subject: string;
  seconds: number;
  completedAt: number;
};

type Period = '30' | '90' | 'all';

type MonthlyResult = {
  key: string;
  label: string;
  mark: number;
  total: number;
  count: number;
  average: number;
};

const PERIOD_OPTIONS: { id: Period; label: string }[] = [
  { id: '30', label: 'آخر 30 يومًا' },
  { id: '90', label: 'آخر 90 يومًا' },
  { id: 'all', label: 'كل السجل' },
];

function parseGradeDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1])
    || date.getMonth() !== Number(match[2]) - 1
    || date.getDate() !== Number(match[3])) return null;
  return date;
}

function readFocusSessions(userId: string): FocusSession[] {
  try {
    const raw = localStorage.getItem('edutrack:focus:' + userId);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const sessions = (parsed as { sessions?: unknown }).sessions;
    if (!Array.isArray(sessions)) return [];
    return sessions.filter((item): item is FocusSession => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      const row = item as Record<string, unknown>;
      return typeof row.id === 'string'
        && typeof row.subject === 'string'
        && Number.isFinite(Number(row.seconds))
        && Number(row.seconds) > 0
        && Number.isFinite(Number(row.completedAt));
    }).map(item => ({
      id: item.id,
      subject: item.subject.slice(0, 80),
      seconds: Math.min(14400, Number(item.seconds)),
      completedAt: Number(item.completedAt),
    }));
  } catch (error) {
    console.warn('[EduTrack] Could not read focus history for the progress report:', error);
    return [];
  }
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours > 0) return hours + ' س ' + remainder + ' د';
  return minutes + ' د';
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return (Math.round(value * 10) / 10).toLocaleString('ar-JO') + '٪';
}

function formatScore(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return String(rounded);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getMonthKey(date: Date): string {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
}

function getMonthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-JO', { month: 'short' }).format(new Date(year, month - 1, 1));
}

export default function StudentProgressReport({
  userId,
  grades,
}: {
  userId: string;
  grades: Grade[];
}) {
  const [period, setPeriod] = useState<Period>('all');
  const [focusSessions, setFocusSessions] = useState<FocusSession[]>(() => readFocusSessions(userId));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setFocusSessions(readFocusSessions(userId));
    setNow(Date.now());
  }, [userId]);

  const todayStart = useMemo(() => startOfDay(new Date(now)).getTime(), [now]);
  const rangeStart = useMemo(() => {
    if (period === 'all') return null;
    const date = new Date(todayStart);
    date.setDate(date.getDate() - (Number(period) - 1));
    return date.getTime();
  }, [period, todayStart]);

  const validGrades = useMemo(() => grades.filter(grade => {
    const mark = Number(grade.mark);
    const total = Number(grade.total);
    return grade.subject.trim().length > 0
      && Number.isFinite(mark)
      && Number.isFinite(total)
      && mark >= 0
      && total > 0
      && mark <= total;
  }), [grades]);

  // Keep assessment records separate from score-valid records. Older/imported
  // records may have incomplete score fields, but they must remain visible in
  // the student's assessment history instead of silently disappearing.
  const filteredAssessments = useMemo(() => grades.filter(grade => {
    if (period === 'all') return true;
    const date = parseGradeDate(grade.date);
    return !!date && date.getTime() >= (rangeStart || 0) && date.getTime() < todayStart + 86400000;
  }), [grades, period, rangeStart, todayStart]);

  const filteredGrades = useMemo(() => validGrades.filter(grade => {
    if (period === 'all') return true;
    const date = parseGradeDate(grade.date);
    return !!date && date.getTime() >= (rangeStart || 0) && date.getTime() < todayStart + 86400000;
  }), [validGrades, period, rangeStart, todayStart]);

  const filteredFocus = useMemo(() => focusSessions.filter(session => (
    period === 'all'
      ? true
      : session.completedAt >= (rangeStart || 0) && session.completedAt < todayStart + 86400000
  )), [focusSessions, period, rangeStart, todayStart]);

  const totalMarks = filteredGrades.reduce((sum, grade) => ({
    mark: sum.mark + Number(grade.mark),
    total: sum.total + Number(grade.total),
  }), { mark: 0, total: 0 });
  const average = totalMarks.total > 0 ? totalMarks.mark / totalMarks.total * 100 : null;
  const focusSeconds = filteredFocus.reduce((sum, session) => sum + session.seconds, 0);
  const todayFocusSeconds = focusSessions
    .filter(session => session.completedAt >= todayStart && session.completedAt < todayStart + 86400000)
    .reduce((sum, session) => sum + session.seconds, 0);

  const subjectResults = useMemo(() => {
    const groups = new Map<string, { mark: number; total: number; count: number }>();
    filteredGrades.forEach(grade => {
      const current = groups.get(grade.subject) || { mark: 0, total: 0, count: 0 };
      current.mark += Number(grade.mark);
      current.total += Number(grade.total);
      current.count += 1;
      groups.set(grade.subject, current);
    });
    return [...groups.entries()].map(([subject, values]) => ({
      subject,
      ...values,
      average: values.total > 0 ? values.mark / values.total * 100 : 0,
    })).sort((a, b) => b.average - a.average || a.subject.localeCompare(b.subject, 'ar'));
  }, [filteredGrades]);

  const monthlyResults = useMemo(() => {
    const groups = new Map<string, { mark: number; total: number; count: number }>();
    filteredGrades.forEach(grade => {
      const date = parseGradeDate(grade.date);
      if (!date) return;
      const key = getMonthKey(date);
      const current = groups.get(key) || { mark: 0, total: 0, count: 0 };
      current.mark += Number(grade.mark);
      current.total += Number(grade.total);
      current.count += 1;
      groups.set(key, current);
    });
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, values]) => ({
      key,
      label: getMonthLabel(key),
      ...values,
      average: values.total > 0 ? values.mark / values.total * 100 : 0,
    } satisfies MonthlyResult)).slice(period === 'all' ? -12 : -6);
  }, [filteredGrades, period]);

  const bestSubject = subjectResults[0] || null;
  const lowestSubject = subjectResults.length > 1 ? subjectResults[subjectResults.length - 1] : null;
  const datedResults = filteredGrades
    .map(grade => ({ grade, date: parseGradeDate(grade.date) }))
    .filter((item): item is { grade: Grade; date: Date } => !!item.date)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const trendDifference = monthlyResults.length >= 2
    ? monthlyResults[monthlyResults.length - 1].average - monthlyResults[monthlyResults.length - 2].average
    : null;
  const maxMonthAverage = Math.max(100, ...monthlyResults.map(item => item.average));
  const latestGrades = [...filteredAssessments]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 12);
  const displayedAssessmentCount = filteredAssessments.length;
  const focusGoalMinutes = (() => {
    try {
      const raw = localStorage.getItem('edutrack:focus:' + userId);
      if (!raw) return 120;
      const parsed = JSON.parse(raw) as { dailyGoalMinutes?: unknown };
      const goal = Number(parsed.dailyGoalMinutes);
      return Number.isFinite(goal) && goal >= 30 && goal <= 360 ? goal : 120;
    } catch {
      return 120;
    }
  })();
  const todayGoalProgress = Math.min(100, todayFocusSeconds / (focusGoalMinutes * 60) * 100);

  return (
    <section className="page-content progress-report-page">
      <div className="page-intro progress-report-intro">
        <span className="section-kicker">YOUR ACADEMIC JOURNEY</span>
        <h1>تقرير تقدّمك الدراسي</h1>
        <p>قراءة واضحة لعلاماتك وتطوّر مستواك ووقت تركيزك، اعتمادًا على السجلات المحفوظة في EduTrack.</p>
      </div>

      <div className="progress-report-toolbar">
        <div className="progress-report-period" aria-label="الفترة الزمنية للتقرير">
          {PERIOD_OPTIONS.map(option => (
            <button
              key={option.id}
              type="button"
              className={period === option.id ? 'selected' : ''}
              aria-pressed={period === option.id}
              onClick={() => setPeriod(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <span className="progress-report-generated">محدّث من سجلات حسابك</span>
      </div>

      <div className="progress-report-metrics">
        <article className="content-card progress-report-metric progress-report-metric--grade">
          <span className="progress-report-metric-icon">٪</span>
          <small>المعدّل الموزون</small>
          <strong>{average === null ? '—' : formatPercent(average)}</strong>
          <span>{displayedAssessmentCount} تقييم {period === 'all' ? 'في السجل' : 'خلال الفترة'}</span>
        </article>
        <article className="content-card progress-report-metric">
          <span className="progress-report-metric-icon">▤</span>
          <small>المواد المسجّلة</small>
          <strong>{subjectResults.length.toLocaleString('ar-JO')}</strong>
          <span>مواد لها علامات مسجلة</span>
        </article>
        <article className="content-card progress-report-metric">
          <span className="progress-report-metric-icon">◷</span>
          <small>وقت التركيز</small>
          <strong>{formatDuration(focusSeconds)}</strong>
          <span>{filteredFocus.length} جلسة مكتملة</span>
        </article>
      </div>

      <div className="progress-report-main-grid">
        <section className="content-card progress-report-chart-card">
          <div className="progress-report-section-heading">
            <div><span className="section-kicker">GRADE TREND</span><h2>تطوّر معدّلك الشهري</h2></div>
            <span className="progress-report-chart-caption">من 100</span>
          </div>
          {monthlyResults.length ? (
            <div className="progress-report-chart" role="img" aria-label="مخطط متوسط العلامات الشهري">
              {monthlyResults.map(item => (
                <div className="progress-report-chart-column" key={item.key}>
                  <strong>{formatPercent(item.average)}</strong>
                  <div className="progress-report-chart-track">
                    <i style={{ height: Math.max(5, item.average / maxMonthAverage * 100) + '%' }} />
                  </div>
                  <small>{item.label}</small>
                  <span>{item.count} تقييم</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="progress-report-empty-chart">
              <span>◌</span>
              <b>لا توجد بيانات زمنية كافية</b>
              <small>يظهر المخطط بعد تسجيل تقييمات مؤرخة.</small>
            </div>
          )}
          {trendDifference !== null && (
            <div className={'progress-report-trend-note ' + (trendDifference >= 0 ? 'is-positive' : 'is-negative')}>
              <b>{trendDifference >= 0 ? '↑' : '↓'} {Math.abs(trendDifference).toFixed(1)}%</b>
              <span>التغيّر عن الشهر السابق في السجل المعروض</span>
            </div>
          )}
          {datedResults.length === 1 && <p className="progress-report-footnote">يتوفر تقييم واحد مؤرّخ؛ ستصبح مقارنة الاتجاه أوضح مع إضافة تقييمات جديدة.</p>}
        </section>

        <section className="content-card progress-report-focus-card">
          <div className="progress-report-section-heading">
            <div><span className="section-kicker">FOCUS ROUTINE</span><h2>التزامك بالتركيز</h2></div>
            <span className="progress-report-focus-symbol">◎</span>
          </div>
          <div className="progress-report-focus-value"><strong>{formatDuration(todayFocusSeconds)}</strong><small>من هدفك اليومي البالغ {focusGoalMinutes} دقيقة</small></div>
          <div className="progress-report-focus-track"><i style={{ width: todayGoalProgress + '%' }} /></div>
          <div className="progress-report-focus-details">
            <div><span>خلال الفترة</span><b>{formatDuration(focusSeconds)}</b></div>
            <div><span>جلسات مكتملة</span><b>{filteredFocus.length.toLocaleString('ar-JO')}</b></div>
          </div>
          <p className="progress-report-footnote">سجل جلسات التركيز محفوظ على هذا الجهاز، لذلك لا يظهر هنا سجل الأجهزة الأخرى.</p>
        </section>
      </div>

      <section className="content-card progress-report-subject-card">
        <div className="progress-report-section-heading">
          <div><span className="section-kicker">SUBJECT COMPARISON</span><h2>مقارنة أدائك حسب المادة</h2></div>
          {bestSubject && <span className="progress-report-best-tag">الأعلى: {bestSubject.subject}</span>}
        </div>
        {subjectResults.length ? (
          <div className="progress-report-subject-list">
            {subjectResults.map((item, index) => (
              <article className="progress-report-subject-row" key={item.subject}>
                <div className="progress-report-subject-rank">{String(index + 1).padStart(2, '0')}</div>
                <div className="progress-report-subject-info">
                  <div><strong>{item.subject}</strong><small>{item.count} تقييم · {formatScore(item.mark)} من {formatScore(item.total)}</small></div>
                  <b>{formatPercent(item.average)}</b>
                  <div className="progress-report-subject-track"><i style={{ width: item.average + '%' }} /></div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="progress-report-empty">
            <span>▤</span><b>لا توجد علامات ضمن هذه الفترة</b><small>سجّل التقييمات من حساب الإدارة لتظهر المقارنة هنا.</small>
          </div>
        )}
        {lowestSubject && bestSubject && (
          <div className="progress-report-insight">
            <span>ملاحظة من بياناتك</span>
            <p>أعلى متوسط مسجّل في <b>{bestSubject.subject}</b>، والأقل في <b>{lowestSubject.subject}</b>. هذه مقارنة حسابية للعلامات وليست حكمًا على صعوبة المواد.</p>
          </div>
        )}
      </section>

      <section className="content-card progress-report-recent-card">
        <div className="progress-report-section-heading">
          <div><span className="section-kicker">RECENT ASSESSMENTS</span><h2>أحدث التقييمات</h2></div>
          <span className="progress-report-chart-caption">{filteredAssessments.length} تقييم</span>
        </div>
        {latestGrades.length ? (
          <div className="progress-report-table-wrap">
            <table className="progress-report-table">
              <thead><tr><th>المادة</th><th>التقييم</th><th>التاريخ</th><th>العلامة</th><th>المعدل</th></tr></thead>
              <tbody>
                {latestGrades.map(grade => (
                  <tr key={grade.id}>
                    <td>{grade.subject}</td>
                    <td>{grade.title.trim() || grade.type || 'تقييم'}</td>
                    <td>{parseGradeDate(grade.date) ? new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium' }).format(parseGradeDate(grade.date) as Date) : '—'}</td>
                    <td>{formatScore(grade.mark)} / {formatScore(grade.total)}</td>
                    <td>{formatPercent(Number(grade.mark) / Number(grade.total) * 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="progress-report-empty">
            <span>◌</span><b>لا توجد تقييمات في هذه الفترة</b><small>جرّب عرض كل السجل أو انتظر إضافة تقييمات جديدة.</small>
          </div>
        )}
      </section>

      <p className="progress-report-data-note">هذا التقرير لا يخمّن إنجاز الواجبات أو المهام؛ يعرض فقط العلامات المسجّلة وجلسات التركيز المكتملة والمتاحة على جهازك.</p>
    </section>
  );
}
