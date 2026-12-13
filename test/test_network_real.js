// real network (opt-in): Luau script -> emulator -> __js_http_request -> curl -> local HTTP server.
// No external traffic — 127.0.0.1 only. Verifies the synchronous real-network bridge end to end.
const fs = require('fs');
const path = require('path');
const http = require('http');
global.fengari = require('fengari');
const engine = require('../src/engine.js');
const apiData = fs.readFileSync(path.join(__dirname, '..', 'src/api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src/runtime.lua'), 'utf8');

const BIN = Buffer.from([0, 1, 2, 250, 255, 7, 254, 128, 0, 99]);
const cp = require('child_process');
const srv = cp.spawn(process.execPath, [__dirname + '/test_net_server.js'], { stdio: ['ignore', 'pipe', 'inherit'] });
let portLine = '';
srv.stdout.on('data', (d) => {
  portLine += d;
  const m = portLine.match(/PORT=(\d+)/);
  if (m) run(Number(m[1])).catch(function (e) { console.error(e); srv.kill(); process.exit(1); });
});
async function run(port) {
  const script = `
local httpSvc = game:GetService('HttpService')
local body = httpSvc:GetAsync('http://127.0.0.1:${port}/payload')
print('getasync body:', tostring(body))
local bin = httpSvc:GetAsync('http://127.0.0.1:${port}/binary')
print('binary bytes:', #bin)
local resp = httpSvc:RequestAsync({ Url = 'http://127.0.0.1:${port}/echo', Method = 'POST', Body = 'luau-says-hi', Headers = { ['Content-Type'] = 'text/plain' } })
print('echo status:', resp.StatusCode, 'body:', tostring(resp.Body))
local r = game:HttpGet('http://127.0.0.1:${port}/payload')
print('legacy httpget:', tostring(r))
local ok, err = pcall(function() return httpSvc:GetAsync('http://127.0.0.1:${port}/status/418') end)
print('418 raises:', not ok, tostring(err):sub(1, 40))
`;
  const lines = [];
  const s = await engine.createSession({ apiData, runtime, onOutput: (l, t) => lines.push(`[${l}] ${t}`) });
  const t0 = Date.now();
  const res = await s.run(script, { compatUnknownMembers: true, networkReal: true });
  console.log('run ok:', res.ok, '| ms:', Date.now() - t0);
  console.log(lines.join('\n'));
  srv.kill();
  process.exit(0);
}
srv.on('exit', (c) => { if (c !== null && c !== 0) { console.error('server exited', c); process.exit(1); } });
