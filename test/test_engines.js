/* Multi-engine session smoke test: Lua 5.3 (fengari), Lua 5.1 / 5.4 (wasmoon), Luau (luau-web). */
var fs = require('fs');
var path = require('path');
var RBXEngine = require('../src/engine.js');

var apiData = fs.readFileSync(path.join(__dirname, '..', 'src/api-data.lua'), 'utf8');
var runtime = fs.readFileSync(path.join(__dirname, '..', 'src/runtime.lua'), 'utf8');

var DEMO = [
  'local part = Instance.new("Part")',
  'part.Name = "MagicPart"',
  'part.Anchored = true',
  'part.Position = Vector3.new(0, 10, 0)',
  'part.Parent = workspace',
  'print("name:", part.Name, part.Anchored, part.Position.Y)',
  'local cs = game:GetService("CollectionService")',
  'cs:AddTag(part, "Magic")',
  'print("tagged:", cs:HasTag(part, "Magic"))',
  'local store = game:GetService("DataStoreService"):GetDataStore("Scores")',
  'store:SetAsync("best", { score = 900 })',
  'print("store:", store:GetAsync("best").score)',
  'print("concat:", table.concat({"a","b","c"}, "-"))',
  'print("fmt:", string.format("%d %s", 42, "ok"))',
  'print("gsub:", ("hello"):gsub("l", "L"))',
].join('\n');

var HTTP_DEMO = [
  '__rbx_set_network_mode("stub")',
  'local res = game:GetService("HttpService"):RequestAsync({ Method = "GET", Url = "https://example.com/" })',
  'print("http:", res.StatusCode, res.Success)',
].join('\n');

async function runOne(compiler) {
  var output = [];
  var session = await RBXEngine.createSession({
    compiler: compiler,
    apiData: apiData,
    runtime: runtime,
    onOutput: function (level, text) { output.push(level + '|' + text); },
  });
  if (session.bootError) { console.log('[FAIL] ' + compiler + ' boot: ' + session.bootError); return false; }
  var res = await session.run(DEMO, {});
  console.log('===== ' + compiler + ' =====');
  output.forEach(function (l) { console.log('  ' + l); });
  console.log('  run ok:', res.ok, res.error || '');
  var httpOut = [];
  var session2 = await RBXEngine.createSession({
    compiler: compiler, apiData: apiData, runtime: runtime,
    onOutput: function (level, text) { httpOut.push(level + '|' + text); },
  });
  var res2 = await session2.run(HTTP_DEMO, { networkStub: true });
  console.log('  http ok:', res2.ok, res2.error || '', '| http output:', JSON.stringify(httpOut));
  session.close();
  session2.close();
  var required = ['name: MagicPart', 'tagged: true', 'store: 900', 'concat: a-b-c', 'fmt: 42 ok', 'gsub: heLLo'];
  output = output.map(function (l) { return l.replace(/\t/g, ' '); });
  var joined = output.join('\n');
  var missing = required.filter(function (r) { return joined.indexOf(r) === -1; });
  if (missing.length) { console.log('  MISSING:', JSON.stringify(missing)); return false; }
  if (!res.ok || !res2.ok) return false;
  console.log('  PASS');
  return true;
}

(async function () {
  var compilers = ['lua53', 'lua51', 'lua54', 'luau'];
  var results = {};
  for (var i = 0; i < compilers.length; i++) {
    try { results[compilers[i]] = await runOne(compilers[i]); }
    catch (e) { console.error('[FATAL] ' + compilers[i], e); results[compilers[i]] = false; }
  }
  console.log('\n===== SUMMARY =====');
  var allOk = true;
  for (var k in results) { console.log('  ' + k + ': ' + (results[k] ? 'PASS' : 'FAIL')); allOk = allOk && results[k]; }
  process.exit(allOk ? 0 : 1);
})();
