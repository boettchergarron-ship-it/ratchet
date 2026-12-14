// Update banner: version compare and banner markup
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isNewer, bannerHTML } from '../static/version.js';

assert.equal(isNewer('1.2.0', '1.3.0'), true);
assert.equal(isNewer('1.2.0', '1.2.0'), false);
assert.equal(isNewer('1.3.0', '1.2.0'), false);
assert.equal(isNewer('1.9.0', '1.10.0'), true);   // numeric, not text, compare
assert.equal(isNewer('v1.2.0', '1.2.1'), true);
assert.equal(isNewer('1.2.0', 'v1.2.1-rc1'), true);
assert.equal(isNewer('1.2', '1.2.1'), true);
assert.equal(isNewer('1.2.0', null), false);       // offline: latest is null
assert.equal(isNewer('1.2.0', 'garbage'), false);
assert.equal(isNewer(null, '1.0.0'), false);

assert.equal(bannerHTML({ version: '1.2.0', latest: null }), '');
assert.equal(bannerHTML({ version: '1.2.0', latest: '1.2.0' }), '');
assert.equal(bannerHTML(null), '');
const h = bannerHTML({ version: '1.2.0', latest: '1.3.0' });
assert.match(h, /Update available/);
assert.match(h, /1\.3\.0/); assert.match(h, /1\.2\.0/);
assert.match(h, /id="ub-x"/);

const here = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');
assert.match(here('index.html'), /src="version\.js"/);
assert.match(here('part.html'), /src="version\.js"/);
console.log('ok test_update_banner');
