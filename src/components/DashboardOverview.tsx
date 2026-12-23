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
  tone: string;
  symbol: string;
  action: string;
  subject?: string;
  destination?: Destination;
}[] = [
  { id: 'arabic', title: 'اللغة العربية', description: 'الكتب والدروس والموارد اللغوية', tone: 'rose', symbol: 'ع', action: 'فتح المادة', subject: 'اللغة العربية' },
  { id: 'islamic', title: 'التربية الإسلامية', description: 'المحتوى والمواد الدراسية', tone: 'aqua', symbol: 'إس', action: 'فتح المادة', subject: 'التربية الإسلامية' },
  { id: 'history', title: 'تاريخ الأردن', description: 'المراجع والموضوعات التاريخية', tone: 'blue', symbol: 'ت', action: 'فتح المادة', subject: 'تاريخ الأردن' },
  { id: 'english', title: 'اللغة الإنجليزية', description: 'كتب الطالب والأنشطة التعليمية', tone: 'lavender', symbol: 'EN', action: 'فتح المادة', subject: 'اللغة الإنجليزية' },
  { id: 'business', title: 'مسار الأعمال', description: 'وحدات BTEC والمهام التقييمية', tone: 'rose-soft', symbol: 'B', action: 'استكشاف المسار', destination: 'btec' },
  { id: 'library', title: 'المكتبة المدرسية', description: 'كل كتبك وملفات PDF في مكان واحد', tone: 'aqua-soft', symbol: 'PDF', action: 'استعراض المكتبة', destination: 'library' },
];

export default function DashboardOverview({ activeDays, subjectNames, gradeCount, onNavigate, onOpenLibrarySubject }: Props) {
  const metrics = [
    { label: 'أيام دراسية', value: activeDays, detail: 'ضمن جدولك الأسبوعي', icon: 'أ' },
    { label: 'مواد دراسية', value: subjectNames.length, detail: 'مواد موجودة في جدولك', icon: 'م' },
    { label: 'تقييمات مسجلة', value: gradeCount, detail: 'في سجل علاماتك', icon: '✓' },
  ];

  return (
    <div className="clean-dashboard">
      <section className="dashboard-metrics" aria-label="ملخص دراستك">
        {metrics.map((metric, index) => (
          <article className={'dashboard-metric dashboard-metric--' + (index + 1)} key={metric.label}>
            <span className="dashboard-metric-icon" aria-hidden="true">{metric.icon}</span>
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
              className={'dashboard-shortcut dashboard-shortcut--' + item.tone}
              key={item.id}
              onClick={() => item.subject ? onOpenLibrarySubject(item.subject) : onNavigate(item.destination || 'library')}
              aria-label={item.title}
            >
              <span className="dashboard-card-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="dashboard-shortcut-icon" aria-hidden="true">{item.symbol}</span>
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
