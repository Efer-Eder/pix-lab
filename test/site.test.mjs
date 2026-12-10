import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(html|js|css|md|svg)$/.test(f)) files.push(p);
  }
};
walk(join(root, 'site'));
walk(join(root, 'docs'));
files.push(join(root, 'README.md'));

test('sem travessão e sem emoji no site e nos docs', () => {
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!/[\u2013\u2014]/.test(s), `travessão em ${f}`);
    assert.ok(!/\p{Extended_Pictographic}/u.test(s), `emoji em ${f}`);
  }
});

test('página sem style inline (a CSP não deixa) e com CSP', () => {
  const html = readFileSync(join(root, 'site', 'index.html'), 'utf8');
  assert.ok(!/\sstyle="/.test(html));
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /\/ponto\.js\?v=\d+/);
});

test('o código do app não põe dados na URL nem no armazenamento', () => {
  const js = readFileSync(join(root, 'site', 'js', 'app.js'), 'utf8');
  assert.ok(!/localStorage|sessionStorage|history\.(push|replace)State|location\.(hash|search)\s*=/.test(js));
});
