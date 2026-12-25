import './dashboard-overview.css';

type Destination = 'timetable' | 'grades' | 'library' | 'teachers' | 'btec';
type Props = {
  activeDays: number;
  subjectNames: string[];
  gradeCount: number;
  onNavigate: (destination: Destination) => void;
  onOpenLibrarySubject: (subject: string) => void;
};

const iconPaths: Record<string, string> = {
  calendar: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z M8 12h2m4 0h2M8 16h2m4 0h2',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5ZM4 7h14M12 3v17',
  check: 'M5 12.5 9.2 17 19 7',
  arabic: 'M4 6h16M12 6v13M7 19h10M7 10h10',
  islamic: 'M12 3.5 14.2 8l4.8.7-3.5 3.4.8 4.8-4.3-2.3-4.3 2.3.8-4.8L5 8.7 9.8 8 12 3.5Z',
  history: 'M4 19h16M6 19V9l6-4 6 4v10M9 19v-5h6v5M4 9l8-5 8 5',
  english: 'M5 4h14M12 4v16M7 20h10M8 9h8',
  business: 'M4 20V9l8-5 8 5v11M8 20v-6h8v6M3 20h18',
  library: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
};

const categories: {
  id: string;
  title: string;
  description: string;
  tone: 'clay' | 'sage' | 'slate' | 'sand' | 'olive' | 'library';
  symbol: string;
  action: string;
  subject?: string;
  destination?: Destination;
}[] = [
  { id: 'arabic', title: 'اللغة العربية', description: 'الكتب والدروس والموارد اللغوية', tone: 'clay', symbol: 'arabic', action: 'فتح المادة', subject: 'اللغة العربية' },
  { id: 'islamic', title: 'التربية الإسلامية', description: 'المحتوى والمواد الدراسية', tone: 'sage', symbol: 'islamic', action: 'فتح المادة', subject: 'التربية الإسلامية' },
  { id: 'history', title: 'تاريخ الأردن', description: 'المراجع والموضوعات التاريخية', tone: 'slate', symbol: 'history', action: 'فتح المادة', subject: 'تاريخ الأردن' },
  { id: 'english', title: 'اللغة الإنجليزية', description: 'كتب الطالب والأنشطة التعليمية', tone: 'sand', symbol: 'english', action: 'فتح المادة', subject: 'اللغة الإنجليزية' },
  { id: 'business', title: 'مسار الأعمال', description: 'وحدات BTEC والمهام التقييمية', tone: 'olive', symbol: 'business', action: 'استكشاف المسار', destination: 'btec' },
  { id: 'library', title: 'المكتبة المدرسية', description: 'كل كتبك وملفات PDF في مكان واحد', tone: 'library', symbol: 'library', action: 'استعراض المكتبة', destination: 'library' },
];

export default function DashboardOverview({ activeDays, subjectNames, gradeCount, onNavigate, onOpenLibrarySubject }: Props) {
  const metrics = [
    { label: 'أيام دراسية', value: activeDays, detail: 'ضمن جدولك الأسبوعي', icon: 'calendar' },
    { label: 'مواد دراسية', value: subjectNames.length, detail: 'مواد موجودة في جدولك', icon: 'book' },
    { label: 'تقييمات مسجلة', value: gradeCount, detail: 'في سجل علاماتك', icon: 'check' },
  ];

  return (
    <div className="clean-dashboard">
      <section className="dashboard-metrics" aria-label="ملخص دراستك">
        {metrics.map((metric, index) => (
          <article className="dashboard-metric" key={metric.label} data-metric={index + 1}>
            <span className="dashboard-metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d={iconPaths[metric.icon]} /></svg>
            </span>
            <div className="dashboard-metric-value">
              <strong>{metric.value}</strong>
              <span>{metric.label}</span>
            </div>
            <small>{metric.detail}</small>
          </article>
        ))}
      </section>

      <section className="dashboard-shortcuts" aria-labelledby="dashboard-shortcuts-title">
        <div className="dashboard-section-heading">
          <div>
            <span>مساحات التعلّم</span>
            <h2 id="dashboard-shortcuts-title">أقسامك التعليمية</h2>
          </div>
          <p>انتقل مباشرة إلى المادة أو الخدمة التي تحتاجها.</p>
        </div>
        <div className="dashboard-shortcut-grid">
          {categories.map((item, index) => (
            <button
              type="button"
              className="dashboard-shortcut"
              data-tone={item.tone}
              key={item.id}
              onClick={() => item.subject ? onOpenLibrarySubject(item.subject) : onNavigate(item.destination || 'library')}
              aria-label={item.title}
            >
              <span className="dashboard-card-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="dashboard-shortcut-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d={iconPaths[item.symbol]} /></svg>
              </span>
              <span className="dashboard-shortcut-copy">
                <strong>{item.title}</strong>
                <small>{item.description}</small>
              </span>
              <span className="dashboard-shortcut-cta">{item.action}<b aria-hidden="true">←</b></span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
