import { drawerButton, drawerHead } from './drawer-template.js';
import { canNest, childFolders, removeFolder, withNested } from './folder-tree.js';

// Pro: drawer listing every saved score, grouped in folders that can hold other folders. Scores and folders move by drag
// and drop, and a folder dragged out of the drawer, onto the editor, opens all its scores.
// A score points at its folder with `folder` (an id from `folders`) and a folder at the one that holds it with `parent`;
// without them they are at the root. The editor owns the data.
export function createScoresDrawer({ t, lucide, docs, folders, active, labelOf, open, openAll, changed, toggled = () => {} }) {
  let root = null;
  let list = null;
  let opener = null;
  let renaming = null; // id of the folder whose name is being edited
  let current = null; // id of the folder last clicked (or whose score was): a new folder goes inside it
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

  function nestFolder(one, parent) {
    if (parent) one.parent = parent; else delete one.parent;
    changed();
    render();
  }

  const clearOver = () => root.querySelectorAll('.is-over').forEach((node) => node.classList.remove('is-over'));

  // A drop target: the folder block or the root area. The dragged score or folder lands there. Blocks are nested, so the
  // innermost one under the pointer answers alone.
  function dropTarget(node, folder) {
    node.addEventListener('dragover', (event) => {
      if (dragged < 0 && !draggedFolder) return;
      event.stopPropagation();
      if (!node.classList.contains('is-over')) clearOver();
      if (draggedFolder && !canNest(folders, draggedFolder.id, folder)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      node.classList.add('is-over');
    });
    node.addEventListener('dragleave', (event) => {
      if (!node.contains(event.relatedTarget)) node.classList.remove('is-over');
    });
    node.addEventListener('drop', (event) => {
      if (dragged < 0 && !draggedFolder) return;
      event.preventDefault();
      event.stopPropagation();
      if (draggedFolder) {
        const one = draggedFolder;
        endFolderDrag();
        if (canNest(folders, one.id, folder)) nestFolder(one, folder);
        return;
      }
      const index = dragged;
      dragged = -1;
      moveTo(index, folder);
    });
  }

  const indexesIn = (id) => docs().map((one, index) => (!one.demo && one.folder === id ? index : -1)).filter((index) => index >= 0);
  // Also the scores of its subfolders; its own go first.
  const allIndexesIn = (id) => withNested(folders, id).flatMap(indexesIn);

  // The backdrop covers the editor, so it takes the drop of a folder.
  function editorDropTarget(node) {
    node.addEventListener('dragover', (event) => {
      if (!draggedFolder || dropzone.hidden) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      dropzone.classList.add('is-over');
    });
    node.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
    node.addEventListener('drop', (event) => {
      if (!draggedFolder || dropzone.hidden) return;
      event.preventDefault();
      const indexes = allIndexesIn(draggedFolder.id);
      endFolderDrag();
      openAll(indexes);
      render();
    });
  }

  function endFolderDrag() {
    draggedFolder = null;
    dropzone.hidden = true;
    clearOver();
  }

  // Only the head is draggable: the scores below it have their own drag.
  function dragFolder(head, folder) {
    head.draggable = true;
    head.addEventListener('dragstart', (event) => {
      draggedFolder = folder;
      event.dataTransfer.effectAllowed = 'copyMove'; // onto the editor or into another folder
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
        dropzone.hidden = !allIndexesIn(folder.id).length; // nothing to open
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
      clearOver();
    });
    return item;
  }

  function startRename(folder) {
    renaming = folder.id;
    render();
  }

  function setCurrent(id) {
    current = id;
    root.querySelectorAll('.scores-drawer-folder').forEach((node) => node.classList.toggle('is-current', node.dataset.folder === id));
  }

  function newFolder() {
    const folder = { id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name: t.folderDefault };
    const parent = folders.find((one) => one.id === current);
    if (parent) {
      folder.parent = parent.id;
      delete parent.collapsed; // or the new one would not show
    }
    folders.unshift(folder);
    changed();
    startRename(folder);
  }

  function folderBlock(folder) {
    const indexes = indexesIn(folder.id);
    const children = childFolders(folders, folder.id);
    const block = el('li', 'scores-drawer-folder', { 'data-folder': folder.id });
    block.classList.toggle('is-current', folder.id === current);
    block.classList.toggle('is-collapsed', Boolean(folder.collapsed));
    const head = el('div', 'scores-drawer-folder-head');
    const grip = el('span', 'scores-drawer-grip');
    grip.innerHTML = lucide('grip-vertical');
    head.append(grip);
    if (renaming !== folder.id) dragFolder(head, folder);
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
      count.textContent = String(allIndexesIn(folder.id).length);
      toggle.append(name, count);
      toggle.addEventListener('click', () => { folder.collapsed = !folder.collapsed; changed(); render(); });
      head.append(toggle, iconButton('pencil', t.folderRename, () => startRename(folder)), iconButton('trash', t.folderDelete, () => {
        // What it held goes up one level.
        const parent = removeFolder(folders, folder);
        docs().forEach((one) => { if (one.folder === folder.id) { if (parent) one.folder = parent; else delete one.folder; } });
        if (current === folder.id) current = parent;
        changed();
        render();
      }));
    }
    block.append(head);
    const body = el('ul', 'scores-drawer-list');
    if (!folder.collapsed) {
      if (children.length || indexes.length) body.append(...children.map(folderBlock), ...indexes.map(scoreRow));
      else {
        const empty = el('li', 'scores-drawer-empty');
        empty.innerHTML = lucide('ghost');
        empty.append(t.folderEmpty);
        body.append(empty);
      }
      block.append(body);
    }
    dropTarget(block, folder.id);
    return block;
  }

  function render() {
    if (!root) return;
    // Keyboard only: folding a folder redraws the list, and the focus stays on it.
    const focused = list.querySelector('.scores-drawer-folder-toggle:focus-visible')?.closest('.scores-drawer-folder').dataset.folder;
    const all = docs().map((one, index) => (one.demo ? -1 : index)).filter((index) => index >= 0);
    const known = new Set(folders.map((folder) => folder.id));
    const loose = all.filter((index) => !known.has(docs()[index].folder));
    const children = childFolders(folders, null).map(folderBlock);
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
    if (focused && !renaming) list.querySelector(`[data-folder="${focused}"] .scores-drawer-folder-toggle`)?.focus();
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
        drawerButton(lucide, 'folder-plus', t.folderNew, newFolder),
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
    // On capture: the click's own handler may redraw the list. Renaming or deleting a folder does not choose it.
    list.addEventListener('click', (event) => {
      if (event.target.closest('.scores-drawer-tool, .scores-drawer-folder-input')) return;
      setCurrent(event.target.closest('.scores-drawer-folder')?.dataset.folder || null);
    }, true);
    panel.append(head, list, hint); // the hint stays at the foot, out of the scroll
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
    setCurrent(null);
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
