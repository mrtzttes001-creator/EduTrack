export default function App() {
  return (
    <main className="min-h-screen bg-slate-950 px-5 py-12 text-slate-100" dir="rtl">
      <section className="mx-auto flex min-h-[70vh] max-w-4xl flex-col justify-center">
        <p className="mb-3 text-sm font-semibold tracking-wide text-cyan-400">منصة الصف الحادي عشر BTEC</p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">EduTrack</h1>
        <p className="mt-5 max-w-2xl text-base leading-8 text-slate-300">
          تم تجهيز بيئة React وTypeScript وVite وTailwind CSS.
          يجري الاحتفاظ بالنموذج الأصلي كاملاً داخل legacy/index.html،
          وسيتم نقل الصفحات والبيانات والوظائف على مراحل لاحقة بعد التحقق من كل مرحلة.
        </p>
        <div className="mt-8 inline-flex w-fit items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-4 py-2 text-sm text-emerald-300">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          بيئة التطوير الأساسية جاهزة
        </div>
      </section>
    </main>
  );
}
