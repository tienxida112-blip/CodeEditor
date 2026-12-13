// Multi-engine LPH sample runner: COMPILER=lua53|lua51|lua54|luau MAX_STEPS=10000 NETWORK=stub node test_sample.js <file>
var fs = require('fs');
var path = require('path');
var engine = require('../src/engine.js');

(async function () {
  var apiData = fs.readFileSync(path.join(__dirname, '..', 'src', 'api-data.lua'), 'utf8');
  var runtime = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime.lua'), 'utf8');
  var maxSteps = Number(process.env.MAX_STEPS || 4000);
  var compiler = process.env.COMPILER || 'lua53';
  var file = process.argv[2];
  var source = fs.readFileSync(file, 'utf8');
  console.log('sample:', file, '| bytes:', source.length, '| compiler:', compiler);

  var lines = [];
  var session = await engine.createSession({
    compiler: compiler, apiData, runtime,
    onOutput: function (level, text) { lines.push('[' + level + '] ' + text); },
  });
  console.log('boot ok:', session.ready, session.bootError || '');
  if (!session.ready) process.exit(1);

  var t0 = Date.now();
  var res = await session.run(source, { compatUnknownMembers: true, networkStub: process.env.NETWORK === 'stub', networkReal: process.env.NETWORK === 'real', maxSteps: maxSteps });
  var ms = Date.now() - t0;
  console.log('run ok:', res.ok, '| ms:', ms);
  if (res.error) console.log('error:', String(res.error).slice(0, 400));
  console.log('---- output (%d lines) ----', lines.length);
  console.log(lines.slice(0, 40).join('\n'));
  if (lines.length > 40) console.log('... (%d more lines)', lines.length - 40);
  session.close();
  process.exit(0);
})().catch(function (e) { console.error('FATAL', e); process.exit(1); });
