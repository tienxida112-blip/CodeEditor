// Generates api-data.lua from api-dump.min.json
const fs = require('fs');
const path = require('path');
const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'api-dump.min.json'), 'utf8'));
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r]/g, ' ');
let out = [];
out.push('-- Generated from the public Roblox API dump. Do not edit by hand.');
out.push('return {');
out.push('classes = {');
for (const c of d.Classes) {
  const props = c.props.map(p => `{"${esc(p[0])}","${esc(p[1])}","${esc(p[2])}",${p[3]||0},${p[4]||0}}`).join(',');
  const funcs = c.funcs.map(f => `["${esc(f[0])}"]=${f[1]?2:1}`).join(',');
  const events = c.events.map(e => `"${esc(e)}"`).join(',');
  out.push(`["${esc(c.n)}"]={s=${c.sc ? '"'+esc(c.sc)+'"' : 'nil'},p={${props}},f={${funcs}},e={${events}}},`);
}
out.push('},');
out.push('enums = {');
for (const e of d.Enums) {
  const items = e.it.map(i => `{"${esc(i[0])}",${i[1]}}`).join(',');
  out.push(`{"${esc(e.n)}",{${items}}},`);
}
out.push('},');
out.push('}');
fs.writeFileSync(__dirname + '/../src/api-data.lua', out.join('\n'));
console.log('classes:', d.Classes.length, 'enums:', d.Enums.length);
