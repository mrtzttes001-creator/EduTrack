import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import './student-content.css';

type PublishedUnit = {
  id: string; subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomes?: unknown[]; assessmentCriteria?: unknown[]; sections?: unknown[];
};
type StudentLearningOutcome = { id: string; title: string };
type StudentAssessmentCriterion = { id: string; code: string; description: string; learningOutcomeId: string };

function normalizeStudentOutcomes(value: unknown): StudentLearningOutcome[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    if (typeof item === 'string') return { id: `learning-${index + 1}`, title: item };
    const row = item as { id?: unknown; title?: unknown; text?: unknown };
    return {
      id: typeof row.id === 'string' && row.id ? row.id : `learning-${index + 1}`,
      title: typeof row.title === 'string' ? row.title : typeof row.text === 'string' ? row.text : '',
    };
  }).filter(item => item.title.trim());
}

function normalizeStudentCriteria(value: unknown, defaultOutcomeId = ''): StudentAssessmentCriterion[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const row = (typeof item === 'string' ? { description: item } : item) as {
      id?: unknown; code?: unknown; level?: unknown; number?: unknown;
      customCode?: unknown; description?: unknown; learningOutcomeId?: unknown;
    };
    const rawDescription = typeof row.description === 'string' ? row.description : '';
    const legacy = /^(P|M|D)\s*(\d+)\s*(?:[-–:：.)]\s*)?(.*)$/i.exec(rawDescription.trim());
    const code = typeof row.code === 'string' ? row.code
      : typeof row.customCode === 'string' && row.customCode ? row.customCode
      : legacy ? `${legacy[1].toUpperCase()}${legacy[2]}`
      : (row.level === 'P' || row.level === 'M' || row.level === 'D') && (typeof row.number === 'string' || typeof row.number === 'number')
        ? `${row.level}${row.number}` : '';
    const description = legacy && !(typeof row.code === 'string') ? legacy[3] : rawDescription;
    return {
      id: typeof row.id === 'string' && row.id ? row.id : `criterion-${index + 1}`,
      code, description,
      learningOutcomeId: typeof row.learningOutcomeId === 'string' ? row.learningOutcomeId : defaultOutcomeId,
    };
  }).filter(item => item.code.trim() || item.description.trim());
}
type StudentUnitSection = { id: string; title: string; content: string };

function normalizeStudentSections(value: unknown): StudentUnitSection[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as { title?: unknown; content?: unknown };
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const content = typeof row.content === 'string' ? row.content.trim() : '';
    if (!title && !content) return [];
    const signature = (title + '\n' + content).replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    if (seen.has(signature)) return [];
    seen.add(signature);
    return [{ id: String(index) + '-' + signature, title: title || 'القسم ' + (index + 1), content }];
  });
}

type PublishedExam = {
  id: string; subject: string; title: string; date: string; day?: string; time?: string;
  duration?: string; details?: string;
};
const arabicDays = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function examDay(exam: PublishedExam) {
  if (exam.day) return exam.day;
  const date = new Date((exam.date || '') + 'T12:00:00');
  return Number.isNaN(date.getTime()) ? '—' : arabicDays[date.getDay()];
}
function displayExamDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  return match ? `${Number(match[2])}/${Number(match[3])}` : value || '—';
}

export function StudentBusinessUnits({ userId }: { userId: string }) {
  const [units, setUnits] = useState<PublishedUnit[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, 'studentUnits', userId, 'items'), snapshot => {
      const seen = new Set<string>();
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as PublishedUnit)
        .filter(unit => {
          const signature = [
            unit.subject, unit.unitNumber, unit.title, unit.summary, unit.content,
            JSON.stringify(unit.learningOutcomes || []),
            JSON.stringify(unit.assessmentCriteria || []),
            JSON.stringify(normalizeStudentSections(unit.sections).map(section => [section.title, section.content])),
          ].map(value => String(value || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase()).join('|');
          if (seen.has(signature)) return false;
          seen.add(signature);
          return true;
        });
      rows.sort((a, b) => (a.subject || '').localeCompare(b.subject || '', 'ar')
        || (a.unitNumber || '').localeCompare(b.unitNumber || '', 'ar'));
      setUnits(rows); setLoading(false); setError('');
    }, reason => {
      console.error('EduTrack published units listener failed:', reason);
      setError('تعذّر تحميل الوحدات المنشورة. تحقق من قواعد Firestore.');
      setLoading(false);
    });
    return () => unsubscribe();
  }, [userId]);

  return (
    <div className="content-card student-published-content">
      <div className="card-heading"><div><span className="section-kicker">PUBLISHED BY MANAGEMENT</span><h3>الوحدات المنشورة لك</h3></div><span className="record-count">{units.length} وحدة</span></div>
      {loading ? <p className="sc-muted">جارٍ تحميل المحتوى الدراسي...</p>
        : error ? <p className="sc-error">{error}</p>
        : !units.length ? <p className="sc-muted">لا توجد وحدات جديدة منشورة لحسابك حالياً.</p>
        : <div className="sc-unit-list">{units.map(unit => {
          const outcomes = normalizeStudentOutcomes(unit.learningOutcomes);
          const criteria = normalizeStudentCriteria(unit.assessmentCriteria, outcomes[0]?.id || '');
          const linkedIds = new Set(outcomes.map(outcome => outcome.id));
          const unassigned = criteria.filter(item => !linkedIds.has(item.learningOutcomeId));
          const sections = normalizeStudentSections(unit.sections);
          return <details className="sc-unit" key={unit.id}>
            <summary><span><small>{unit.subject} {unit.unitNumber ? '· ' + unit.unitNumber : ''}</small><b>{unit.title}</b>
              {unit.summary && <em>{unit.summary}</em>}</span><strong>عرض المحتوى</strong></summary>
            <div className="sc-unit-content">
              {unit.content && <p className="sc-unit-intro">{unit.content}</p>}
              {(outcomes.length > 0 || criteria.length > 0) && <section className="sc-unit-block sc-outcomes-block">
                <h4>نتائج التعلّم ومعايير التقييم</h4>
                {outcomes.length > 0 && <div className="sc-outcome-list">{outcomes.map((outcome, index) => {
                  const related = criteria.filter(item => item.learningOutcomeId === outcome.id);
                  return <article className="sc-outcome-item" key={outcome.id}>
                    <div className="sc-outcome-title"><span>نتيجة التعلّم {index + 1}</span><b>{outcome.title}</b></div>
                    {related.length > 0 && <div className="sc-criteria-list">
                      {related.map(criterion => <div className="sc-criterion-row" key={criterion.id}>
                        {criterion.code && <strong>{criterion.code}</strong>}
                        <p>{criterion.description || '—'}</p>
                      </div>)}
                    </div>}
                  </article>;
                })}</div>}
                {unassigned.length > 0 && <div className="sc-unassigned-criteria">
                  <h5>{outcomes.length ? 'معايير إضافية' : 'معايير التقييم'}</h5>
                  {unassigned.map(criterion => <div className="sc-criterion-row" key={criterion.id}>
                    {criterion.code && <strong>{criterion.code}</strong>}
                    <p>{criterion.description || '—'}</p>
                  </div>)}
                </div>}
              </section>}
              {sections.length > 0 && <section className="sc-unit-block sc-sections-block">
                <h4>الأقسام الإضافية ({sections.length})</h4>
                <div className="sc-section-list">
                  {sections.map(section => <details className="sc-section-detail" key={section.id}>
                    <summary><span>{section.title}</span><strong>فتح القسم</strong></summary>
                    <div className="sc-section-detail-content"><p>{section.content}</p></div>
                  </details>)}
                </div>
              </section>}
            </div>
          </details>;
        })}</div>}
    </div>
  );
}

export function StudentFinalExams({ userId }: { userId: string }) {
  const [exams, setExams] = useState<PublishedExam[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const examsQuery = query(collection(db, 'finalExams'), where('published', '==', true));
    const unsubscribe = onSnapshot(examsQuery, snapshot => {
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as PublishedExam);
      rows.sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')));
      setExams(rows); setLoading(false); setError('');
    }, reason => {
      console.error('EduTrack final exams listener failed:', reason);
      setError('تعذّر تحميل جدول الامتحانات. تحقق من قواعد Firestore.');
      setLoading(false);
    });
    return () => unsubscribe();
  }, [userId]);

  return (
    <section className="page-content">
      <div className="page-intro"><span className="section-kicker">FINAL EXAMINATIONS</span>
        <h1>الامتحانات النهائية</h1><p>المواعيد والتعليمات التي ينشرها مدير الحسابات لجميع الطلاب.</p></div>
      {error && <div className="content-card sc-error">{error}</div>}
      {loading ? <div className="content-card sc-muted">جارٍ تحميل جدول الامتحانات...</div>
        : !exams.length ? <div className="content-card empty-state"><span>▤</span><b>لا توجد امتحانات منشورة حالياً</b><small>ستظهر الامتحانات هنا فور نشرها من الإدارة.</small></div>
        : <div className="content-card sc-exam-table-wrap"><div className="sc-exam-table-scroll"><table className="sc-exam-table" dir="rtl">
          <thead><tr><th>اليوم</th><th>التاريخ</th><th>المادة</th></tr></thead>
          <tbody>{exams.map(exam => <tr key={exam.id}>
            <td>{examDay(exam)}</td><td dir="ltr">{displayExamDate(exam.date)}</td><td><b>{exam.subject || exam.title}</b></td>
          </tr>)}</tbody>
        </table></div></div>}
    </section>
  );
}
