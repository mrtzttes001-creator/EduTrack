import { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../firebase';
import './settings-center.css';

type Props = { user: User; isAdmin: boolean; accountName: string };

type Section = 'menu' | 'profile' | 'about' | 'terms' | 'safety';

function ageFromBirthDate(value: string): number | null {
  if (!value) return null;
  const birth = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const beforeBirthday = now.getMonth() < birth.getMonth()
    || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

export default function SettingsCenter({ user, isAdmin, accountName }: Props) {
  const [section, setSection] = useState<Section>('menu');
  const [profileName, setProfileName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const age = useMemo(() => ageFromBirthDate(birthDate), [birthDate]);
  const currentDate = new Date();
  const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (isAdmin) { setLoading(false); return; }
    const ref = doc(db, 'users', user.uid, 'private', 'studentData');
    return onSnapshot(ref, snapshot => {
      const data = snapshot.data() || {};
      setProfileName(typeof data.profileName === 'string' ? data.profileName : '');
      setBirthDate(typeof data.birthDate === 'string' ? data.birthDate : '');
      setLoading(false);
    }, error => {
      console.error('EduTrack profile settings read failed:', error);
      setNotice('تعذّر تحميل الملف الشخصي. تحقق من الاتصال.');
      setLoading(false);
    });
  }, [user.uid, isAdmin]);

  async function saveProfile() {
    if (isAdmin) return;
    const cleanName = profileName.trim();
    if (cleanName.length > 80) { setNotice('الاسم يجب ألا يتجاوز 80 حرفاً.'); return; }
    if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || birthDate > today || age === null)) {
      setNotice('تاريخ الميلاد غير صالح.'); return;
    }
    setSaving(true);
    setNotice('');
    try {
      await setDoc(doc(db, 'users', user.uid, 'private', 'studentData'), {
        profileName: cleanName,
        birthDate,
        profileUpdatedAt: serverTimestamp(),
      }, { merge: true });
      setNotice('تم حفظ بيانات الملف الشخصي.');
    } catch (error) {
      console.error('EduTrack profile settings save failed:', error);
      setNotice('تعذّر حفظ البيانات. تحقق من الاتصال ثم حاول مجدداً.');
    } finally { setSaving(false); }
  }

  const back = () => { setSection('menu'); setNotice(''); };
  return <section className="page-content settings-page">
    <div className="page-intro"><span className="section-kicker">EDUTRACK · SETTINGS</span><h1>الإعدادات</h1><p>إدارة معلومات حسابك والتعرّف على المنصة وضوابط استخدامها.</p></div>
    {section === 'menu' && <div className="settings-grid">
      {!isAdmin && <button className="settings-tile" onClick={() => setSection('profile')}><span>◉</span><b>الملف الشخصي</b><small>الاسم وتاريخ الميلاد والعمر الحالي</small><i>←</i></button>}
      <button className="settings-tile" onClick={() => setSection('about')}><span>ⓘ</span><b>لمحة عن التطبيق</b><small>تعرف على EduTrack وأقسامه</small><i>←</i></button>
      <button className="settings-tile" onClick={() => setSection('terms')}><span>▤</span><b>شروط الاستخدام والتعامل</b><small>حقوق المستخدم ومسؤولياته وقواعد المنصة</small><i>←</i></button>
      <button className="settings-tile" onClick={() => setSection('safety')}><span>⬡</span><b>السلامة الرقمية</b><small>وسائل الحماية والخصوصية المتاحة</small><i>←</i></button>
    </div>}
    {section !== 'menu' && <div className="content-card settings-detail">
      <button className="settings-back" onClick={back}>→ العودة إلى الإعدادات</button>
      {section === 'profile' && !isAdmin && <>
        <span className="section-kicker">PERSONAL PROFILE</span><h2>الملف الشخصي</h2>
        <p className="settings-lead">هذه البيانات اختيارية، ويمكنك تعديلها بنفسك. لا تؤثر في صلاحياتك أو سجلك الدراسي.</p>
        {loading ? <p>جارٍ تحميل بياناتك…</p> : <>
          <label className="settings-field">الاسم
            <input value={profileName} maxLength={80} onChange={e => setProfileName(e.target.value)} placeholder={accountName || 'اكتب الاسم الذي تفضّل ظهوره'} />
          </label>
          <label className="settings-field">تاريخ الميلاد
            <input type="date" value={birthDate} max={today} onChange={e => setBirthDate(e.target.value)} />
          </label>
          <div className="age-display"><span>العمر الحالي</span><strong>{age === null ? '—' : `${age} سنة`}</strong><small>{birthDate ? 'يُحسب تلقائياً من تاريخ الميلاد' : 'أدخل تاريخ الميلاد لاحتساب العمر'}</small></div>
          <button className="primary-btn settings-save" onClick={() => void saveProfile()} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ التغييرات'}</button>
        </>}
      </>}
      {section === 'about' && <><span className="section-kicker">ABOUT EDUTRACK</span><h2>لمحة عن التطبيق</h2><p className="settings-lead">EduTrack منصة تعليمية رقمية تجمع أدوات متابعة التعلّم والمهام والنتائج في مساحة واحدة.</p><div className="settings-info-list"><article><b>المتابعة الدراسية</b><p>عرض الجدول والمهام والمواد التعليمية المنشورة.</p></article><article><b>العلامات والتحصيل</b><p>متابعة العلامات المسجلة من الإدارة ومراجعة ملخص الأداء.</p></article><article><b>أدوات الطالب</b><p>المكتبة والمنبّه الدراسي ومركز التحديثات وإدارة الحساب.</p></article><article><b>الإدارة</b><p>تتيح صلاحيات إدارية محددة إدارة سجلات العلامات والوحدات والامتحانات المنشورة.</p></article></div><small className="settings-version">EduTrack · منصة التعليم المتكاملة</small></>}
      {section === 'terms' && <><span className="section-kicker">TERMS & CONDUCT</span><h2>شروط الاستخدام والتعامل</h2><p className="settings-lead">باستخدام المنصة، يلتزم المستخدم بالقواعد التالية للمحافظة على بيئة تعليمية آمنة ومنظمة.</p><ol className="settings-terms"><li>استخدم حسابك الشخصي فقط، ولا تشارك كلمة المرور أو رموز التحقق مع أي شخص.</li><li>قدّم معلومات صحيحة عند اختيار إدخال بيانات الملف الشخصي، وتذكّر أن الاسم وتاريخ الميلاد اختياريان.</li><li>لا تحاول الوصول إلى حسابات الآخرين أو بياناتهم أو تجاوز الصلاحيات المحددة لحسابك.</li><li>لا تنشر محتوى مسيئاً أو مخالفاً أو ينتهك حقوق الآخرين، وتعامل باحترام مع الطلاب والمعلمين والإدارة.</li><li>العلامات والامتحانات والوحدات الإدارية تُدار من الحساب المخوّل، ولا يجوز العبث بها أو انتحال صفة الإدارة.</li><li>استخدم المواد التعليمية لأغراض التعلّم، واحترم حقوق الملكية الفكرية ومصادر المحتوى.</li><li>أبلغ إدارة المنصة عن أي خلل أمني أو محتوى غير مناسب، ولا تستغل الخلل أو تنشر تفاصيله لاستهداف الآخرين.</li><li>قد تتطلب بعض الخدمات اتصالاً بالإنترنت، وقد تتأخر المزامنة عند انقطاع الاتصال.</li></ol><p className="settings-disclaimer">هذه إرشادات استخدام داخلية للمنصة، وليست بديلاً عن إشعارات أو شروط قانونية رسمية عند اعتمادها من الجهة المالكة.</p></>}
      {section === 'safety' && <><span className="section-kicker">DIGITAL SAFETY</span><h2>أدوات السلامة الرقمية المستخدمة</h2><p className="settings-lead">تعتمد EduTrack على ضوابط تقنية وتنظيمية للحد من الوصول غير المصرح به وحماية بيانات الحسابات.</p><div className="settings-info-list"><article><b>Firebase Authentication</b><p>إدارة تسجيل الدخول والتحقق من البريد الإلكتروني قبل إتاحة الوصول إلى المنصة.</p></article><article><b>Firestore Security Rules</b><p>قواعد تتحقق من هوية المستخدم وملكية سجل الطالب، وتقيّد عمليات الإدارة بالحساب الإداري المخوّل.</p></article><article><b>عزل بيانات الحساب</b><p>تُحفظ بيانات الطالب الخاصة ضمن مساحة مرتبطة بمعرّف حسابه، ولا يُفترض أن تكون قابلة للقراءة من حساب طالب آخر.</p></article><article><b>صلاحيات حسب الدور</b><p>الطالب يطّلع على سجله، بينما تبقى إدارة العلامات والوحدات والامتحانات ضمن صلاحيات الإدارة.</p></article><article><b>جلسات الحساب</b><p>تُدار جلسات الدخول عبر Firebase، مع إمكانية التبديل بين الحسابات المحفوظة على الجهاز.</p></article></div><p className="settings-disclaimer">تنبيه: لا تعرض المنصة حالياً مصادقة ثنائية أو مراقبة أمنية لحظية مخصصة؛ لذلك احمِ جهازك وكلمة مرورك، وسجّل الخروج عند استخدام جهاز مشترك.</p></>}
      {notice && <p className="settings-notice" role="status">{notice}</p>}
    </div>}
  </section>;
}
