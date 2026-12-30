// Shared template of the side drawers (scores and pattern library): header with title, tools and close, and the tab on
// the left edge of the viewport that opens each one. Styles: `.drawer-*` in editor.css.
export function drawerButton(lucide, icon, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'drawer-tool tooltip';
  button.setAttribute('aria-label', label);
  button.dataset.tooltip = label;
  button.innerHTML = lucide(icon);
  button.addEventListener('click', (event) => { event.stopPropagation(); onClick(button); });
  return button;
}

export function drawerHead({ lucide, title, titleId, tools = [], closeLabel, onClose }) {
  const head = document.createElement('div');
  head.className = 'drawer-head';
  const heading = document.createElement('h2');
  heading.className = 'drawer-title';
  if (titleId) heading.id = titleId;
  heading.textContent = title;
  const bar = document.createElement('div');
  bar.className = 'drawer-tools';
  bar.append(...tools);
  const close = drawerButton(lucide, 'x', closeLabel, onClose);
  head.append(heading, bar, close);
  return { head, bar, close };
}

// `slot` is the fixed position of the tab, so one never moves because another is there or not.
export function drawerHandle({ lucide, icon, label, slot, onClick }) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'drawer-handle tooltip';
  handle.style.setProperty('--drawer-slot', slot);
  handle.setAttribute('aria-label', label);
  handle.setAttribute('aria-expanded', 'false');
  handle.dataset.tooltip = label;
  handle.innerHTML = lucide(icon);
  handle.addEventListener('click', onClick);
  return handle;
}
