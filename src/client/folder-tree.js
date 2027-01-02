// Folders of the scores list, as a flat array of { id, name, collapsed?, parent? }: `parent` is the id of the folder
// that holds this one, absent at the top level. Pure functions, no DOM.

// Drops a `parent` that is missing or that closes a loop, so every folder can be reached from the top. Changes the array's
// folders in place. The Worker applies the same rule (cleanFolders, worker/scores.ts).
export function cleanParents(folders) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  for (const folder of folders) {
    const seen = new Set([folder.id]);
    let up = folder;
    while (up && up.parent) {
      if (seen.has(up.parent) || !byId.has(up.parent)) { delete up.parent; break; }
      seen.add(up.parent);
      up = byId.get(up.parent);
    }
  }
  return folders;
}

export const childFolders = (folders, id) => folders.filter((folder) => (folder.parent || null) === (id || null));

// The folder's id and the ids of everything nested in it, parents first.
export const withNested = (folders, id) => [id, ...childFolders(folders, id).flatMap((child) => withNested(folders, child.id))];

// Whether `id` can go inside `parent` (null: the top level): not into itself nor into one of its own subfolders.
export const canNest = (folders, id, parent) => !parent || !withNested(folders, id).includes(parent);

// Puts a folder right before or after another one (`target`), at that one's level. The array's order is the order shown.
export function placeFolder(folders, folder, target, after) {
  if (folder === target) return;
  folders.splice(folders.indexOf(folder), 1);
  folders.splice(folders.indexOf(target) + (after ? 1 : 0), 0, folder);
  if (target.parent) folder.parent = target.parent; else delete folder.parent;
}

// Deletes a folder; its subfolders go up to the folder that held it. Returns that folder's id, or null.
export function removeFolder(folders, folder) {
  const parent = folder.parent || null;
  childFolders(folders, folder.id).forEach((child) => { if (parent) child.parent = parent; else delete child.parent; });
  folders.splice(folders.indexOf(folder), 1);
  return parent;
}
