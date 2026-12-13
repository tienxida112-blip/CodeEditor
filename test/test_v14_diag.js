(async function main() {
// Diagnostic: sample the hot function every 250 hooks to find the v14 loop.
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');

const apiData = fs.readFileSync(path.join(__dirname, '..', 'src', 'api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime.lua'), 'utf8');
const anchor = "    count = count + 1\n    if count > max_steps then";
if (!runtime.includes(anchor)) { console.error('anchor not found'); process.exit(1); }
const runtimeForDiag = runtime.replace(anchor,
`    count = count + 1
    if count % 250 == 0 then
      local parts = {}
      for lvl = 1, 4 do
        local ok, info = pcall(debug.getinfo, lvl, 'nSl')
        if ok and info then parts[#parts + 1] = string.format('L%d=%s@%s:%s', lvl, tostring(info.name), tostring(info.source):sub(1, 12), tostring(info.currentline)) else parts[#parts + 1] = 'L' .. lvl .. '=?' end
      end
      __js_warn('HOT ' .. table.concat(parts, ' | '))
    end
    if count > max_steps then`);

const source = fs.readFileSync(path.join(__dirname, '..', 'test-samples/luraph_v14_7f291437.lua'), 'utf8');
const lines = [];
const session = await engine.createSession({
  apiData, runtime: runtimeForDiag,
  onOutput: (level, text) => lines.push(`[${level}] ${text}`),
});
console.error('boot ok:', session.ready, session.bootError || '');
const t0 = Date.now();
const res = await session.run(source, { compatUnknownMembers: true, networkStub: true, maxSteps: Number(process.env.MAX_STEPS || 6000) });
console.error('run ok:', res.ok, '| ms:', Date.now() - t0);
const hist = {};
for (const l of lines) {
  const m = l.match(/^\[warn\] HOT (.+)$/);
  if (m) hist[m[1]] = (hist[m[1]] || 0) + 1;
}
const sorted = Object.entries(hist).sort((a, b) => b[1] - a[1]);
console.error('---- hot samples (mod 250 hooks), total', sorted.reduce((s, e) => s + e[1], 0));
for (const [name, n] of sorted) console.error(String(n).padStart(6), name);
console.error('---- error line ----');
for (const l of lines) if (!l.startsWith('[warn] HOT')) console.error(l);
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
