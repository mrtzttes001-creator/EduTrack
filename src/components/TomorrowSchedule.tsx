import { useEffect, useMemo, useState } from 'react';
import './tomorrow-schedule.css';

type DaySchedule = { day: string; lessons: string[] };

const arabicWeekdays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function getTomorrowDate(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const nextDay = new Date(Date.UTC(value('year'), value('month') - 1, value('day') + 1, 12));
  return {
    weekday: arabicWeekdays[nextDay.getUTCDay()],
    date: new Intl.DateTimeFormat('ar-JO', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Amman',
    }).format(nextDay),
  };
}

export default function TomorrowSchedule({ timetable, userId }: { timetable: DaySchedule[]; userId: string }) {
  const [now, setNow] = useState(() => new Date());
  const storageKey = `edutrack:tomorrow-preview:${userId}`;
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(storageKey) !== 'off'; } catch { return true; }
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(storageKey, enabled ? 'on' : 'off'); } catch {
      // The switch remains usable for the current session when storage is unavailable.
    }
  }, [enabled, storageKey]);

  const tomorrow = useMemo(() => getTomorrowDate(now), [now]);
  const lessons = useMemo(
    () => timetable.find(item => item.day === tomorrow.weekday)?.lessons ?? [],
    [timetable, tomorrow.weekday],
  );

  return (
    <section className={`tomorrow-card ${enabled ? 'is-expanded' : 'is-collapsed'}`} aria-label="جدول الغد">
      <div className="tomorrow-card-head">
        <div className="tomorrow-heading">
          <span className="tomorrow-kicker">استعد ليومك القادم</span>
          <h2>ماذا لدينا غداً؟</h2>
          <p>{tomorrow.date}</p>
        </div>
        <button
          type="button"
          className={`tomorrow-toggle ${enabled ? 'is-on' : 'is-off'}`}
          aria-pressed={enabled}
          aria-expanded={enabled}
          onClick={() => setEnabled(value => !value)}
        >
          <span className="tomorrow-toggle-track" aria-hidden="true"><i /></span>
          <span>{enabled ? 'التفاصيل ظاهرة' : 'التفاصيل مخفية'}</span>
          <b>{enabled ? 'إيقاف' : 'تشغيل'}</b>
        </button>
      </div>

      {enabled && (
        <div className="tomorrow-card-body">
          {lessons.length > 0 ? (
            <>
              <div className="tomorrow-summary">
                <span className="tomorrow-summary-icon" aria-hidden="true">▦</span>
                <div><strong>{lessons.length} حصص مدرجة</strong><small>نظرة سريعة على جدول الغد</small></div>
              </div>
              <div className="tomorrow-lessons">
                {lessons.map((lesson, index) => (
                  <div className="tomorrow-lesson" key={`${tomorrow.weekday}-${index}-${lesson}`}>
                    <span className="tomorrow-period">{String(index + 1).padStart(2, '0')}</span>
                    <span className="tomorrow-lesson-name">{lesson}</span>
                    <span className="tomorrow-lesson-state">الحصة {index + 1}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="tomorrow-no-lessons">
              <span aria-hidden="true">✦</span>
              <div><strong>لا توجد حصص مدرجة غداً</strong><small>يمكنك استغلال اليوم في الراحة أو المراجعة.</small></div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
