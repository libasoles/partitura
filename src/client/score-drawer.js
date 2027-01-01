import { drawerButton, drawerHead } from './drawer-template.js';

// Pro: drawer listing every saved score, grouped in folders. Scores move between folders by drag and drop, and a folder
// dragged out of the drawer, onto the editor, opens all its scores.
// A score points at its folder with `folder` (an id from `folders`); no `folder` means the root. The editor owns the data.
export function createScoresDrawer({ t, lucide, docs, folders, active, labelOf, open, openAll, changed, toggled = () => {} }) {
  let root = null;
  let list = null;
  let opener = null;
  let renaming = null; // id of the folder whose name is being edited
  let dragged = -1; // index in docs of the score being dragged
  let draggedFolder = null; // the folder being dragged, collapsed or not
  let dropzone = null; // the sign over the editor while a folder is dragged

  const el = (tag, className, attrs = {}) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  };

  const iconButton = (icon, label, onClick) => {
    const button = el('button', 'scores-drawer-tool tooltip', { type: 'button', 'aria-label': label, 'data-tooltip': label });
    button.innerHTML = lucide(icon);
    button.addEventListener('click', (event) => { event.stopPropagation(); onClick(button); });
    return button;
  };

  function moveTo(index, folder) {
    const one = docs()[index];
    if (!one) return;
    if (folder) one.folder = folder; else delete one.folder;
    changed();
    render();
  }

  // A drop target: the folder block or the root area. The dragged score lands there.
  function dropTarget(node, folder) {
    node.addEventListener('dragover', (event) => {
      if (dragged < 0) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      node.classList.add('is-over');
    });
    node.addEventListener('dragleave', (event) => {
      if (!node.contains(event.relatedTarget)) node.classList.remove('is-over');
    });
    node.addEventListener('drop', (event) => {
      if (dragged < 0) return;
      event.preventDefault();
      event.stopPropagation();
      const index = dragged;
      dragged = -1;
      moveTo(index, folder);
    });
  }

  const indexesIn = (folder) => docs().map((one, index) => (!one.demo && one.folder === folder.id ? index : -1)).filter((index) => index >= 0);

  // The backdrop covers the editor, so it takes the drop of a folder.
  function editorDropTarget(node) {
    node.addEventListener('dragover', (event) => {
      if (!draggedFolder) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      dropzone.classList.add('is-over');
    });
    node.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
    node.addEventListener('drop', (event) => {
      if (!draggedFolder) return;
      event.preventDefault();
      const indexes = indexesIn(draggedFolder);
      endFolderDrag();
      openAll(indexes);
      render();
    });
  }

  function endFolderDrag() {
    draggedFolder = null;
    dropzone.hidden = true;
    dropzone.classList.remove('is-over');
  }

  // Only the head is draggable: the scores below it have their own drag.
  function dragFolder(head, folder) {
    head.draggable = true;
    head.addEventListener('dragstart', (event) => {
      draggedFolder = folder;
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/plain', folder.name);
      // Its own drag image, only the icon and the name: the browser's snapshot of the row also takes what is around it.
      const ghost = el('div', 'scores-drawer-ghost');
      ghost.innerHTML = lucide('folder');
      const name = el('span', 'scores-drawer-folder-name');
      name.textContent = folder.name;
      ghost.append(name);
      root.append(ghost);
      event.dataTransfer.setDragImage(ghost, 16, 16);
      // After the browser takes the drag image: changing the page during dragstart can cancel the drag.
      requestAnimationFrame(() => {
        ghost.remove();
        if (draggedFolder !== folder) return;
        head.classList.add('is-dragging');
        dropzone.hidden = false;
      });
    });
    head.addEventListener('dragend', () => {
      head.classList.remove('is-dragging');
      endFolderDrag();
    });
  }

  function scoreRow(index) {
    const one = docs()[index];
    const item = el('li', 'scores-drawer-score', { draggable: 'true', 'data-index': index });
    if (index === active()) item.classList.add('is-active');
    const grip = el('span', 'scores-drawer-grip');
    grip.innerHTML = lucide('grip-vertical');
    const button = el('button', 'scores-drawer-open', { type: 'button' });
    if (index === active()) button.setAttribute('aria-current', 'true');
    const name = el('span', 'scores-drawer-name');
    name.textContent = labelOf(one, index);
    button.append(name);
    button.addEventListener('click', () => { open(index); render(); });
    item.append(grip, button);
    item.addEventListener('dragstart', (event) => {
      dragged = index;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', labelOf(one, index));
      requestAnimationFrame(() => item.classList.add('is-dragging'));
    });
    item.addEventListener('dragend', () => {
      dragged = -1;
      item.classList.remove('is-dragging');
      root.querySelectorAll('.is-over').forEach((node) => node.classList.remove('is-over'));
    });
    return item;
  }

  function startRename(folder) {
    renaming = folder.id;
    render();
  }

  function folderBlock(folder, indexes) {
    const block = el('li', 'scores-drawer-folder');
    block.classList.toggle('is-collapsed', Boolean(folder.collapsed));
    const head = el('div', 'scores-drawer-folder-head');
    const grip = el('span', 'scores-drawer-grip');
    grip.innerHTML = lucide('grip-vertical');
    head.append(grip);
    // An empty folder has nothing to open; its grip keeps the place but does not show.
    if (indexes.length && renaming !== folder.id) dragFolder(head, folder);
    const toggle = el('button', 'scores-drawer-folder-toggle', { type: 'button', 'aria-expanded': String(!folder.collapsed) });
    toggle.innerHTML = lucide(folder.collapsed ? 'folder' : 'folder-open');
    if (renaming === folder.id) {
      const input = el('input', 'scores-drawer-folder-input', { type: 'text', maxlength: '60', 'aria-label': t.folderRename });
      input.value = folder.name;
      const finish = (keep) => {
        if (renaming !== folder.id) return;
        renaming = null;
        const name = input.value.trim();
        if (keep && name) folder.name = name;
        changed();
        render();
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') finish(true);
        else if (event.key === 'Escape') { event.stopPropagation(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      toggle.classList.add('is-renaming');
      head.append(toggle, input);
      queueMicrotask(() => { input.focus(); input.select(); });
    } else {
      const name = el('span', 'scores-drawer-name scores-drawer-folder-name');
      name.textContent = folder.name;
      const count = el('span', 'scores-drawer-count');
      count.textContent = String(indexes.length);
      toggle.append(name, count);
      toggle.addEventListener('click', () => { folder.collapsed = !folder.collapsed; changed(); render(); });
      head.append(toggle, iconButton('pencil', t.folderRename, () => startRename(folder)), iconButton('trash', t.folderDelete, () => {
        docs().forEach((one) => { if (one.folder === folder.id) delete one.folder; });
        folders.splice(folders.indexOf(folder), 1);
        changed();
        render();
      }));
    }
    block.append(head);
    const body = el('ul', 'scores-drawer-list');
    if (!folder.collapsed) {
      if (indexes.length) body.append(...indexes.map(scoreRow));
      else {
        const empty = el('li', 'scores-drawer-empty');
        empty.textContent = t.folderEmpty;
        body.append(empty);
      }
      block.append(body);
    }
    dropTarget(block, folder.id);
    return block;
  }

  function render() {
    if (!root) return;
    const all = docs().map((one, index) => (one.demo ? -1 : index)).filter((index) => index >= 0);
    const known = new Set(folders.map((folder) => folder.id));
    const loose = all.filter((index) => !known.has(docs()[index].folder));
    const children = folders.map((folder) => folderBlock(folder, indexesIn(folder)));
    const rootZone = el('li', 'scores-drawer-root');
    if (folders.length) {
      const label = el('p', 'scores-drawer-heading');
      label.textContent = t.folderNone;
      rootZone.append(label);
    }
    const rootList = el('ul', 'scores-drawer-list');
    rootList.append(...loose.map(scoreRow));
    rootZone.append(rootList);
    dropTarget(rootZone, null);
    list.replaceChildren(...children, rootZone);
  }

  function build() {
    root = el('div', 'scores-drawer', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scoresDrawerTitle' });
    const backdrop = el('div', 'scores-drawer-backdrop');
    backdrop.addEventListener('click', () => close(true));
    editorDropTarget(backdrop);
    dropzone = el('div', 'score-dropzone is-accepted scores-drawer-dropzone');
    dropzone.hidden = true;
    const sign = el('strong');
    sign.textContent = t.folderDrop;
    dropzone.append(sign);
    const panel = el('div', 'scores-drawer-panel drawer-panel');
    const { head, bar, close: closeButton } = drawerHead({
      lucide, title: t.drawerTitle, titleId: 'scoresDrawerTitle', closeLabel: t.drawerClose, onClose: () => close(true),
      tools: [
        drawerButton(lucide, 'folder-plus', t.folderNew, () => {
          const folder = { id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name: t.folderDefault };
          folders.unshift(folder);
          changed();
          startRename(folder);
        }),
        drawerButton(lucide, 'chevrons-down-up', t.folderCollapseAll, () => {
          const collapse = folders.some((folder) => !folder.collapsed);
          folders.forEach((folder) => { folder.collapsed = collapse; });
          changed();
          render();
        }),
      ],
    });
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', t.drawerTools);
    closeButton.classList.add('scores-drawer-close');
    const hint = el('p', 'scores-drawer-hint');
    hint.textContent = t.drawerHint;
    list = el('ul', 'scores-drawer-tree');
    panel.append(head, hint, list);
    root.append(backdrop, panel, dropzone);
    // On the document: deleting a folder removes the focused button, and Escape must still close the drawer.
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !root.hidden) { event.stopPropagation(); close(true); }
    });
    document.body.append(root);
  }

  function close(focus) {
    if (!root || root.hidden || root.classList.contains('is-closing')) return;
    renaming = null;
    toggled(false);
    if (focus && opener) opener.focus();
    const done = () => { root.hidden = true; root.classList.remove('is-closing'); };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
    root.classList.add('is-closing');
    root.querySelector('.scores-drawer-panel').addEventListener('animationend', done, { once: true });
  }

  return {
    open(from) {
      if (!root) build();
      opener = from || document.activeElement;
      render();
      root.hidden = false;
      toggled(true);
      root.querySelector('.scores-drawer-close').focus();
    },
    refresh: render,
  };
}
