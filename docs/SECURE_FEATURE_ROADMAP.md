> **حالة النسخة الحالية — 19 ديسمبر 2026:** هذه الوثيقة تصف تصميماً سابقاً لميزات كانت تعتمد على Firebase Cloud Functions. للحفاظ على Firebase Spark المجانية، أزيل مجلد Cloud Functions وإعدادها ومسار نشرها من `main`. مركز الملاحظات يعمل عبر Supabase Edge Function على مشروع Supabase Free. المساعد الذكي المعتمد على OpenAI ودعوات ولي الأمر عبر callable functions غير مفعّلين في النسخة الحالية؛ لا تشغّل أوامر نشر Cloud Functions أدناه.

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
- مركز الملاحظات والتقييمات عبر Supabase Edge Function على الخطة المجانية.
- بوابة ولي الأمر والمساعد الذكي: أفكار مستقبلية غير مفعّلة في نسخة Spark الحالية.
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

المساعد المعتمد على OpenAI غير مفعّل في نسخة Spark الحالية. تشغيله يحتاج مزود ذكاء اصطناعي خارجي قد يفرض رسوماً، إضافة إلى خادم موثوق لتخزين المفتاح؛ لذلك أزيلت وظيفة Firebase Callable المرتبطة به بدلاً من تفعيل مسار يحتاج ترقية مدفوعة. لا يوجد حالياً مفتاح OpenAI داخل العميل أو في هذا المستودع.

## بوابة ولي الأمر

بوابة ولي الأمر ودعوات الربط غير مفعّلة في نسخة Spark الحالية؛ تنفيذ الدعوات الآمن يحتاج نقطة خادمية موثوقة للتحقق من هوية الطالب وولي الأمر. لم نُبقِ Firebase Callable functions لهذه الميزة حتى لا نطلب خطة Blaze. لا تسمح قواعد Firestore للعميل بإنشاء روابط ولي الأمر مباشرة.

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

## النشر على الخطة المجانية

انشر قواعد Firestore وStorage فقط، دون Cloud Functions:

~~~bash
firebase use edutrack-13bae
firebase deploy --only firestore:rules,storage
~~~

يُنشر موقع الويب عبر GitHub Pages. مركز الملاحظات يستخدم Edge Function الموجودة في مشروع Supabase Free. لا تشغّل `firebase deploy --only functions`؛ تم إزالة إعداد Firebase Functions ومصدرها ومسار النشر من المستودع.

## التحقق قبل الدمج

يجب نجاح:
- npm run build
- npm run test:background
- اختبارات Firestore وStorage عبر Firebase Emulator Suite
- بناء APK واختبار الويب وAndroid على أجهزة حقيقية

يجب اختبار RTL، تبديل الحسابات، انقطاع الاتصال أثناء رفع الملفات، قراءة PDF دون إنترنت، إلغاء دعوة ولي الأمر، ورفض الوصول من حساب طالب آخر.
