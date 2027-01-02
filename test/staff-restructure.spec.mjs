import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

const score = (extra = {}) => ({
  instrument: 'guitar', meter: '4/4', clef: 'guitar', fifths: 0, parts: 3, tools: { voices: true },
  rows: [[[{ d: 'w', n: 40 }]]], lower: { 0: [{ d: 'w', n: 37 }] }, lower2: { 0: [{ d: 'w', n: 30 }] }, ...extra,
});

const staves = (page) => page.locator('#scoreStage g.measure').first().locator(':scope > g.staff');

async function open(page, pro = true, extra = {}) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((data) => {
    localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [data] }));
  }, score(extra));
  if (pro) await asPro(page);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  return errors;
}

test('Pro: the voices category offers join and split, asking which staves or voices', async ({ page }) => {
  const errors = await open(page);
  await expect(staves(page)).toHaveCount(3);
  const button = page.locator('#scoreJoin');
  await expect(button).toBeVisible();
  await expect(page.locator('#scoreSplit')).toBeVisible();
  await button.click();
  const popup = page.locator('#scoreJoinPopup');
  await expect(popup).toBeVisible();
  const join = popup.getByRole('button', { name: 'Unir', exact: true });
  // Every staff starts chosen; with fewer than two there is nothing to join.
  await expect(popup.locator('.score-restructure-row input:checked')).toHaveCount(3);
  await expect(join).toBeEnabled();
  await popup.locator('.score-restructure-row[data-staff="0"] input').uncheck();
  await popup.locator('.score-restructure-row[data-staff="1"] input').uncheck();
  await expect(join).toBeDisabled();
  await popup.locator('.score-restructure-row[data-staff="1"] input').check();
  await join.click();
  await expect(staves(page)).toHaveCount(2);
  // The joined staff now has two voices (2 and 3) that can be told apart again.
  const splitPopup = page.locator('#scoreSplitPopup');
  await page.locator('#scoreSplit').click();
  await expect(splitPopup.locator('.score-restructure-row input')).toHaveCount(2);
  const split = splitPopup.getByRole('button', { name: 'Separar', exact: true });
  // Nothing starts chosen.
  await expect(splitPopup.locator('.score-restructure-row input:checked')).toHaveCount(0);
  await expect(split).toBeDisabled();
  await splitPopup.locator('.score-restructure-row[data-voice="3"] input').check();
  await split.click();
  await expect(staves(page)).toHaveCount(3);
  expect(errors).toEqual([]);
});

const divisi = [{ d: 'h', n: 40, at: 0, v: 1 }, { d: 'h', n: 38, at: 0, v: 2 }];

test('a third written under the melody in one of several staves can be split', async ({ page }) => {
  const errors = await open(page, true, { parts: 2, lower2: undefined, rows: [[divisi, [], [], []]] });
  await expect(staves(page)).toHaveCount(2);
  await page.locator('#scoreSplit').click();
  const popup = page.locator('#scoreSplitPopup');
  await expect(popup.locator('.score-restructure-row')).toHaveCount(2);
  await popup.locator('.score-restructure-row[data-voice="3"] input').check();
  await popup.getByRole('button', { name: 'Separar', exact: true }).click();
  await expect(staves(page)).toHaveCount(3);
  await expect(page.locator('#e0-0')).toHaveAttribute('data-voice', '1');
  await expect(page.locator('#l0-0')).toHaveAttribute('data-voice', '3');
  expect(errors).toEqual([]);
});

test('with four staves the split popup says there is no room', async ({ page }) => {
  await open(page, true, { parts: 4, rows: [[divisi, [], [], []]] });
  await page.locator('#scoreSplit').click();
  await expect(page.locator('#scoreSplitPopup')).toContainText('Ya hay cuatro pentagramas');
});

test('without the voices tool, or without Pro, there is no join/split button', async ({ page }) => {
  await asPro(page);
  await open(page, false, { tools: { voices: false } });
  await expect(page.locator('#scoreJoin')).toHaveCount(0);
});

test('free sites do not offer it', async ({ page }) => {
  await open(page, false);
  await expect(page.locator('#scoreJoin')).toHaveCount(0);
});
