// Unit tests for the Luau->Lua 5.3 preprocessor (run in Node, asserts on fengari output).
const assert = require('assert');
const { preprocessLuau } = require('../src/luau.js');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

function compile(name, src) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const buf = to_luastring(src);
  const ok = lauxlib.luaL_loadbuffer(L, buf, buf.length, to_luastring(name));
  return { L, ok };
}
function runPre(name, src) {
  const out = preprocessLuau(src);
  const { L, ok } = compile(name, out);
  if (ok) { console.log('COMPILE FAIL [%s]:', name, to_jsstring(lua.lua_tolstring(L, -1))); console.log('---preprocessed---\n' + out); return { ok: false }; }
  const prc = lua.lua_pcall(L, 0, 0, 0);
  if (prc) { console.log('RUN FAIL [%s]:', name, to_jsstring(lua.lua_tolstring(L, -1))); console.log('---preprocessed---\n' + out); return { ok: false }; }
  console.log('OK [%s]', name);
  return { ok: true, out };
}
const cases = [
  ['binary literal', 'print(0b10110)', '22'],
  ['binary with underscores', 'print(0b1011_0001)', '177'],
  ['hex with underscores', 'print(0xDEAD_BEEF)', to_jsstring || String(0xDEADBEEF) /* 3735928559 */],
  ['decimal with underscores', 'print(1_000_000 + 1)', '1000001'],
  ['float with underscores', 'print(1_000.5_25)', '1000.525'],
  ['hex float exponent', 'print(0x1p4)', '16'],
  ['continue basic', 'for i=1,6 do if i % 2 == 0 then continue end print("i", i) end print("done")'],
  ['continue nested if', 'for i=1,4 do if i > 2 then if i == 3 then continue end end print("i", i) end print("done")'],
  ['continue repeat', 'local i = 0 repeat i = i + 1 if i == 2 then continue end print("i", i) until i >= 3 print("done")'],
  ['continue while', 'local i = 0 while i < 4 do i = i + 1 if i == 2 then continue end print("i", i) end print("done")'],
  ['continue with locals', 'for i=1,4 do local x = i * 10 if i == 2 then continue end local y = x + 1 print("y", y) end print("done")'],
  ['string untouched: 0b101', 'print("0b101", "1_000", "continue")'],
  ['comment untouched', '-- 0b101 continue\nprint("ok")'],
  ['long string untouched', 'local s = [[0b101 continue 1_000]] print(s)'],
  ['long comment untouched', '--[[ 0b101 continue ]] print("ok")'],
  ['goto native passthrough', 'for i=1,2 do if i == 1 then goto done end end ::done:: print("done")'],
  ['mixed numbers', 'print(10, 0x10, 0b10000, 1_0, .5, 5., 1e2, 0.1e+2)'],
  ['number dot-concat', 'print(1 .. 2)'],
];
let pass = 0, fail = 0;
for (const [name, src] of cases) {
  const r = runPre(name, src);
  if (r.ok) pass++; else fail++;
}
console.log('\npreprocessor tests: %d passed, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
