// Context menu of a score tab, or of a folder in the scores drawer: a small menu at the pointer. It closes on a choice, Escape, a press outside it, or when the page moves.
export function createTabMenu() {
  let menu = null;
  let opener = null;

  function close(restoreFocus = false) {
    if (!menu) return;
    menu.remove();
    menu = null;
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  // `items`: [{ id, label, disabled, run }].
  function open({ x, y, label, items }) {
    close();
    opener = document.activeElement;
    menu = document.createElement('div');
    menu.className = 'score-tab-menu';
    menu.tabIndex = -1;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    items.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.dataset.action = item.id;
      button.textContent = item.label;
      button.disabled = Boolean(item.disabled);
      button.addEventListener('click', () => {
        close();
        item.run();
      });
      menu.appendChild(button);
    });
    menu.addEventListener('contextmenu', (event) => event.preventDefault());
    menu.addEventListener('keydown', (event) => {
      // The editor listens for keys on the window: none of these may reach the score.
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        close(true);
        return;
      }
      const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
      const at = buttons.indexOf(document.activeElement);
      const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      buttons.at(next % buttons.length)?.focus();
    });
    document.body.appendChild(menu);
    menu.style.left = Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 4, x)) + 'px';
    menu.style.top = Math.max(4, Math.min(window.innerHeight - menu.offsetHeight - 4, y)) + 'px';
    menu.focus({ preventScroll: true });
  }

  window.addEventListener('pointerdown', (event) => { if (menu && !menu.contains(event.target)) close(); }, true);
  window.addEventListener('scroll', () => close(), true);
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());

  return { open, close };
}
