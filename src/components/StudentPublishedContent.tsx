import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import './student-content.css';

type PublishedUnit = {
  id: string; subject: string; unitNumber: string; title: string; summary: string; content: string;
  learningOutcomes?: string[]; assessmentCriteria?: string[]; sections?: { title: string; content: string }[];
};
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
      const rows = snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as PublishedUnit);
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
        : <div className="sc-unit-list">{units.map(unit => <details className="sc-unit" key={unit.id}>
          <summary><span><small>{unit.subject} {unit.unitNumber ? '· ' + unit.unitNumber : ''}</small><b>{unit.title}</b>
            {unit.summary && <em>{unit.summary}</em>}</span><strong>عرض المحتوى</strong></summary>
          <div className="sc-unit-content">
            {unit.content && <p className="sc-unit-intro">{unit.content}</p>}
            {!!unit.learningOutcomes?.length && <section className="sc-unit-block"><h4>نتائج التعلّم</h4><ul>{unit.learningOutcomes.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
            {!!unit.assessmentCriteria?.length && <section className="sc-unit-block"><h4>معايير التقييم</h4><ul>{unit.assessmentCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
            {!!unit.sections?.length && unit.sections.map((section, index) => <section className="sc-unit-block" key={index}>
              <h4>{section.title}</h4><p>{section.content}</p>
            </section>)}
          </div>
        </details>)}</div>}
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
