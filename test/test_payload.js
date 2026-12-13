/* Verify the built payload (dist/payload.js = minified Lua) boots and runs
 * on every engine backend, exactly as the browser receives it. */
const fs = require('fs');
const path = require('path');

const payloadPath = path.join(__dirname, '..', 'dist', 'payload.js');
if (!fs.existsSync(payloadPath)) {
  console.error('dist/payload.js not found — run: node build.js');
  process.exit(1);
}

const sandbox = {};
new Function('window', fs.readFileSync(payloadPath, 'utf8'))(sandbox);
if (!sandbox.RUNTIME_LUA || !sandbox.API_DATA_LUA) {
  console.error('payload.js did not define RUNTIME_LUA / API_DATA_LUA');
  process.exit(1);
}
console.log('payload loaded:', sandbox.RUNTIME_LUA.length, 'runtime bytes,', sandbox.API_DATA_LUA.length, 'api-data bytes');

global.fengari = require('fengari');
const engine = require('../src/engine.js');

const COMPILERS = [
  ['lua51', 'wasmoon 5.1'],
  ['lua52', 'omnilua 5.2'],
  ['lua53', 'fengari 5.3'],
  ['lua54', 'wasmoon 5.4'],
  ['luau', 'luau-web'],
];

(async () => {
  let failures = 0;
  for (const [compiler, label] of COMPILERS) {
    const out = [];
    try {
      const session = await engine.createSession({
        compiler,
        apiData: sandbox.API_DATA_LUA,
        runtime: sandbox.RUNTIME_LUA,
        onOutput: (level, text) => out.push(level + ': ' + text),
        wallTimeoutMs: 30000,
      });
      if (!session.ready) {
        console.error('FAIL', label, 'boot:', session.bootError);
        failures++;
        continue;
      }
      const res = await session.run('local function fib(n) if n < 2 then return n end return fib(n-1)+fib(n-2) end\nprint("fib(12) =", fib(12))', {});
      await new Promise(r => setTimeout(r, 200));
      const printed = out.filter(l => l.startsWith('print:')).join('\n');
      const ok = res.ok && printed.includes('144');
      console.log((ok ? 'PASS' : 'FAIL'), label, ok ? '' : ('run=' + JSON.stringify(res) + ' out=' + JSON.stringify(out)));
      if (!ok) failures++;
      session.close();
    } catch (e) {
      console.error('FAIL', label, (e && e.message) || e);
      failures++;
    }
  }
  process.exit(failures ? 1 : 0);
})();
