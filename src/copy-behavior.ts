const COPY_SCOPE_SELECTOR = [
  '[data-copy-scope]',
  '.sc-unit-content',
  '.sc-exam-details',
  '.sc-unit-block',
  '.teacher-card',
  '.day-card',
  '.content-card',
  '.page-content',
].join(', ');

const NO_COPY_SELECTOR = [
  'button',
  'input',
  'select',
  'textarea',
  'option',
  'svg',
  'canvas',
  'video',
  'audio',
  '[aria-hidden="true"]',
  '[data-no-copy]',
  '.no-copy',
  '.section-kicker',
  '.teacher-avatar',
  '.teacher-index',
  '.task-number',
  '.stat-icon',
  '.subject-dot',
  '.live-dot',
  '.sidebar',
  '.topbar',
  '.page-footer',
  '.side-nav',
  '.nav-item',
  '.pdfjs-toolbar',
  '.book-actions',
  '.at-save-bar',
  '.delete-btn',
  '.status',
  '.unit-chip',
  '.update-availability-dot',
  '.account-switcher-overlay',
  '.sidebar-ambient',
  '.welcome-art',
].join(', ');

function elementFromNode(node: Node | null): HTMLElement | null {
  if (!node) return null;
  if (node instanceof HTMLElement) return node;
  return node.parentElement;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  return Boolean(element?.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'));
}

function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function activePageScope(): HTMLElement | null {
  const pdfReader = document.querySelector<HTMLElement>('.pdfjs-reader');
  if (pdfReader && isVisible(pdfReader)) return pdfReader;

  const pages = Array.from(document.querySelectorAll<HTMLElement>('.main-area .page-content'));
  return pages.find(isVisible) || null;
}

function resolveCopyScope(node: Node | null): HTMLElement | null {
  const origin = elementFromNode(node);
  const localScope = origin?.closest<HTMLElement>(COPY_SCOPE_SELECTOR);
  if (localScope && isVisible(localScope) && document.querySelector('.main-area')?.contains(localScope)) {
    return localScope;
  }
  return activePageScope();
}

function selectScope(scope: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(scope);
  selection.removeAllRanges();
  selection.addRange(range);
}

function rangeIsInside(range: Range, scope: HTMLElement): boolean {
  return scope.contains(range.startContainer) && scope.contains(range.endContainer);
}

function installScopedCopyBehavior(): () => void {
  let adjustingSelection = false;

  const onSelectionChange = () => {
    if (adjustingSelection) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const scope = resolveCopyScope(selection.anchorNode) || activePageScope();
    if (!scope || rangeIsInside(range, scope)) return;

    // Also constrain Android's native long-press "Select all" action, which
    // does not dispatch the keyboard shortcut handled below.
    adjustingSelection = true;
    try { selectScope(scope); }
    finally { adjustingSelection = false; }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a' || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    const selection = window.getSelection();
    const scope = resolveCopyScope(selection?.anchorNode || (event.target instanceof Node ? event.target : null))
      || activePageScope();
    if (!scope) return;

    event.preventDefault();
    event.stopPropagation();
    selectScope(scope);
  };

  const onCopy = (event: ClipboardEvent) => {
    if (isEditableTarget(document.activeElement)) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

    const originalRange = selection.getRangeAt(0);
    const scope = resolveCopyScope(selection.anchorNode) || activePageScope();
    if (!scope) return;

    // Native Android "Select all" may select the entire WebView. Clamp that
    // selection to the active content area before it reaches the clipboard.
    if (!rangeIsInside(originalRange, scope)) {
      selectScope(scope);
    }

    const currentSelection = window.getSelection();
    if (!currentSelection || currentSelection.rangeCount === 0) return;
    const fragment = currentSelection.getRangeAt(0).cloneContents();
    const container = document.createElement('div');
    container.appendChild(fragment);
    container.querySelectorAll(NO_COPY_SELECTOR).forEach(element => element.remove());

    const plainText = (container.innerText || container.textContent || '').trim();
    const htmlText = container.innerHTML;
    if (!plainText) {
      event.preventDefault();
      return;
    }

    if (event.clipboardData) {
      event.preventDefault();
      event.clipboardData.setData('text/plain', plainText);
      event.clipboardData.setData('text/html', htmlText);
    }
  };

  document.addEventListener('selectionchange', onSelectionChange, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('copy', onCopy, true);

  return () => {
    document.removeEventListener('selectionchange', onSelectionChange, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('copy', onCopy, true);
  };
}

export { installScopedCopyBehavior };
