(async function main() {
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');
const apiData = fs.readFileSync(path.join(__dirname, '..', 'src/api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src/runtime.lua'), 'utf8');
const source = fs.readFileSync('/tmp/luraph_v14_load.lua'), 'utf8');
const lines = [];
const session = await engine.createSession({ apiData, runtime, onOutput: (l, t) => lines.push(`[${l}] ${t}`) });
const t0 = Date.now();
const res = await session.run(source, { compatUnknownMembers: true, networkStub: true, maxSteps: Number(process.env.MAX_STEPS || 400000) });
console.error('run ok:', res.ok, '| ms:', Date.now() - t0);
const iters = lines.filter(l => l.includes('ITER'));
console.error(iters.join('\n'));
const other = lines.filter(l => !l.includes('ITER'));
const errLines = other.filter(l => !l.includes('SETFENV')); console.error(errLines.join('\n'));
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
