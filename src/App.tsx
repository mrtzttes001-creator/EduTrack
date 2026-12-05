}

export default function App({ user }: { user: User }) {
  const [page, setPage] = useState<Page>('dashboard');
  const [grades, setGrades] = useState<Grade[]>([]);
  const [taskState, setTaskState] = useState<Record<number, string>>({});
  const [cloudReady, setCloudReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState('جارٍ تحميل بياناتك…');
  const initializedRef = useRef(false);
  const gradesRef = useRef<Grade[]>([]);
  const taskStateRef = useRef<Record<number, string>>({});
  const [mobileMenu, setMobileMenu] = useState(false);
  const [form, setForm] = useState({ subject: '', title: '', date: '', mark: '', total: '100', note: '', type: 'واجب' });
  const [notice, setNotice] = useState('');
  const average = useMemo(() => grades.length ? Math.round(grades.reduce((sum, g) => sum + (g.mark / g.total) * 100, 0) / grades.length) : null, [grades]);