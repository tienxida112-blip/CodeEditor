#!/usr/bin/env node
/*
 * Build Luau Workbench into dist/ — fully static, no network needed at runtime.
 *
 * dist/ layout (GitHub Pages project-subpath safe; every asset ref is relative):
 *   index.html            -> redirects to ./home/
 *   404.html              -> styled fallback, redirects to ./home/ (JS + link)
 *   home/index.html       -> landing page (src/home.html, self-contained)
 *   editor/index.html     -> the editor (default mode = Roblox/Luau workspace)
 *   editor/<mode>/        -> the editor deep-linked to a mode
 *     modes: roblox luau lua51 lua52 lua53 lua54 js json python
 *   *.js / *.css / *.wasm -> shared static assets (minified where safe)
 *
 * Minification: esbuild handles JS/CSS; payload Lua sources go through luaMinify()
 * (comment strip + indent/blank-line collapse that is string-literal aware).
 */
var fs = require('fs');
var path = require('path');

var ROOT = __dirname;
var DIST = path.join(ROOT, 'dist');
var esbuild;
try { esbuild = require('esbuild'); } catch (e) { console.error('esbuild is required — run: npm install'); process.exit(1); }

var browserExternals = ['node:module', 'node:fs', 'node:path', 'node:url', 'node:worker_threads', 'node:crypto', 'module', 'url', 'fs', 'path', 'crypto', 'worker_threads'];

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function copy(src, dest) {
  fs.copyFileSync(path.join(ROOT, src), path.join(DIST, dest));
  console.log('copy   ', dest, fs.statSync(path.join(DIST, dest)).size, 'bytes');
}
function minifyJsFile(src, dest) {
  var code = read(src);
  var out = esbuild.transformSync(code, { loader: 'js', minify: true, target: 'es2018' });
  fs.writeFileSync(path.join(DIST, dest), out.code);
  console.log('minify ', dest, out.code.length, 'bytes');
}
function minifyCss(css) {
  return esbuild.transformSync(css, { loader: 'css', minify: true }).code;
}
function bundle(entry, outfile, format) {
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, format: format, platform: 'browser', minify: true,
    external: browserExternals, logLevel: 'warning',
    outfile: path.join(DIST, outfile),
  });
  console.log('bundle ', outfile, fs.statSync(path.join(DIST, outfile)).size, 'bytes');
}

/* ---------- Lua source minifier -------------------------------------------
 * String-literal aware: quoted strings and [==[ long strings are copied
 * verbatim; -- line comments and --[==[ long comments are dropped; leading
 * indentation and blank lines are removed; runs of spaces/tabs collapse to one.
 * Newlines are preserved so implicit statement termination keeps working. */
function luaMinify(src) {
  var res = [];
  var i = 0, n = src.length;
  var codeSpacePending = false;   // saw space/tab in code mode
  var lineHasContent = false;     // controls leading-indent drop
  while (i < n) {
    var c = src[i];
    // line comment or long comment
    if (c === '-' && src[i + 1] === '-') {
      var m = /^--\[(=*)\[/.exec(src.slice(i, Math.min(n, i + 2 + 60)));
      if (m) {
        var close = ']' + m[1] + ']';
        var end = src.indexOf(close, i + m[0].length);
        i = end === -1 ? n : end + close.length;
        continue;
      }
      var nl = src.indexOf('\n', i);
      i = nl === -1 ? n : nl;
      continue;
    }
    // long string literal
    if (c === '[') {
      var m2 = /^\[(=*)\[/.exec(src.slice(i, Math.min(n, i + 2 + 60)));
      if (m2) {
        if (codeSpacePending && lineHasContent) res.push(' ');
        codeSpacePending = false; lineHasContent = true;
        var close2 = ']' + m2[1] + ']';
        var end2 = src.indexOf(close2, i + m2[0].length);
        var stop = end2 === -1 ? n : end2 + close2.length;
        res.push(src.slice(i, stop));
        i = stop;
        continue;
      }
    }
    // quoted string literal
    if (c === '"' || c === "'") {
      if (codeSpacePending && lineHasContent) res.push(' ');
      codeSpacePending = false; lineHasContent = true;
      var j = i + 1;
      while (j < n) {
        var cj = src[j];
        if (cj === '\\') { j += 2; continue; }
        if (cj === c || cj === '\n') { j += 1; break; }
        j++;
      }
      res.push(src.slice(i, j));
      i = j;
      continue;
    }
    if (c === '\n') {
      res.push('\n');
      i++;
      codeSpacePending = false;
      lineHasContent = false;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
      codeSpacePending = true;
      i++;
      continue;
    }
    if (codeSpacePending && lineHasContent) res.push(' ');
    codeSpacePending = false;
    lineHasContent = true;
    res.push(c);
    i++;
  }
  // collapse 3+ consecutive newlines, trim trailing spaces on lines, drop blank-only lines
  var text = res.join('');
  var lines = text.split('\n').map(function (l) { return l.replace(/ +$/g, ''); });
  var out = [];
  var blankRun = 0;
  for (var k = 0; k < lines.length; k++) {
    var l2 = lines[k];
    if (l2 === '') { blankRun++; if (blankRun > 1) continue; } else { blankRun = 0; }
    out.push(l2);
  }
  return out.join('\n');
}

/* ---------- prepare dist/ -------------------------------------------------- */
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// 1. third-party bundles, copied as-is
copy('fengari.bundle.js', 'fengari.bundle.js');
copy('node_modules/skulpt/dist/skulpt.min.js', 'skulpt.min.js');
copy('node_modules/skulpt/dist/skulpt-stdlib.js', 'skulpt-stdlib.js');

// 1b. engine bundles (minified) built from local node_modules
bundle('src/wasmoon51-entry.js', 'wasmoon51.js', 'iife');
bundle('src/wasmoon54-entry.js', 'wasmoon54.js', 'iife');
bundle('src/luau-entry.js', 'luau-web.js', 'esm');
bundle('src/omnilua-entry.js', 'omnilua.js', 'esm');
// .wasm binaries travel with the page (relative paths — project Pages subpath safe)
copy('node_modules/wasmoon/dist/glue.wasm', 'glue.wasm');
copy('node_modules/wasmoon-lua5.1/dist/liblua5.1.wasm', 'liblua5.1.wasm');
copy('node_modules/omnilua/dist/lua_wasm.wasm', 'lua_wasm.wasm');

// 2. payload.js — Lua sources, minified, embedded as JS strings
var runtimeLua = luaMinify(read('src/runtime.lua'));
var apiDataLua = luaMinify(read('src/api-data.lua'));
console.log('luaMinify runtime.lua', read('src/runtime.lua').length, '->', runtimeLua.length);
console.log('luaMinify api-data.lua', read('src/api-data.lua').length, '->', apiDataLua.length);
var payload = 'window.RUNTIME_LUA=' + JSON.stringify(runtimeLua) + ';\nwindow.API_DATA_LUA=' + JSON.stringify(apiDataLua) + ';\n';
fs.writeFileSync(path.join(DIST, 'payload.js'), payload);
console.log('payload.js', payload.length, 'bytes');

// 3. api-dump.js — projection for the sidebar browser (already minified JSON)
var apiDump = read('tools/api-dump.min.json');
fs.writeFileSync(path.join(DIST, 'api-dump.js'), 'window.API_DUMP=' + apiDump.trim() + ';\n');
console.log('api-dump.js', fs.statSync(path.join(DIST, 'api-dump.js')).size, 'bytes');

// 4. app sources, minified (keep global names — files set window globals)
minifyJsFile('src/luau.js', 'luau.js');
minifyJsFile('src/engine.js', 'engine.js');
minifyJsFile('src/diagnostics.js', 'diagnostics.js');
minifyJsFile('src/highlighter.js', 'highlighter.js');
minifyJsFile('src/app.js', 'app.js');
// app stylesheet is inlined into the HTML routes at build time (self-contained pages —
// stylesheet delivery can never take the UI down)
var minAppCss = minifyCss(read('src/style.css'));
console.log('inline css', minAppCss.length, 'bytes');

// 5. routes -------------------------------------------------------------------
var editorTemplate = read('index.html');
var headAnchor = '<head>\n';
if (editorTemplate.indexOf(headAnchor) !== 0) {
  // template must start with <!DOCTYPE html>\n<html...>\n<head>\n
  var hi = editorTemplate.indexOf(headAnchor);
  if (hi === -1) { console.error('editor template: <head> anchor not found'); process.exit(1); }
}
var STYLE_LINK = '<link rel="stylesheet" href="style.css">';
if (editorTemplate.indexOf(STYLE_LINK) === -1) {
  console.error('editor template: stylesheet link not found'); process.exit(1);
}
var editorTemplateInlined = editorTemplate.replace(STYLE_LINK, function () {
  return '<style>\n' + minAppCss + '\n</style>';
});
function editorHtml(depth, bootMode) {
  var base = new Array(depth + 1).join('../'); // depth 1 -> '../', depth 2 -> '../../'
  var inject = '<head>\n<base href="' + base + '">\n' +
    (bootMode ? '<script>window.__BOOT_MODE=' + JSON.stringify(bootMode) + ';</script>\n' : '');
  return editorTemplateInlined.replace(headAnchor, inject);
}
function writeRoute(dir, html) {
  var full = path.join(DIST, dir);
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(path.join(full, 'index.html'), html);
  console.log('route  ', '/' + dir + '/', html.length, 'bytes');
}
// home (landing page, self-contained)
fs.mkdirSync(path.join(DIST, 'home'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'src/home.html'), path.join(DIST, 'home', 'index.html'));
console.log('route  /home/', fs.statSync(path.join(DIST, 'home', 'index.html')).size, 'bytes');

// editor root — default workspace
writeRoute('editor', editorHtml(1, null));
// deep-linked modes
['roblox', 'luau', 'lua51', 'lua52', 'lua53', 'lua54', 'js', 'json', 'python'].forEach(function (mode) {
  writeRoute(path.join('editor', mode), editorHtml(2, mode));
});

// root redirect -> ./home/ (relative — project-subpath safe)
var redirect = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
  '<title>Luau Workbench</title>\n' +
  '<meta http-equiv="refresh" content="0; url=./home/">\n' +
  '<link rel="canonical" href="./home/">\n' +
  '<script>location.replace("./home/");</script>\n' +
  '</head>\n<body>\n<p>Redirecting to <a href="./home/">Luau Workbench</a>…</p>\n</body>\n</html>\n';
fs.writeFileSync(path.join(DIST, 'index.html'), redirect);
console.log('route  / (redirect -> home/)', redirect.length, 'bytes');

// styled 404 (GitHub Pages serves this for unknown paths)
var notFound = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
  '<title>404 — Luau Workbench</title>\n' +
  '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 100 100\'%3E%3Crect x=\'8\' y=\'8\' width=\'84\' height=\'84\' rx=\'18\' fill=\'%2300a2ff\'/%3E%3Ctext x=\'50\' y=\'72\' font-size=\'52\' text-anchor=\'middle\' fill=\'white\' font-family=\'monospace\' font-weight=\'bold\'%3EL%3C/text%3E%3C/svg%3E">\n' +
  '<style>body{background:#0d1220;color:#dde4f3;font-family:-apple-system,\'Segoe UI\',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center}' +
  '.box{max-width:440px;padding:24px}h1{font-size:64px;margin:0 0 4px;background:linear-gradient(120deg,#7dd3fc,#00a2ff,#f5b83d);-webkit-background-clip:text;background-clip:text;color:transparent}' +
  'p{color:#8b98b8}a.btn{display:inline-block;margin-top:18px;padding:12px 22px;border-radius:10px;background:linear-gradient(180deg,#19b0ff,#0088d6);color:#04121d;font-weight:700;text-decoration:none}' +
  '.modes{margin-top:18px;font-size:13px;color:#5d6b8f}.modes a{color:#9db1d8;text-decoration:none;margin:0 6px}.modes a:hover{color:#7dd3fc}</style>\n' +
  '</head>\n<body>\n<div class="box">\n<h1>404</h1>\n<p>That page drifted out of the workspace.</p>\n' +
  '<a class="btn" id="home-link" href="./home/">← Back to Luau Workbench</a>\n' +
  '<div class="modes"><a href="./editor/">Editor</a><a href="./editor/roblox/">Roblox</a><a href="./editor/luau/">Luau</a><a href="./editor/lua52/">Lua 5.2</a><a href="./editor/python/">Python</a></div>\n' +
  '</div>\n' +
  '<script>(function(){var seg=location.pathname.split("/").filter(Boolean);var root=location.protocol+"//"+location.host+(seg.length>1?"/"+seg[0]+"/":"/");' +
  'document.getElementById("home-link").href=root+"home/";' +
  'var links=document.querySelectorAll(".modes a");for(var i=0;i<links.length;i++){var href=links[i].getAttribute("href");links[i].href=root+href.replace(/^\\.\\//,"");}})();</script>\n' +
  '</body>\n</html>\n';
fs.writeFileSync(path.join(DIST, '404.html'), notFound);
console.log('route  /404.html', notFound.length, 'bytes');

console.log('\nBuild complete ->', DIST);
