import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import './school-news.css';

type NewsItem = {
  id: string;
  sourceKey: string;
  sourceName: string;
  sourcePageUrl: string;
  articleUrl: string;
  title: string;
  excerpt: string;
  publishedAt: string;
  publishedPrecision: 'date' | 'minute' | 'second';
  expiresAt: string;
};

type NewsRead = { newsId: string; readAt: string | null; dismissedAt: string | null };

type NewsPayload = { news: NewsItem[]; reads: NewsRead[] };

type Props = { user: User; isPage: boolean; onOpenNews: () => void };

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const apiUrl = supabaseUrl ? supabaseUrl + '/functions/v1/school-news' : '';

function formatDate(value: string, precision: NewsItem['publishedPrecision']) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'تاريخ النشر غير متاح';
  const options: Intl.DateTimeFormatOptions = precision === 'date'
    ? { dateStyle: 'medium' }
    : { dateStyle: 'medium', timeStyle: 'short' };
  return new Intl.DateTimeFormat('ar-JO', options).format(date);
}

function timeRemaining(value: string) {
  const remaining = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return 'انتهت مدة العرض';
  const hours = Math.floor(remaining / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  if (hours > 0) return 'متبقٍ ' + hours + ' س ' + minutes + ' د';
  return 'متبقٍ ' + Math.max(1, minutes) + ' دقيقة';
}

export default function SchoolNewsCenter({ user, isPage, onOpenNews }: Props) {
  const [news, setNews] = useState<NewsItem[]>([]);
  const [reads, setReads] = useState<NewsRead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<NewsItem | null>(null);
  const [busyId, setBusyId] = useState('');

  const request = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    if (!apiUrl || !supabaseKey) throw new Error('NEWS_BACKEND_NOT_CONFIGURED');
    const token = await user.getIdToken();
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ action, ...extra }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = typeof body.error === 'string' ? body.error : 'NEWS_REQUEST_FAILED';
      if (code === 'AUTHENTICATION_FAILED' || code === 'VERIFIED_EMAIL_REQUIRED') {
        throw new Error('تعذّر التحقق من جلسة الحساب. أعد تسجيل الدخول ثم حاول مجدداً.');
      }
      throw new Error('تعذّر تحميل الأخبار التعليمية حالياً. (' + code + ')');
    }
    return body;
  }, [user]);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const body = await request('list') as NewsPayload;
      setNews(Array.isArray(body.news) ? body.news : []);
      setReads(Array.isArray(body.reads) ? body.reads : []);
      setError('');
    } catch (reason) {
      if (!quiet || !news.length) {
        setError(reason instanceof Error ? reason.message : 'تعذّر تحميل الأخبار التعليمية.');
      }
    } finally {
      setLoading(false);
    }
  }, [news.length, request]);

  useEffect(() => {
    let active = true;
    let running = false;
    let timer: number | undefined;

    const load = async (quiet: boolean) => {
      if (!active || running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const body = await request('list') as NewsPayload;
        if (!active) return;
        setNews(Array.isArray(body.news) ? body.news : []);
        setReads(Array.isArray(body.reads) ? body.reads : []);
        setError('');
      } catch (reason) {
        if (!active) return;
        if (!quiet || !news.length) {
          setError(reason instanceof Error ? reason.message : 'تعذّر تحميل الأخبار التعليمية.');
        }
      } finally {
        running = false;
        if (active) setLoading(false);
      }
    };

    setLoading(true);
    void load(false);
    timer = window.setInterval(() => void load(true), 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [request]);

  const readById = useMemo(() => new Map(reads.map(item => [item.newsId, item])), [reads]);
  const unreadNews = useMemo(() => news.filter(item => {
    const state = readById.get(item.id);
    return !state?.readAt && !state?.dismissedAt;
  }), [news, readById]);
  const latestUnread = unreadNews[0] || null;

  async function updateRead(item: NewsItem, dismissed: boolean) {
    setBusyId(item.id);
    try {
      const result = await request(dismissed ? 'dismiss' : 'mark-read', { newsId: item.id });
      setReads(previous => {
        const remaining = previous.filter(state => state.newsId !== item.id);
        return [...remaining, {
          newsId: item.id,
          readAt: typeof result.readAt === 'string' ? result.readAt : new Date().toISOString(),
          dismissedAt: dismissed ? (typeof result.dismissedAt === 'string' ? result.dismissedAt : new Date().toISOString()) : null,
        }];
      });
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'تعذّر حفظ حالة الخبر.');
      return false;
    } finally {
      setBusyId('');
    }
  }

  async function openArticle(item: NewsItem) {
    setSelected(item);
    if (!readById.get(item.id)?.readAt) await updateRead(item, false);
  }

  async function dismissBanner(item: NewsItem) {
    await updateRead(item, true);
  }

  if (!apiUrl || !supabaseKey) {
    return isPage ? (
      <section className="page-content school-news-page">
        <div className="school-news-heading">
          <span className="section-kicker">OFFICIAL EDUCATION UPDATES</span>
          <h1>الأخبار التعليمية الرسمية</h1>
          <p>تظهر هنا الأخبار المنشورة من وزارة التربية والتعليم والجهات الرسمية المعتمدة.</p>
        </div>
        <div className="school-news-empty" role="status">لم تكتمل إعدادات خدمة الأخبار بعد.</div>
      </section>
    ) : null;
  }

  return (
    <>
      {isPage ? (
        <section className="page-content school-news-page">
          <div className="school-news-heading">
            <div>
              <span className="section-kicker">OFFICIAL EDUCATION UPDATES</span>
              <h1>الأخبار التعليمية الرسمية</h1>
              <p>تحديثات من وزارة التربية والتعليم والجهات الإخبارية الرسمية. يعرض كل خبر لمدة 24 ساعة من تاريخ نشره.</p>
            </div>
            <div className="school-news-live-indicator"><span /> تحديث تلقائي كل دقيقة</div>
          </div>

          <div className="school-news-summary">
            <div><b>{news.length}</b><span>أخبار نشطة</span></div>
            <div><b>{unreadNews.length}</b><span>غير مقروءة</span></div>
            <button type="button" onClick={() => void refresh()} disabled={loading}>↻ تحديث الآن</button>
          </div>

          {error && <div className="school-news-error" role="alert">{error}</div>}
          {loading && news.length === 0 && <div className="school-news-empty" role="status">جارٍ جلب الأخبار الرسمية…</div>}
          {!loading && news.length === 0 && !error && (
            <div className="school-news-empty">
              <span aria-hidden="true">✦</span>
              <b>لا توجد أخبار جديدة خلال آخر 24 ساعة</b>
              <p>سيظهر الخبر هنا بعد التحقق من مصدره وتاريخ نشره.</p>
            </div>
          )}

          <div className="school-news-list">
            {news.map(item => {
              const state = readById.get(item.id);
              return (
                <article className={'school-news-card' + (state?.readAt ? ' is-read' : '')} key={item.id}>
                  <div className="school-news-card-top">
                    <span className="school-news-source"><i />{item.sourceName}</span>
                    {!state?.readAt && <span className="school-news-new">جديد</span>}
                  </div>
                  <h2>{item.title}</h2>
                  {item.excerpt && <p>{item.excerpt}</p>}
                  <div className="school-news-meta">
                    <span>نُشر: {formatDate(item.publishedAt, item.publishedPrecision)}</span>
                    <span>{timeRemaining(item.expiresAt)}</span>
                  </div>
                  {item.publishedPrecision === 'date' && <small className="school-news-precision">المصدر يذكر تاريخ النشر دون وقت محدد.</small>}
                  {state?.dismissedAt && <small className="school-news-precision">أُخفي هذا الخبر من التنبيه على حسابك، ويمكنك فتحه من هنا.</small>}
                  <div className="school-news-actions">
                    <button type="button" className="school-news-primary" onClick={() => void openArticle(item)}>قراءة الخبر <span>←</span></button>
                    <a href={item.articleUrl} target="_blank" rel="noopener noreferrer">المصدر الأصلي <span>↗</span></a>
                    {!state?.dismissedAt && <button type="button" className="school-news-dismiss" onClick={() => void dismissBanner(item)} disabled={busyId === item.id}>إخفاء</button>}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : latestUnread ? (
        <aside className="school-news-alert" aria-label="خبر تعليمي جديد">
          <div className="school-news-alert-icon" aria-hidden="true">✦</div>
          <div className="school-news-alert-copy">
            <div><span className="school-news-alert-label">خبر رسمي جديد</span><span className="school-news-alert-source">{latestUnread.sourceName}</span></div>
            <b>{latestUnread.title}</b>
            <small>نُشر {formatDate(latestUnread.publishedAt, latestUnread.publishedPrecision)} · {timeRemaining(latestUnread.expiresAt)}</small>
          </div>
          <div className="school-news-alert-actions">
            <button type="button" onClick={() => void openArticle(latestUnread)}>اقرأ</button>
            <button type="button" className="quiet" onClick={() => void dismissBanner(latestUnread)} aria-label="إخفاء الخبر" disabled={busyId === latestUnread.id}>×</button>
            <button type="button" className="all" onClick={onOpenNews}>كل الأخبار</button>
          </div>
        </aside>
      ) : null}

      {error && !isPage && latestUnread && <div className="school-news-inline-error" role="status">{error}</div>}

      {selected && (
        <div className="school-news-modal-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) setSelected(null);
        }}>
          <section className="school-news-modal" role="dialog" aria-modal="true" aria-labelledby="school-news-modal-title">
            <button className="school-news-modal-close" type="button" aria-label="إغلاق الخبر" onClick={() => setSelected(null)}>×</button>
            <span className="section-kicker">خبر من مصدر رسمي</span>
            <div className="school-news-modal-source"><i />{selected.sourceName}</div>
            <h2 id="school-news-modal-title">{selected.title}</h2>
            <div className="school-news-modal-meta">
              <span>تاريخ النشر: {formatDate(selected.publishedAt, selected.publishedPrecision)}</span>
              <span>{timeRemaining(selected.expiresAt)}</span>
            </div>
            <p>{selected.excerpt || 'لا يتوفر ملخص من المصدر. افتح الرابط الأصلي للاطلاع على التفاصيل.'}</p>
            <div className="school-news-source-reference">
              <span>المصدر المعتمد</span>
              <b>{selected.sourceName}</b>
              <a href={selected.sourcePageUrl} target="_blank" rel="noopener noreferrer">صفحة الأخبار الرسمية ↗</a>
            </div>
            <div className="school-news-modal-actions">
              <a href={selected.articleUrl} target="_blank" rel="noopener noreferrer">اقرأ المزيد في الموقع الأصلي <span>↗</span></a>
              <button type="button" onClick={() => setSelected(null)}>إغلاق الخبر</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
