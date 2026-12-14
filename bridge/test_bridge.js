// Bridge test: node test_bridge.js   (no framework; asserts; SOLIDWORKS part is skipped with a reason if it cannot be driven)
'use strict';
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SAMPLE = path.join(__dirname, '..', '..', 'parts', 'cooling-jacket', 'cad', 'b2-r6.SLDPRT');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
const copy = path.join(tmpDir, 'bridgetest.SLDPRT');

// local stand-in for the FEA server: records PUT bodies
const puts = [];
const hits = { other: 0 };
const fea = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT' && req.url.startsWith('/u/')) { puts.push({ url: req.url, body: Buffer.concat(chunks) }); res.end(JSON.stringify({ ok: true, message: 'uploaded' })); }
    else { hits.other++; res.statusCode = 404; res.end('{}'); }
  });
});

// ---- minimal MCP client over stdio
function client(env) {
  const p = spawn('node', [path.join(__dirname, 'server.js')], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map(); let n = 0, buf = '';
  p.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); waiting.get(m.id)?.(m); }
  });
  const call = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args) => { const r = (await call('tools/call', { name, arguments: args })).result; return { ...r, text: r.content[0].text, json: () => JSON.parse(r.content[0].text) }; };
  return { call, tool, notify: (method) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'), close: () => p.kill() };
}

// ---- drive SOLIDWORKS directly (test setup only): open a temp copy, close it again
const SWHELP = `param($Action,$Path)
$BF=[Reflection.BindingFlags]
function C($o,$m,$a=@()){[System.__ComObject].InvokeMember($m,$BF::InvokeMethod -bor $BF::GetProperty,$null,$o,$a)}
function S($o,$m,$v){[void][System.__ComObject].InvokeMember($m,$BF::SetProperty,$null,$o,@($v))}
try{$sw=[Runtime.InteropServices.Marshal]::GetActiveObject('SldWorks.Application')}catch{
  $sw=New-Object -ComObject SldWorks.Application
  S $sw 'Visible' $true   # only a visible instance registers itself so the bridge can attach
  for($i=0;$i -lt 60;$i++){ try{[Runtime.InteropServices.Marshal]::GetActiveObject('SldWorks.Application')|Out-Null;break}catch{Start-Sleep 2} }
}
if($Action -eq 'open'){ $d=C $sw 'OpenDoc' @($Path,1); if(-not $d){throw 'OpenDoc returned null'}; Write-Output (C $d 'GetTitle') }
if($Action -eq 'close'){ [void](C $sw 'CloseDoc' @($Path)) }`;
const swHelp = (action, arg) => {
  const f = path.join(tmpDir, 'swhelp.ps1'); fs.writeFileSync(f, SWHELP);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f, action, arg], { encoding: 'utf8', timeout: 600000 });
  if (r.status !== 0 || r.error) throw new Error((r.stderr || r.stdout || String(r.error)).trim());
  return r.stdout.trim();
};

(async () => {
  await new Promise((r) => fea.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fea.address().port}`;
  const c = client({ FEA_SERVER_URL: base });
  let failed = false;
  try {
    // protocol
    const init = (await c.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })).result;
    assert.equal(init.serverInfo.name, 'cad-bridge'); assert.match(init.instructions, /create_upload/);
    c.notify('notifications/initialized');
    const tools = (await c.call('tools/list', {})).result.tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ['export_active_part', 'get_active_part', 'list_dimensions', 'set_dimension']);
    assert.ok((await c.call('ping', {})).result);
    assert.equal((await c.call('nope', {})).error.code, -32601);
    assert.equal((await c.call('tools/call', { name: 'nope', arguments: {} })).error.code, -32602);
    console.log('PASS initialize, tools/list, ping, errors');

    // regression: a non-object JSON line (null) used to crash the bridge; it must get an error reply and the bridge must stay up
    const raw = spawnSync('node', [path.join(__dirname, 'server.js')], { input: 'null\n5\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n', encoding: 'utf8', timeout: 20000 });
    assert.equal(raw.status, 0, raw.stderr);
    assert.match(raw.stdout, /"code":-32600/); assert.match(raw.stdout, /"id":7,"result":\{\}/);
    console.log('PASS non-object JSON lines get Invalid Request and the bridge stays up');

    // upload target check (must refuse without any request and before SOLIDWORKS is even asked)
    for (const bad of ['https://evil.example.org/u/x', 'http://evil.example.org/u/x', 'not a url']) {
      const r = await c.tool('export_active_part', { put_url: bad });
      assert.equal(r.isError, true, bad); assert.match(r.text, /Refused|not a valid/, bad);
    }
    console.log('PASS disallowed hosts refused');
    const other = client({ FEA_SERVER_URL: 'https://mcp.example.com' });
    const r0 = await other.tool('export_active_part', { put_url: `${base}/u/abc` });
    assert.match(r0.text, /Refused/); assert.equal(puts.length, 0); assert.equal(hits.other, 0); other.close();
    console.log('PASS loopback allowed by default; other origin than FEA_SERVER_URL refused; nothing was contacted');
    const plainHttp = client({ FEA_SERVER_URL: 'http://192.168.1.20:8081' });
    const r1 = await plainHttp.tool('export_active_part', { put_url: 'http://192.168.1.20:8081/u/abc' });
    assert.match(r1.text, /Refused: uploads must use https/); assert.equal(puts.length, 0); plainHttp.close();
    console.log('PASS non-loopback http refused');

    // SOLIDWORKS
    let title;
    try {
      assert.ok(fs.existsSync(SAMPLE), 'sample part missing');
      fs.copyFileSync(SAMPLE, copy);
      title = swHelp('open', copy);
    } catch (e) { console.log(`SKIP SOLIDWORKS checks: cannot drive SOLIDWORKS here (${e.message.split('\n')[0]})`); return; }
    try {
      const info = (await c.tool('get_active_part', {})).json();
      assert.ok(info.mass_kg > 0 && info.bbox_mm, 'info'); console.log(`PASS get_active_part ${info.name} ${info.mass_kg} kg`);

      const up = await c.tool('export_active_part', { put_url: `${base}/u/ticket.abc` });
      assert.ok(!up.isError, up.text);
      assert.equal(puts.length, 1); assert.equal(puts[0].url, '/u/ticket.abc');
      assert.ok(puts[0].body.subarray(0, 64).toString('latin1').includes('ISO-10303-21'));
      assert.equal(up.json().step_bytes, puts[0].body.length);
      assert.equal(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('cad-bridge-')).length, 0, 'temp STEP left behind');
      console.log(`PASS export_active_part uploaded ${puts[0].body.length} bytes starting ISO-10303-21`);

      const dims = (await c.tool('list_dimensions', {})).json().dimensions;
      assert.ok(dims.length > 0 && dims.every((d) => typeof d.value === 'number' && d.name.includes('@')));
      const d = dims.find((x) => x.unit === 'mm' && !x.driven && x.value > 1);
      assert.ok(d, 'no settable mm dimension');
      console.log(`PASS list_dimensions ${dims.length} dimensions, e.g. ${d.name} = ${d.value} mm`);

      const nv = Math.round((d.value + 0.5) * 1000) / 1000;
      assert.equal((await c.tool('set_dimension', { name: d.name, value: -1 })).isError, true);
      assert.equal((await c.tool('set_dimension', { name: 'D9@NoSuch', value: 5 })).isError, true);
      const s = await c.tool('set_dimension', { name: d.name, value: nv });
      assert.ok(!s.isError, s.text);
      const sj = s.json(); assert.equal(sj.old, d.value); assert.equal(sj.new, nv); assert.equal(sj.saved, false);
      const after = (await c.tool('list_dimensions', {})).json().dimensions.find((x) => x.name === d.name);
      assert.equal(after.value, nv);
      assert.equal(fs.statSync(copy).size, fs.statSync(SAMPLE).size, 'file on disk must be untouched');
      console.log(`PASS set_dimension ${d.name} ${d.value} -> ${nv} mm (rebuilt=${sj.rebuilt}, errors=${sj.rebuild_errors.length}), file unsaved`);
    } finally { try { swHelp('close', title); } catch (e) { console.log('note: could not close test document:', e.message); } }
  } catch (e) { failed = true; console.log('FAIL', e.stack); }
  finally { c.close(); fea.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); if (failed) process.exitCode = 1; }
})();
