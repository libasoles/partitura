import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canNest, cleanParents, placeFolder, removeFolder, withNested } from '../src/client/folder-tree.js';
import { cleanFolders } from '../worker/scores.ts';

const make = (spec) => Object.entries(spec).map(([id, parent]) => ({ id, name: id, ...(parent ? { parent } : {}) }));
const parents = (folders) => Object.fromEntries(folders.map((one) => [one.id, one.parent || null]));

test('a folder cannot go inside itself or one of its subfolders', () => {
  const folders = make({ aaaa: null, bbbb: 'aaaa', cccc: 'bbbb', dddd: null });
  assert.deepEqual(withNested(folders, 'aaaa'), ['aaaa', 'bbbb', 'cccc']);
  assert.equal(canNest(folders, 'aaaa', 'aaaa'), false);
  assert.equal(canNest(folders, 'aaaa', 'cccc'), false);
  assert.equal(canNest(folders, 'cccc', 'aaaa'), true);
  assert.equal(canNest(folders, 'aaaa', 'dddd'), true);
  assert.equal(canNest(folders, 'cccc', null), true);
});

test('a folder is placed before or after another one, at its level', () => {
  const folders = make({ aaaa: null, bbbb: null, cccc: null, dddd: 'aaaa' });
  const [a, b, c, d] = folders;
  const order = () => folders.map((one) => one.id).join(' ');
  placeFolder(folders, c, b, false);
  assert.equal(order(), 'aaaa cccc bbbb dddd');
  placeFolder(folders, a, b, true);
  assert.equal(order(), 'cccc bbbb aaaa dddd');
  placeFolder(folders, b, d, true);
  assert.deepEqual(parents(folders), { cccc: null, aaaa: null, dddd: 'aaaa', bbbb: 'aaaa' });
  placeFolder(folders, d, c, false);
  assert.equal(order(), 'dddd cccc aaaa bbbb');
  assert.equal('parent' in d, false);
  placeFolder(folders, d, d, true);
  assert.equal(order(), 'dddd cccc aaaa bbbb');
});

test('deleting a folder moves its subfolders up one level', () => {
  const folders = make({ aaaa: null, bbbb: 'aaaa', cccc: 'bbbb' });
  assert.equal(removeFolder(folders, folders[1]), 'aaaa');
  assert.deepEqual(parents(folders), { aaaa: null, cccc: 'aaaa' });
  assert.equal(removeFolder(folders, folders[0]), null);
  assert.deepEqual(parents(folders), { cccc: null });
});

test('stored folders lose a missing or looping parent, the same in the editor and in the API', () => {
  const cases = [
    { aaaa: null, bbbb: 'aaaa', cccc: 'bbbb' },
    { aaaa: 'zzzz', bbbb: 'aaaa' },
    { aaaa: 'aaaa' },
    { aaaa: 'bbbb', bbbb: 'cccc', cccc: 'aaaa', dddd: 'cccc' },
  ];
  for (const spec of cases) {
    const local = cleanParents(make(spec));
    assert.deepEqual(cleanFolders(make(spec)), local);
    // Every folder is reached from the top.
    const reached = local.filter((one) => !one.parent).flatMap((one) => withNested(local, one.id));
    assert.deepEqual(reached.sort(), Object.keys(spec));
  }
  assert.deepEqual(parents(cleanParents(make(cases[0]))), cases[0]);
  assert.deepEqual(parents(cleanParents(make(cases[1]))), { aaaa: null, bbbb: 'aaaa' });
});
