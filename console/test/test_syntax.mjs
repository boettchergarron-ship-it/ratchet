// Every console script must parse as an ES module (r10 F1: a line comment swallowed the rest of fmt() in fea.js,
// the browser threw "Unexpected end of input", and `node --check fea.js` passed because a .js file outside a
// "type": "module" package is checked as CommonJS). Run: node test_syntax.mjs
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('../static', new URL('../static/', import.meta.url)));
const tmp = mkdtempSync(join(tmpdir(), 'syntax-'));
let bad = 0;
try {
  for (const f of readdirSync(here).filter((n) => n.endsWith('.js'))) {
    const copy = join(tmp, f.replace(/\.js$/, '.mjs'));
    writeFileSync(copy, readFileSync(join(here, f)));
    const r = spawnSync(process.execPath, ['--check', copy], { encoding: 'utf8' });
    if (r.status !== 0) { bad++; console.error(`FAIL ${f}: ${(r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`); }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
if (bad) { console.error(`${bad} script(s) do not parse as ES modules`); process.exit(1); }
console.log('test_syntax: all console scripts parse as ES modules');
