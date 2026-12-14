import './dashboard-overview.css';

type Destination = 'timetable' | 'grades' | 'library' | 'teachers' | 'btec';

type Props = {
  activeDays: number;
  subjectNames: string[];
  gradeCount: number;
  onNavigate: (destination: Destination) => void;
  onOpenLibrarySubject: (subject: string) => void;
};

const categories: {
  id: string;
  title: string;
  description: string;
  art: string;
  symbol: string;
  action: string;
  subject?: string;
  destination?: Destination;
}[] = [
  { id: 'library', title: 'المكتبة المدرسية', description: 'اكتشف الكتب والمصادر التعليمية', art: 'library', symbol: '▤', action: 'تصفح المكتبة', destination: 'library' },
  { id: 'history', title: 'التاريخ الأردني', description: 'رحلة في تاريخ وطننا العريق', art: 'history', symbol: '⌘', action: 'ابدأ التعلّم', subject: 'تاريخ الأردن' },
  { id: 'islamic', title: 'التربية الإسلامية', description: 'قيم وإيمان ومعرفة لحياة أفضل', art: 'islamic', symbol: '☾', action: 'ابدأ التعلّم', subject: 'التربية الإسلامية' },
  { id: 'arabic', title: 'اللغة العربية', description: 'لغة الهوية والبيان والإبداع', art: 'arabic', symbol: 'ع', action: 'ابدأ التعلّم', subject: 'اللغة العربية' },
  { id: 'english', title: 'اللغة الإنجليزية', description: 'طوّر مهاراتك اللغوية خطوة بخطوة', art: 'english', symbol: 'A', action: 'ابدأ التعلّم', subject: 'اللغة الإنجليزية' },
  { id: 'business', title: 'مسار الأعمال', description: 'استكشف وحدات BTEC ومهامك', art: 'business', symbol: '↗', action: 'اكتشف المسار', destination: 'btec' },
];

export default function DashboardOverview({ activeDays, subjectNames, gradeCount, onNavigate, onOpenLibrarySubject }: Props) {
  return (
    <div className="clean-dashboard">
      <section className="dashboard-shortcuts" aria-labelledby="dashboard-shortcuts-title">
        <div className="dashboard-section-heading">
          <div><span>مساحات التعلّم</span><h2 id="dashboard-shortcuts-title">اكتشف أقسامك التعليمية</h2></div>
          <p>اختر المادة التي تريد البدء بها.</p>
        </div>
        <div className="dashboard-shortcut-grid">
          {categories.map(item => (
            <button
              type="button"
              className={`dashboard-shortcut dashboard-shortcut--${item.art}`}
              key={item.id}
              onClick={() => item.subject ? onOpenLibrarySubject(item.subject) : onNavigate(item.destination || 'library')}
              aria-label={item.title}
            >
              <span className="dashboard-card-topline">
                <span className="dashboard-shortcut-icon" aria-hidden="true">{item.symbol}</span>
                <span className="dashboard-card-spark" aria-hidden="true">✦</span>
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

      <section className="dashboard-metrics" aria-label="ملخص دراستك">
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon" aria-hidden="true">♜</span>
          <div><strong>{activeDays}</strong><span>أيام دراسية</span></div>
          <small>في جدولك الأسبوعي</small>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon" aria-hidden="true">▤</span>
          <div><strong>{subjectNames.length}</strong><span>مواد دراسية</span></div>
          <small>مواد ظاهرة في جدولك</small>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon" aria-hidden="true">★</span>
          <div><strong>{gradeCount}</strong><span>تقييمات مسجلة</span></div>
          <small>في سجل علاماتك</small>
        </article>
      </section>
    </div>
  );
}
