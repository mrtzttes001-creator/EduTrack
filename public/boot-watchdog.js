(() => {
  let startupError = '';

  window.addEventListener('error', event => {
    const target = event.target;
    if (target instanceof HTMLScriptElement && target.src) {
      startupError = 'تعذّر تحميل ملف JavaScript: ' + target.src;
    } else if (event.message) {
      startupError = event.message;
    }
  }, true);

  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason;
    startupError = reason instanceof Error
      ? reason.message
      : String(reason || 'Unknown startup rejection');
  });

  window.setTimeout(() => {
    if (window.__EDUTRACK_STARTUP_FINISHED__ === true) return;

    const root = document.getElementById('root');
    if (!root) return;

    const screen = document.createElement('main');
    screen.dir = 'rtl';
    screen.setAttribute('role', 'alert');
    screen.style.cssText = [
      'min-height:100dvh',
      'box-sizing:border-box',
      'display:grid',
      'align-content:center',
      'justify-items:center',
      'gap:14px',
      'padding:28px',
      'background:#09151d',
      'color:#f4f7f8',
      'font-family:sans-serif',
      'text-align:center'
    ].join(';');

    const brand = document.createElement('strong');
    brand.textContent = 'EduTrack';
    brand.style.cssText = 'color:#e8ca88;letter-spacing:.12em';

    const heading = document.createElement('h1');
    heading.textContent = 'تعذّر بدء تشغيل المنصة';
    heading.style.margin = '0';

    const message = document.createElement('p');
    message.textContent = 'لم يبدأ ملف تشغيل الواجهة. تحقق من اتصال الإنترنت ثم أعد المحاولة.';
    message.style.cssText = 'max-width:520px;color:#b7c4c9;line-height:1.8';

    const details = document.createElement('pre');
    details.textContent = startupError || 'لم يستجب ملف التشغيل خلال 25 ثانية.';
    details.dir = 'ltr';
    details.style.cssText = 'max-width:min(84vw,560px);overflow-wrap:anywhere;white-space:pre-wrap;color:#f0b8ae;background:#142630;border-radius:12px;padding:12px;font-size:12px;text-align:left';

    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'إعادة تشغيل EduTrack';
    retry.style.cssText = 'border:0;border-radius:12px;padding:13px 22px;background:#e8ca88;color:#10232b;font:inherit;font-weight:700';
    retry.addEventListener('click', () => window.location.reload());

    screen.append(brand, heading, message, details, retry);
    root.replaceChildren(screen);
  }, 25000);
})();
