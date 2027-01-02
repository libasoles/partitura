import { drawerButton, drawerHead } from './drawer-template.js';
import { createTabMenu } from './tab-menu.js';
import { canNest, childFolders, placeFolder, removeFolder, withNested } from './folder-tree.js';

// Pro: drawer listing every saved score, grouped in folders that can hold other folders. Scores and folders move by drag
// and drop, and a folder dragged out of the drawer, onto the editor, opens all its scores.
// A folder dropped on the edge of another one goes next to it (a line marks the place); on its middle, inside it. A score
// dropped on another one goes next to it.
// A score points at its folder with `folder` (an id from `folders`) and a folder at the one that holds it with `parent`;
// without them they are at the root. The editor owns the data.
export function createScoresDrawer({ t, lucide, docs, folders, active, labelOf, open, openAll, move, changed, toggled = () => {} }) {
  const menu = createTabMenu(); // right click on a folder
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

  // Into a folder (or the root), next to another score if there is a `target`. The order is the one of the tabs.
  function moveTo(index, { folder, target, after }) {
    const one = docs()[index];
    if (!one) return;
    if (folder) one.folder = folder; else delete one.folder;
    if (target !== undefined) move(index, target + (after ? 1 : 0));
    changed();
    render();
  }

  const OVER = ['is-over', 'is-drop-before', 'is-drop-after'];
  const clearOver = () => list.querySelectorAll(OVER.map((name) => `.${name}`).join()).forEach((node) => node.classList.remove(...OVER));

  // Where the dragged score would land: { node, mark, folder } in a folder or the root, plus { target, after } next to
  // another score, or null over itself.
  function scoreSpot(event) {
    const block = event.target.closest('.scores-drawer-folder');
    const folder = block ? block.dataset.folder : null;
    const row = event.target.closest('.scores-drawer-score');
    if (!row) return { node: block || list.querySelector('.scores-drawer-root'), mark: 'is-over', folder };
    const target = Number(row.dataset.index);
    if (target === dragged) return null;
    const box = row.getBoundingClientRect();
    const after = event.clientY >= box.top + box.height / 2;
    return { node: row, mark: after ? 'is-drop-after' : 'is-drop-before', folder, target, after };
  }

  const EDGE = 10; // px at the foot of an unfolded folder that mean "after it"
  const folderNodes = (parent) => [...parent.children].filter((node) => node.matches('.scores-drawer-folder'));

  // Where the dragged folder would land: { node, mark, parent } inside a folder or the root, { node, mark, target, after }
  // next to another folder, or null where it cannot go.
  function folderSpot(event) {
    const y = event.clientY;
    const beside = (node, after) => {
      const target = folders.find((one) => one.id === node.dataset.folder);
      if (target === draggedFolder || !canNest(folders, draggedFolder.id, target.parent)) return null;
      return { node, mark: after ? 'is-drop-after' : 'is-drop-before', target, after };
    };
    // The gaps between folders belong to the list that holds them.
    if (event.target.matches('.scores-drawer-tree, .scores-drawer-list')) {
      const nodes = folderNodes(event.target);
      const above = nodes.filter((node) => node.getBoundingClientRect().bottom <= y).pop();
      const last = nodes[nodes.length - 1];
      if (nodes.length && (above !== last || y - last.getBoundingClientRect().bottom < EDGE)) return above ? beside(above, true) : beside(nodes[0], false);
    }
    const node = event.target.closest('.scores-drawer-folder');
    if (!node) {
      const nodes = folderNodes(list);
      // Already at the top level: below the last folder.
      if (!draggedFolder.parent) return beside(nodes[nodes.length - 1], true);
      return { node: list.querySelector('.scores-drawer-root'), mark: 'is-over', parent: null };
    }
    const head = node.querySelector('.scores-drawer-folder-head').getBoundingClientRect();
    const folded = node.classList.contains('is-collapsed');
    if (y < head.top + head.height / 3) return beside(node, false);
    if (folded ? y > head.bottom - head.height / 3 : y > node.getBoundingClientRect().bottom - EDGE) return beside(node, true);
    return canNest(folders, draggedFolder.id, node.dataset.folder) ? { node, mark: 'is-over', parent: node.dataset.folder } : null;
  }

  // One handler for the whole list: it marks the place of the dragged score or folder, and drops it there.
  function listDropTarget() {
    const dragging = () => dragged >= 0 || Boolean(draggedFolder);
    const spotOf = (event) => (draggedFolder ? folderSpot(event) : scoreSpot(event));
    list.addEventListener('dragover', (event) => {
      if (!dragging()) return;
      const spot = spotOf(event);
      if (!spot || !spot.node.classList.contains(spot.mark)) clearOver();
      if (!spot) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      spot.node.classList.add(spot.mark);
    });
    list.addEventListener('dragleave', (event) => {
      if (dragging() && !list.contains(event.relatedTarget)) clearOver();
    });
    list.addEventListener('drop', (event) => {
      if (!dragging()) return;
      event.preventDefault();
      const spot = spotOf(event);
      const one = draggedFolder;
      const index = dragged;
      dragged = -1;
      endFolderDrag();
      if (!spot) return;
      if (!one) {
        moveTo(index, spot);
        return;
      }
      if (spot.target) placeFolder(folders, one, spot.target, spot.after);
      else if (spot.parent) one.parent = spot.parent;
      else delete one.parent;
      changed();
      render();
    });
  }

  const indexesIn = (id) => docs().map((one, index) => (!one.demo && one.folder === id ? index : -1)).filter((index) => index >= 0);
  // Also the scores of its subfolders; its own go first.
  const allIndexesIn = (id) => withNested(folders, id).flatMap(indexesIn);

  // The backdrop covers the editor, so it takes the drop of a folder. The sign shows only out there: over the drawer the
  // folder is being moved, not opened.
  function editorDropTarget(node) {
    node.addEventListener('dragover', (event) => {
      if (!draggedFolder || !allIndexesIn(draggedFolder.id).length) return; // nothing to open
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      dropzone.hidden = false;
      dropzone.classList.add('is-over');
    });
    node.addEventListener('dragleave', hideDropzone);
    node.addEventListener('drop', (event) => {
      if (!draggedFolder || dropzone.hidden) return;
      event.preventDefault();
      const indexes = allIndexesIn(draggedFolder.id);
      endFolderDrag();
      openAll(indexes);
      render();
    });
  }

  function hideDropzone() {
    dropzone.hidden = true;
    dropzone.classList.remove('is-over');
  }

  function endFolderDrag() {
    draggedFolder = null;
    hideDropzone();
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
    listDropTarget();
    // On capture: the click's own handler may redraw the list. Renaming or deleting a folder does not choose it.
    list.addEventListener('click', (event) => {
      if (event.target.closest('.scores-drawer-tool, .scores-drawer-folder-input')) return;
      setCurrent(event.target.closest('.scores-drawer-folder')?.dataset.folder || null);
    }, true);
    list.addEventListener('contextmenu', (event) => {
      const block = event.target.closest('.scores-drawer-folder');
      if (!block || event.target.closest('.scores-drawer-score, .scores-drawer-folder-input')) return;
      event.preventDefault();
      setCurrent(block.dataset.folder); // shows which one the menu is about, and newFolder puts the new one there
      menu.open({
        x: event.clientX,
        y: event.clientY,
        label: folders.find((one) => one.id === current).name,
        items: [{ id: 'newSubfolder', label: t.folderNewInside, run: newFolder }],
      });
    });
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
