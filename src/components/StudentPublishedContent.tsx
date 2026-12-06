import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import './student-content.css';

type PublishedUnit = {
  id: string; subject: string; unitNumber: string; title: string; summary: string; content: string;
};
type PublishedExam = {
  id: string; subject: string; title: string; date: string; time: string;
  duration: string; details: string;
};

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
          <div className="sc-unit-content">{unit.content}</div>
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

  const today = new Date().toISOString().slice(0, 10);
  return (
    <section className="page-content">
      <div className="page-intro"><span className="section-kicker">FINAL EXAMINATIONS</span>
        <h1>الامتحانات النهائية</h1><p>المواعيد والتعليمات التي ينشرها مدير الحسابات لجميع الطلاب.</p></div>
      {error && <div className="content-card sc-error">{error}</div>}
      {loading ? <div className="content-card sc-muted">جارٍ تحميل جدول الامتحانات...</div>
        : !exams.length ? <div className="content-card empty-state"><span>▤</span><b>لا توجد امتحانات منشورة حالياً</b><small>ستظهر الامتحانات هنا فور نشرها من الإدارة.</small></div>
        : <div className="sc-exam-grid">{exams.map(exam => <article className="content-card sc-exam" key={exam.id}>
          <div className="sc-exam-top"><span>{exam.subject}</span><b className={exam.date < today ? 'is-past' : 'is-upcoming'}>{exam.date < today ? 'انتهى' : 'موعد قادم'}</b></div>
          <h3>{exam.title}</h3><div className="sc-exam-date"><strong>{exam.date}</strong><span>{exam.time}</span></div>
          {exam.duration && <p>المدة: {exam.duration}</p>}{exam.details && <div className="sc-exam-details">{exam.details}</div>}
        </article>)}</div>}
    </section>
  );
}
