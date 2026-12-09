# EduTrack Student Suite — التنفيذ والحماية

هذه الوثيقة تصف ما أُضيف في فرع **feature/edutrack-student-suite** وما يجب فعله قبل نشره للمستخدمين. المستودع لا يزال مفتوحاً، لذلك لا تضع بيانات طلاب أو أسرار تشغيل فيه.

## ما يتضمنه الفرع

- مركز طالب يضم التخطيط الدراسي وتقويم المواعيد.
- تتبع واجبات BTEC ومعايير P/M/D وحالة إنجاز كل معيار.
- رفع حتى 10 أدلة PDF أو صور JPG/PNG لكل مهمة، بحد 10 MB للملف.
- تحليلات العلامات حسب المادة وحاسبة العلامة المطلوبة لتقييم قادم.
- تصدير JSON لخطة الطالب وواجباته.
- مزامنة إعدادات المنبهات عبر Firestore، مع الاحتفاظ بمعرّفات التنبيه ونغمات الهاتف محلياً.
- مزامنة كتب PDF الخاصة بالطالب عبر Firebase Storage، مع نسخة IndexedDB محلية للقراءة دون اتصال، ومزامنة آخر صفحة.
- بوابة ولي أمر للقراءة فقط، بدعوات تنتهي خلال 24 ساعة وبريد مستهدف، مع صلاحيات مقيدة ونظام إلغاء.
- Cloud Functions للمساعد الذكي، وإصدار وقبول وإلغاء دعوات ولي الأمر.
- قواعد Firestore وStorage واختبارات ملكية وعزل الحسابات.

## مسارات البيانات

- planner: studentWorkspace/{uid}/plannerEvents/{eventId}
- assignments: studentWorkspace/{uid}/assignments/{assignmentId}
- alarm settings: studentWorkspace/{uid}/settings/alarms
- library metadata: studentWorkspace/{uid}/libraryBooks/{bookId}
- library PDF files: studentLibraries/{uid}/{bookId}.pdf
- BTEC evidence files: studentEvidence/{uid}/{assignmentId}/{evidenceId}
- parent relationship: parentLinks/{studentUid}_{parentUid}

تعتمد قواعد Firestore وStorage على هوية Firebase Auth والتحقق من البريد، وتمنع العميل من إنشاء أو تغيير روابط ولي الأمر مباشرة.

## المساعد الذكي AI

الواجهة تتصل بالوظيفة الخادمية askEduTrackAI، وهي تستخدم OpenAI Responses API. المفتاح محفوظ في Firebase Functions Secret باسم OPENAI_API_KEY، واسم النموذج يؤخذ من إعداد OPENAI_MODEL. لا يوجد مفتاح API داخل تطبيق الويب أو APK.

قبل النشر:
1. انشر Cloud Functions من مجلد functions.
2. أضف السر OPENAI_API_KEY من Firebase Functions Secrets.
3. عرّف OPENAI_MODEL باسم نموذج متاح في حساب مزود الخدمة.
4. راجع الحد اليومي الافتراضي (15 طلباً لكل حساب) وحدود التكلفة.
5. اربط App Check لتطبيقي الويب وAndroid، ثم غيّر enforceAppCheck إلى true في الوظائف قبل الإطلاق العام.

**حالة App Check:** قيم enforceAppCheck حالياً false كي لا تُرفض طلبات العميل قبل تسجيل موفري App Check. هذا إعداد مرحلي وليس التوصية النهائية للإنتاج.

المساعد لا يقرأ بيانات الطالب أو درجاته تلقائياً؛ السؤال فقط هو الذي يُرسل إلى الخدمة.

## بوابة ولي الأمر

- ينشئ الطالب دعوة لبريد إلكتروني محدد.
- ينشأ رمز عشوائي قوي، ويُخزن في Firestore بعد تجزئته، وتنتهي صلاحيته بعد 24 ساعة.
- يشارك الطالب الرمز يدوياً مع ولي الأمر؛ **لا توجد خدمة إرسال بريد آلي مهيأة**.
- يجب على ولي الأمر تسجيل الدخول ببريد موثق يطابق البريد المستهدف للدعوة.
- تنشأ رابطة بقراءة محدودة للعلامات والتقويم والواجبات، دون صلاحيات تعديل.
- يستطيع الطالب إلغاء الرابطة، ويُرفض الوصول بعد تغيير الحالة إلى revoked.

هذا الربط يثبت التحكم بالبريد الإلكتروني والدعوة، لكنه **لا يثبت قانونياً صفة القرابة أو الولاية**. لا تستخدمه كإثبات قانوني للعلاقة الأسرية. قبل استخدامه في مدرسة أو خدمة عامة، راجع موافقات أولياء الأمور وحماية بيانات القاصرين في الدولة المعنية.

## إعداد Firebase Storage

لم يتضمن إعداد Firebase الحالي في المشروع اسم Storage Bucket، لذلك أصبحت القيمة قابلة للضبط من متغير بيئة عام غير سري:

- في التشغيل المحلي: أضف \`VITE_FIREBASE_STORAGE_BUCKET\` إلى ملف \`.env.local\`، بقيمة اسم الحاوية كما يظهر في Firebase Console ضمن Storage.
- في GitHub: أضف Repository Variable باسم \`FIREBASE_STORAGE_BUCKET\` من Settings → Secrets and variables → Actions → Variables. استخدم اسم الحاوية الفعلي كما يظهر في لوحة Firebase؛ لا تفترض لاحقة \`.appspot.com\` أو \`.firebasestorage.app\`.
- تمررها إجراءات بناء الويب وAndroid إلى Vite. إذا لم تُضبط القيمة، تبقى الكتب الجديدة محلية ويظهر تنبيه بعد تعذر الرفع.
- فعّل Firebase Storage وأنشئ الحاوية أولاً، ثم انشر \`storage.rules\`.

## النسخ الاحتياطي والمزامنة

- ملفات PDF في المكتبة تُحفظ محلياً وعلى Firebase Storage الخاص بالحساب بعد توفر قواعد Storage المنشورة.
- المنبهات والتقويم والواجبات ومواقع آخر قراءة تُزامَن عبر Firestore.
- ملف JSON يصدّر أحداث التقويم والواجبات ويستطيع استيرادها إلى الحساب الحالي. الاستيراد يرفض الملفات غير المطابقة، يتجاوز السجلات المكررة، ولا يستورد المرفقات أو ملفات PDF أو العلامات أو المنبهات.
- إذا تعذّر اتصال Storage أو Firestore، تبقى النسخ المحلية المتاحة، ويظهر تنبيه مزامنة.

## النشر

ملفات القواعد في المستودع لا تنشر نفسها تلقائياً إلى Firebase. بعد مراجعة المشروع الصحيح، استخدم Firebase CLI من بيئة موثوقة:

~~~bash
firebase use edutrack-13bae
firebase deploy --only firestore:rules,storage
firebase deploy --only functions
~~~

قبل نشر الوظائف، ثبّت الحزم داخل مجلد functions، ثم أضف OPENAI_API_KEY وOPENAI_MODEL. لا تضع service-account keys أو ملفات توقيع Android أو أسرار مزود AI داخل GitHub.

## التحقق قبل الدمج

يجب نجاح:
- npm run build
- npm run test:background
- بناء TypeScript الخاص بـ functions
- اختبارات Firestore وStorage عبر Firebase Emulator Suite
- بناء APK واختبار الويب وAndroid على أجهزة حقيقية

يجب اختبار RTL، تبديل الحسابات، انقطاع الاتصال أثناء رفع الملفات، قراءة PDF دون إنترنت، إلغاء دعوة ولي الأمر، ورفض الوصول من حساب طالب آخر.
