import './dashboard-overview.css';

type Destination = 'timetable' | 'grades' | 'library' | 'teachers';

type Props = {
  activeDays: number;
  subjectNames: string[];
  gradeCount: number;
  onNavigate: (destination: Destination) => void;
};

const shortcuts: { id: Destination; title: string; description: string; icon: string }[] = [
  { id: 'timetable', title: 'الجدول المدرسي', description: 'اعرض حصصك وأيامك الدراسية.', icon: 'calendar' },
  { id: 'grades', title: 'سجل العلامات', description: 'راجع نتائج التقييمات المسجلة.', icon: 'chart' },
  { id: 'library', title: 'المكتبة المدرسية', description: 'افتح كتبك ومواردك الدراسية.', icon: 'book' },
  { id: 'teachers', title: 'دليل المعلمين', description: 'اعثر على المواد والمعلمين.', icon: 'users' },
];

function ShortcutIcon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    calendar: 'M5 4.5h14A1.5 1.5 0 0 1 20.5 6v13A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5ZM8 2.8v3.4M16 2.8v3.4M3.5 9h17M7 12.5h3M7 16h3M14 12.5h3',
    chart: 'M4 19.5V4.5M4 19.5h16M7.5 15l3.2-3.5 2.5 1.9 4.8-6',
    book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22zM20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5A2.5 2.5 0 0 1 20 22z',
    users: 'M16 20.5v-1.8a3.7 3.7 0 0 0-3.7-3.7H7.7A3.7 3.7 0 0 0 4 18.7v1.8M10 11.5a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6ZM16.2 4.4a3.7 3.7 0 0 1 0 7.2M18 15.2a3.6 3.6 0 0 1 2.5 3.5v1.8',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] || paths.book} /></svg>;
}

export default function DashboardOverview({ activeDays, subjectNames, gradeCount, onNavigate }: Props) {
  return (
    <div className="clean-dashboard">
      <section className="dashboard-metrics" aria-label="ملخص دراستك">
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon">▦</span>
          <div><strong>{activeDays}</strong><span>أيام دراسية</span></div>
          <small>في جدولك الأسبوعي</small>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon">◈</span>
          <div><strong>{subjectNames.length}</strong><span>مواد دراسية</span></div>
          <small>مواد ظاهرة في الجدول</small>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon">▤</span>
          <div><strong>{gradeCount}</strong><span>تقييمات مسجلة</span></div>
          <small>في سجل علاماتك</small>
        </article>
      </section>

      <section className="dashboard-shortcuts" aria-labelledby="dashboard-shortcuts-title">
        <div className="dashboard-section-heading">
          <div><span>مساحاتك الأساسية</span><h2 id="dashboard-shortcuts-title">إلى أين تريد الذهاب؟</h2></div>
          <p>اختر القسم الذي تحتاجه مباشرة.</p>
        </div>
        <div className="dashboard-shortcut-grid">
          {shortcuts.map(item => (
            <button type="button" className="dashboard-shortcut" key={item.id} onClick={() => onNavigate(item.id)}>
              <span className="dashboard-shortcut-icon"><ShortcutIcon name={item.icon} /></span>
              <span className="dashboard-shortcut-copy"><strong>{item.title}</strong><small>{item.description}</small></span>
              <span className="dashboard-shortcut-arrow" aria-hidden="true">←</span>
            </button>
          ))}
        </div>
      </section>

      <section className="dashboard-subject-panel" aria-labelledby="dashboard-subjects-title">
        <div className="dashboard-section-heading">
          <div><span>من جدولك الدراسي</span><h2 id="dashboard-subjects-title">المواد التي تدرسها</h2></div>
          <button type="button" className="dashboard-text-link" onClick={() => onNavigate('timetable')}>عرض الجدول <span aria-hidden="true">←</span></button>
        </div>
        {subjectNames.length ? (
          <div className="dashboard-subject-list">
            {subjectNames.map(subject => (
              <button type="button" key={subject} onClick={() => onNavigate('timetable')} className="dashboard-subject-chip">{subject}</button>
            ))}
          </div>
        ) : (
          <p className="dashboard-subject-empty">لا توجد مواد ظاهرة في الجدول حالياً.</p>
        )}
      </section>
    </div>
  );
}
