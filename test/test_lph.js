(async function main() {
// LPH sample runner — executes an obfuscated sample inside the emulated environment.
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');

const apiData = fs.readFileSync(path.join(__dirname, '..', 'src', 'api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime.lua'), 'utf8');
// bigger instruction budget for obfuscated VMs: MAX_STEPS hooks * 2500 instr
const maxSteps = Number(process.env.MAX_STEPS || 4000); // default 10M instructions

const file = process.argv[2];
const trace = process.argv.includes('--trace');
let source = fs.readFileSync(file, 'utf8');
if (trace) {
  source = 'local ok, err = xpcall(function(...)\n' + source + '\nend, function(e) return tostring(e) .. "\n" .. debug.traceback("", 2) end)\nif not ok then error(err, 0) end';
}
console.log('sample:', file, '| bytes:', source.length, '| trace:', trace);

const lines = [];
const session = await engine.createSession({
  apiData, runtime,
  onOutput: (level, text) => lines.push(`[${level}] ${text}`),
});
console.log('boot ok:', session.ready, session.bootError || '');

const t0 = Date.now();
const res = await session.run(source, { compatUnknownMembers: process.env.COMPAT !== '0', debugAccess: process.env.DEBUG_ACCESS === '1', networkStub: process.env.NETWORK === 'stub' || process.env.NETWORK_STUB === '1', networkReal: process.env.NETWORK === 'real', maxSteps, callTrace: process.env.CALLTRACE === '1', setfenvDump: process.env.SETFENV_DUMP === '1', pcallLog: process.env.PCALL_LOG === '1' });
const ms = Date.now() - t0;
console.log('run ok:', res.ok, '| ms:', ms);
if (res.error) console.log('error:FULL>>>', JSON.stringify(res.error), '<<<');
console.log('---- output (%d lines) ----', lines.length);
console.log(lines.slice(0, 60).join('\n'));
if (lines.length > 60) console.log('... (%d more lines)', lines.length - 60);
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
