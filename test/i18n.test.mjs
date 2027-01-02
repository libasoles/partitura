// Un texto que falta en un idioma se vería como «undefined»: todos los catálogos tienen las claves del inglés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalog = (locale) => JSON.parse(readFileSync(new URL(`../src/i18n/${locale}.json`, import.meta.url), 'utf8'));
const keys = (value, path = '') => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.entries(value).flatMap(([key, child]) => keys(child, `${path}/${key}`)) : [path]);

const expected = keys(catalog('en'));
for (const locale of ['es', 'pt', 'fr']) {
  test(`${locale}: no falta ningún texto`, () => {
    const own = new Set(keys(catalog(locale)));
    assert.deepEqual(expected.filter((key) => !own.has(key)), []);
  });
}
