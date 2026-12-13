/* Luau Workbench — app logic */
(function () {
  'use strict';

  var H = window.Highlighter;
  var LANGS = H.LANGS;
  var LANG_LABEL = {};
  LANGS.forEach(function (l) { LANG_LABEL[l.id] = l.label; });

  // ============================== sample files
  var SAMPLES = [
    {
      name: 'demo_roblox.lua', lang: 'roblox',
      content: [
        '-- Roblox API demo — press Ctrl+Enter (or the Run button)',
        '-- Everything below actually executes in the emulated environment.',
        '',
        'local part = Instance.new("Part")',
        'part.Name = "MagicPart"',
        'part.Anchored = true',
        'part.BrickColor = BrickColor.new("Bright blue")',
        'part.Position = Vector3.new(0, 10, 0)',
        'part.Parent = workspace',
        '',
        'workspace.ChildAdded:Connect(function(child)',
        '  print("child added:", child.Name)',
        'end)',
        '',
        '-- attributes + tags',
        'part:SetAttribute("Level", 3)',
        'local cs = game:GetService("CollectionService")',
        'cs:AddTag(part, "Magic")',
        'print("attribute:", part:GetAttribute("Level"), "| tagged:", cs:HasTag(part, "Magic"))',
        '',
        '-- tween service (completes instantly in the emulator)',
        'local tween = game:GetService("TweenService"):Create(',
        '  part,',
        '  TweenInfo.new(0.5, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),',
        '  { Transparency = 0.5 }',
        ')',
        'tween.Completed:Connect(function(state) print("tween done:", state) end)',
        'tween:Play()',
        '',
        '-- data stores (in-memory; resets on every Run)',
        'local store = game:GetService("DataStoreService"):GetDataStore("Scores")',
        'store:SetAsync("best", { score = 900, when = "today" })',
        'local best = store:GetAsync("best")',
        'print("best score:", best.score)',
        '',
        '-- HttpService: JSON works, network disabled (authentic)',
        'local http = game:GetService("HttpService")',
        'print("json:", http:JSONEncode({ a = 1, list = { "x", "y" } }))',
        '',
        '-- executor-style API (getgenv, hookfunction, firesignal, ...) is available too',
        'print("executor:", identifyexecutor(), "| checkcaller:", checkcaller())',
        '',
        'part:GetPropertyChangedSignal("Transparency"):Connect(function()',
        '  print("transparency is now", part.Transparency)',
        'end)',
        '',
        'for i = 1, 3 do',
        '  task.wait(0.5)',
        '  print("virtual tick", i)',
        'end',
        '',
        'print("Baseplate:", workspace:FindFirstChild("Baseplate").Anchored)',
        'print("All done!")',
        '',
      ].join('\n'),
    },
    {
      name: 'vector_math.lua', lang: 'luau',
      content: [
        '-- Vector3 / CFrame / Color3 math, emulated 1:1 by the runtime',
        '',
        'local a = Vector3.new(1, 2, 3)',
        'local b = Vector3.new(4, 5, 6)',
        'print("a + b   =", a + b)',
        'print("a * 2   =", a * 2)',
        'print("a : b   =", a:Dot(b))',
        'print("a x b   =", a:Cross(b))',
        'print("|a|     =", a.Magnitude)',
        'print("unit a  =", a.Unit)',
        '',
        'local cf = CFrame.new(10, 0, 0) * CFrame.Angles(0, math.pi / 2, 0)',
        'print("cf      =", cf)',
        'print("look    =", cf.LookVector)',
        'print("cf * v  =", cf * Vector3.new(1, 0, 0))',
        'print("roundtrip identity error:", (cf:Inverse() * cf).Position.Magnitude)',
        '',
        'local red = Color3.fromRGB(255, 0, 0)',
        'local mixed = red:Lerp(Color3.fromRGB(0, 0, 255), 0.5)',
        'print("mixed   =", mixed)',
        'print("hsv     =", red:ToHSV())',
        '',
        '-- type() vs typeof()',
        'print(type(a), typeof(a))',
        'print(type(nil), typeof(Enum.Material.Grass), type(true))',
        '',
      ].join('\n'),
    },
    {
      name: 'plain_lua.lua', lang: 'lua',
      content: [
        '-- plain Lua — pick 5.1, 5.2, 5.3 or 5.4 in the toolbar dropdown',
        '',
        'local function fib(n)',
        '  if n < 2 then return n end',
        '  return fib(n - 1) + fib(n - 2)',
        'end',
        '',
        'for i = 0, 12 do print("fib(" .. i .. ") =", fib(i)) end',
        '',
        '-- closures and metatables',
        'local counter',
        'do',
        '  local n = 0',
        '  counter = function() n = n + 1 return n end',
        'end',
        'print("counter:", counter(), counter(), counter())',
        '',
        'local mt = { __add = function(x, y) return setmetatable({ v = x.v + y.v }, getmetatable(x)) end, __tostring = function(t) return "Vec(" .. t.v .. ")" end }',
        'local va, vb = setmetatable({ v = 10 }, mt), setmetatable({ v = 32 }, mt)',
        'print(tostring(va + vb))',
        '',
        '-- bit32 (provided by the runtime on 5.1 / 5.4, native elsewhere)',
        'print(bit32.band(0xFF00, 0x0FF0), math.floor(7 / 2), 2 ^ 8)',
        '',
      ].join('\n'),
    },
    {
      name: 'config.json', lang: 'json',
      content: [
        '{',
        '  "name": "luau-workbench",',
        '  "private": true,',
        '  "features": ["emulated-roblox-api", "syntax-highlighting", "offline"],',
        '  "languages": ["Lua", "Luau", "Roblox Lua", "JSON", "JavaScript", "Python"],',
        '  "limits": { "maxInstructions": 10000000, "httpEnabled": false },',
        '  "debug": false',
        '}',
        '',
      ].join('\n'),
    },
    {
      name: 'script.js', lang: 'javascript',
      content: [
        '// JavaScript — runs locally via the JS engine',
        '',
        'const sum = [1, 2, 3, 4, 5, 6].reduce((acc, n) => acc + n, 0);',
        'console.log("sum:", sum);',
        '',
        'const byLength = word => word.length;',
        'console.log(["roblox", "luau", "editor"].map(byLength));',
        '',
        'class Tween {',
        '  constructor(time, goal) { this.time = time; this.goal = goal; }',
        '  play() { console.log(`tween of ${JSON.stringify(this.goal)} over ${this.time}s`); }',
        '}',
        '',
        'new Tween(0.5, { Transparency: 0.5 }).play();',
        'console.log("sandbox note: no network access from here either.");',
        '',
      ].join('\n'),
    },
    {
      name: 'script.py', lang: 'python',
      content: [
        '# Python — runs locally via Skulpt (a Python interpreter in JS)',
        '',
        'import math',
        '',
        'def fib(n):',
        '    return n if n < 2 else fib(n - 1) + fib(n - 2)',
        '',
        'print("fib(10) =", fib(10))',
        'print("pi-ish  =", round(math.pi, 4))',
        '',
        'squares = [x * x for x in range(1, 8)]',
        'print("squares =", squares)',
        '',
        'class Part:',
        '    def __init__(self, name):',
        '        self.name = name',
        '        self.anchored = True',
        '',
        '    def __repr__(self):',
        '        return f"Part({self.name!r})"',
        '',
        'print(Part("MagicPart"), "anchored:", Part("x").anchored)',
        '',
      ].join('\n'),
    },
  ];

  // ============================== samples note
  SAMPLES[2].content = SAMPLES[2].content;

  // ============================== state
  var state = {
    files: {},          // name -> { lang, content }
    tabs: [],           // open tab names
    active: null,       // active tab name
    logCount: 0,
    replSession: null,
    replCompiler: null,
    diagnostics: {},    // file -> [{ line, col, severity, message, source }]
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var els = {};
  function grabEls() {
    els.code = $('#code');
    els.highlight = $('#highlight');
    els.highlightCode = $('#highlight-code');
    els.gutter = $('#editor-gutter');
    els.tabs = $('#tabs');
    els.langSelect = $('#lang-select');
    els.luaVersionSelect = $('#lua-version-select');
    els.statusEngine = $('#status-engine');
    els.consoleEl = $('#console');
    els.consoleCount = $('#console-count');
    els.replInput = $('#repl-input');
    els.runBtn = $('#run-btn');
    els.runLabel = $('#run-label');
    els.statusLang = $('#status-lang');
    els.statusPos = $('#status-pos');
    els.statusLines = $('#status-lines');
    els.fileList = $('#file-list');
    els.problems = $('#problems');
    els.problemsCount = $('#problems-count');
    els.statusDiags = $('#status-diags');
    els.apiList = $('#api-list');
    els.apiSearch = $('#api-search');
    els.apiStats = $('#api-stats');
    els.toast = $('#toast');
    els.editorWrap = $('#editor-wrap');
    els.emptyState = $('#editor-empty');
  }

  // ============================== persistence
  var STORAGE_KEY = 'luau-workbench-v1';
  function persist() {
    try {
      var data = { files: state.files, theme: document.documentElement.getAttribute('data-theme') || 'dark' };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) { /* storage unavailable (private mode/iframe) — keep in memory */ }
  }
  function restore() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      var data = JSON.parse(raw);
      if (!data || !data.files) return false;
      state.files = data.files;
      if (data.theme) document.documentElement.setAttribute('data-theme', data.theme);
      return true;
    } catch (e) { return false; }
  }

  function loadSamples() {
    state.files = {};
    SAMPLES.forEach(function (f) { state.files[f.name] = { lang: f.lang, content: f.content }; });
  }

  // ============================== console
  function log(level, text) {
    var line = document.createElement('div');
    line.className = 'log-line log-' + level;
    var time = new Date().toLocaleTimeString([], { hour12: false });
    var tag = level === 'print' ? 'OUT' : level === 'warn' ? 'WARN' : level === 'error' ? 'ERR' : 'INFO';
    line.innerHTML = '<span class="log-tag">' + tag + '</span><span class="log-text"></span><span class="log-time">' + time + '</span>';
    line.querySelector('.log-text').textContent = String(text);
    els.consoleEl.appendChild(line);
    state.logCount++;
    els.consoleCount.textContent = String(state.logCount);
    els.consoleEl.scrollTop = els.consoleEl.scrollHeight;
  }
  function clearConsole() {
    els.consoleEl.innerHTML = '';
    state.logCount = 0;
    els.consoleCount.textContent = '0';
  }
  function logInfo(text) { log('info', text); }

  var toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 2400);
  }

  // ============================== highlighting & editor sync
  var currentLang = function () { return (state.files[state.active] || {}).lang || 'lua'; };

  var LINE_H = 19.375, PAD_TOP = 12;

  // ============================== diagnostics
  function setDiagnostics(file, source, list) {
    var rest = (state.diagnostics[file] || []).filter(function (d) { return d.source !== source; });
    var merged = rest.concat(list || []);
    var seen = {}, out = [];
    for (var i = 0; i < merged.length; i++) {
      var d = merged[i];
      var key = d.line + '|' + d.severity + '|' + d.message;
      if (seen[key]) continue;
      seen[key] = 1;
      d.source = d.source || source;
      out.push(d);
      if (out.length >= 60) break;
    }
    out.sort(function (a, b) { return a.line - b.line || (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1); });
    state.diagnostics[file] = out;
    if (file === state.active) renderHighlight();
  }

  var lintTimer = null;
  function scheduleLint() { clearTimeout(lintTimer); lintTimer = setTimeout(lintActiveFile, 300); }
  function lintActiveFile() {
    var file = state.active;
    if (!file) return;
    var f = state.files[file];
    var diags = [];
    var D = window.Diagnostics;
    if (f && D) {
      if (f.lang === 'lua' || f.lang === 'luau' || f.lang === 'roblox') diags = D.lintLua(f.content);
      else if (f.lang === 'json') diags = D.lintJson(f.content);
      else if (f.lang === 'javascript') diags = D.lintJavaScript(f.content);
      else if (f.lang === 'python') diags = D.lintPython(f.content);
    }
    setDiagnostics(file, 'lint', diags);
  }

  function renderGutter(lines) {
    var severities = {};
    (state.diagnostics[state.active] || []).forEach(function (d) {
      if (d.severity === 'error' || !severities[d.line]) severities[d.line] = d.severity;
    });
    var g = '';
    for (var i = 1; i <= lines.length; i++) {
      var cls = 'gnum' + (severities[i] === 'error' ? ' gnum-error' : severities[i] === 'warn' ? ' gnum-warn' : '');
      g += '<div class="' + cls + '">' + i + '</div>';
    }
    els.gutter.innerHTML = g;
  }

  function renderOverlays() {
    var old = els.highlight.querySelectorAll('.diag-line');
    for (var k = 0; k < old.length; k++) old[k].remove();
    var diags = state.diagnostics[state.active] || [];
    for (var d = 0; d < diags.length; d++) {
      var div = document.createElement('div');
      div.className = 'diag-line ' + (diags[d].severity === 'error' ? 'diag-error' : 'diag-warn');
      div.style.top = (PAD_TOP + (diags[d].line - 1) * LINE_H) + 'px';
      els.highlight.appendChild(div);
    }
  }

  function renderProblems() {
    var diags = state.diagnostics[state.active] || [];
    var errors = 0, warnings = 0;
    diags.forEach(function (d) { if (d.severity === 'error') errors++; else warnings++; });
    els.problemsCount.textContent = String(diags.length);
    els.problemsCount.classList.toggle('has-error', errors > 0);
    els.problemsCount.classList.toggle('has-warn', errors === 0 && warnings > 0);
    if (diags.length) {
      els.statusDiags.hidden = false;
      var parts = [];
      if (errors) parts.push('<span class="diag-x">✕ ' + errors + '</span>');
      if (warnings) parts.push('<span class="diag-w">⚠ ' + warnings + '</span>');
      els.statusDiags.innerHTML = parts.join('<span class="diag-sep"> · </span>');
    } else {
      els.statusDiags.hidden = true;
      els.statusDiags.innerHTML = '';
    }
    els.problems.innerHTML = '';
    if (!diags.length) {
      var empty = document.createElement('div');
      empty.className = 'problems-empty ok';
      empty.textContent = '✓ No problems in this file';
      els.problems.appendChild(empty);
      return;
    }
    var frag = document.createDocumentFragment();
    diags.forEach(function (d) {
      var row = document.createElement('button');
      row.className = 'problem ' + d.severity;
      row.title = 'Jump to line ' + d.line;
      row.innerHTML = '<span class="p-icon">' + (d.severity === 'error' ? '✕' : '⚠') + '</span>' +
        '<span class="p-loc"></span><span class="p-msg"></span>';
      row.querySelector('.p-loc').textContent = (state.active || '') + ':' + d.line;
      row.querySelector('.p-msg').textContent = d.message;
      row.addEventListener('click', function () { jumpToLine(d.line); });
      frag.appendChild(row);
    });
    els.problems.appendChild(frag);
  }

  function jumpToLine(line) {
    var lines = els.code.value.split('\n');
    var start = 0;
    for (var i = 0; i < Math.min(line - 1, lines.length); i++) start += lines[i].length + 1;
    var end = start + (lines[line - 1] || '').length;
    els.code.focus();
    els.code.setSelectionRange(start, end);
    var target = Math.max(0, (line - 1) * LINE_H + PAD_TOP - els.code.clientHeight / 2 + 40);
    els.code.scrollTop = target;
    syncScroll();
    updateStatusPos();
  }

  function renderHighlight() {
    var code = els.code.value;
    els.highlightCode.innerHTML = H.highlight(code, currentLang()) + '\n';
    var lines = code.split('\n');
    renderGutter(lines);
    renderOverlays();
    renderSquiggles();
    renderBracketMatch();
    updateReadonlyUI();
    els.statusLines.textContent = lines.length + (lines.length === 1 ? ' line' : ' lines');
    updateStatusPos();
    renderProblems();
  }
  function updateStatusPos() {
    var pos = els.code.selectionStart;
    var before = els.code.value.slice(0, pos);
    var ln = before.split('\n').length;
    var col = pos - before.lastIndexOf('\n');
    els.statusPos.textContent = 'Ln ' + ln + ', Col ' + col;
  }
  function syncScroll() {
    els.highlight.scrollTop = els.code.scrollTop;
    els.highlight.scrollLeft = els.code.scrollLeft;
    els.gutter.scrollTop = els.code.scrollTop;
    renderFindOverlays();
    renderBracketMatch();
  }
  var rafPending = false;
  function onInput() {
    var f = state.files[state.active];
    if (f) { f.content = els.code.value; persistSoon(); }
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(function () { rafPending = false; renderHighlight(); });
    }
    scheduleLint();
  }
  var persistTimer = null;
  function persistSoon() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persist, 350);
  }

  function setEditorContent(text) {
    els.code.value = text;
    renderHighlight();
    els.code.scrollTop = 0; els.code.scrollLeft = 0;
    syncScroll();
  }

  // ============================== tabs & files
  var FILE_EXT_LABEL = { roblox: 'LUA', luau: 'LUAU', lua: 'LUA', json: 'JSON', javascript: 'JS', python: 'PY' };

  function renderTabs() {
    els.tabs.querySelectorAll('.tab').forEach(function (t) { t.remove(); });
    state.tabs.forEach(function (name) {
      var tab = document.createElement('button');
      tab.className = 'tab' + (name === state.active ? ' active' : '');
      tab.setAttribute('role', 'tab');
      tab.innerHTML = '<span class="tab-name"></span><span class="close" title="Close tab">×</span>';
      tab.querySelector('.tab-name').textContent = name;
      tab.addEventListener('click', function (e) {
        if (e.target.classList.contains('close')) { closeTab(name); return; }
        openTab(name);
      });
      els.tabs.insertBefore(tab, $('.lang-wrap', els.tabs) || null);
    });
    updateRunButton();
  }

  function renderFileList() {
    els.fileList.innerHTML = '';
    Object.keys(state.files).sort().forEach(function (name) {
      var f = state.files[name];
      var btn = document.createElement('button');
      btn.className = 'file-item';
      btn.innerHTML = '<span class="ext">' + (FILE_EXT_LABEL[f.lang] || 'TXT') + '</span><span class="fname"></span>';
      btn.querySelector('.fname').textContent = name;
      btn.addEventListener('click', function () { openTab(name); });
      els.fileList.appendChild(btn);
    });
  }

  function openTab(name) {
    if (!state.files[name]) return;
    if (state.tabs.indexOf(name) === -1) state.tabs.push(name);
    state.active = name;
    els.langSelect.value = state.files[name].lang;
    els.emptyState.style.display = 'none';
    setEditorContent(state.files[name].content);
    renderTabs();
    updateStatusLang();
    setSidebarOpen(false);
    lintActiveFile();
  }

  function closeTab(name) {
    var idx = state.tabs.indexOf(name);
    if (idx !== -1) state.tabs.splice(idx, 1);
    if (state.active === name) {
      state.active = state.tabs[Math.min(idx, state.tabs.length - 1)] || null;
      if (state.active) {
        els.langSelect.value = state.files[state.active].lang;
        setEditorContent(state.files[state.active].content);
        els.emptyState.style.display = 'none';
      } else {
        els.code.value = '';
        els.highlightCode.innerHTML = '';
        els.emptyState.style.display = '';
        renderHighlight();
      }
    }
    renderTabs();
    updateStatusLang();
    setSidebarOpen(false);
  }

  function updateStatusLang() {
    var lang = state.active ? currentLang() : null;
    els.statusLang.textContent = lang ? LANG_LABEL[lang] : 'No file';
    if (lang) els.langSelect.value = lang;
    if (els.luaVersionSelect) {
      els.luaVersionSelect.hidden = lang !== 'lua';
      if (lang === 'lua') els.luaVersionSelect.value = luaVersion;
    }
    if (els.statusEngine) els.statusEngine.textContent = engineLabelFor(lang);
  }

  function updateRunButton() {
    var lang = state.active ? currentLang() : null;
    var entry = LANGS.find(function (l) { return l.id === lang; });
    var label = 'Run';
    if (entry) {
      if (entry.run === 'lua') label = 'Run';
      else if (entry.run === 'js') label = 'Run';
      else if (entry.run === 'py') label = 'Run';
      else if (entry.run === 'json') label = 'Validate';
    }
    els.runLabel.textContent = label;
    els.runBtn.disabled = !entry;
  }

  function newFile() {
    var n = 1, name;
    do { name = 'untitled-' + n++ + '.lua'; } while (state.files[name]);
    state.files[name] = { lang: 'roblox', content: '-- new script\n\nlocal part = Instance.new("Part")\npart.Name = "Untitled"\npart.Parent = workspace\nprint("Created", part.Name)\n' };
    persistSoon();
    renderFileList();
    openTab(name);
    toast('Created ' + name);
  }

  // ============================== execution
  function makeLuaSession(onOutput, forRepl, compiler) {
    var diags = [];
    return window.RBXEngine.createSession({
      compiler: compiler,
      apiData: window.API_DATA_LUA,
      runtime: window.RUNTIME_LUA,
      onOutput: function (level, text) {
        if (forRepl) { onOutput(level, text); return; }
        var D = window.Diagnostics;
        if (D && level === 'warn') {
          var w = D.parseRuntimeWarn(text);
          if (w.line) { diags.push({ line: w.line, severity: 'warn', message: w.message, source: 'run' }); onOutput(level, w.message); return; }
          onOutput(level, text); return;
        }
        if (D && level === 'error') {
          var e = D.parseLuaError(text);
          if (e.line) { diags.push({ line: e.line, severity: 'error', message: e.message, source: 'run' }); onOutput(level, e.message); return; }
          onOutput(level, text); return;
        }
        onOutput(level, text);
      },
    }).then(function (session) {
      session._diags = diags;
      return session;
    });
  }

  async function runLua(source) {
    var t0 = performance.now();
    var file = state.active;
    var compiler = luaCompilerFor(file ? currentLang() : 'roblox');
    var session;
    try {
      session = await makeLuaSession(function (level, text) { log(level, text); }, false, compiler);
    } catch (e) {
      log('error', 'Engine failed to start: ' + ((e && e.message) || e));
      return;
    }
    if (!session.ready) {
      log('error', session.bootError || 'The Lua engine failed to load.');
      try { session.close(); } catch (e) { /* ignore */ }
      if (file) setDiagnostics(file, 'run', []);
      return;
    }
    var res = { ok: false, error: null };
    try {
      res = await session.run(source, netOpts());
    } catch (e) {
      var msg = String((e && e.message) || e);
      log('error', msg);
      try { window.Diagnostics && setDiagnostics(file, 'run', [{ line: 1, severity: 'error', message: msg, source: 'run' }]); } catch (e2) { /* ignore */ }
    }
    var ms = Math.round(performance.now() - t0);
    try { session.close(); } catch (e) { /* ignore */ }
    if (file) setDiagnostics(file, 'run', session._diags);
    var firedLoaded = 'game.Loaded and PlayerAdded handlers ran';
    if (res.ok) logInfo('Script finished in ' + ms + ' ms — ' + firedLoaded + '.');
  }

  function formatJsValue(v) {
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.stack || v.message;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  function runJs(source) {
    var fakeConsole = {
      log: function () { log('print', Array.prototype.map.call(arguments, formatJsValue).join(' ')); },
      info: function () { log('info', Array.prototype.map.call(arguments, formatJsValue).join(' ')); },
      warn: function () { log('warn', Array.prototype.map.call(arguments, formatJsValue).join(' ')); },
      error: function () { log('error', Array.prototype.map.call(arguments, formatJsValue).join(' ')); },
      debug: function () { log('print', Array.prototype.map.call(arguments, formatJsValue).join(' ')); },
      table: function (t) { log('print', formatJsValue(t)); },
    };
    var SOURCE_URL = 'luau-workbench-user.js';
    var prevConsole = window.console;
    window.console = fakeConsole;
    try {
      eval(source + '\n//# sourceURL=' + SOURCE_URL);
      logInfo('Script finished.');
      if (state.active) setDiagnostics(state.active, 'run', []);
    } catch (e) {
      var parsed = window.Diagnostics.parseJsError(e, SOURCE_URL);
      log('error', parsed.message);
      var line = parsed.line;
      if (!line) {
        var lint = window.Diagnostics.lintJavaScript(source);
        line = lint.length ? lint[0].line : 1;
      }
      if (state.active) setDiagnostics(state.active, 'run', [{ line: line, severity: 'error', message: parsed.message, source: 'run' }]);
    } finally {
      window.console = prevConsole;
    }
  }

  function runPython(source) {
    if (!window.Sk) { log('error', 'Python engine failed to load.'); return; }
    var out = '';
    var t0 = performance.now();
    window.Sk.configure({
      output: function (text) { out += text; },
      __future__: window.Sk.python3,
    });
    try {
      window.Sk.misceval.asyncToPromise(function () {
        return window.Sk.importMainWithBody('<stdin>', false, source, true);
      }).then(function () {
        if (out) out.replace(/\n$/, '').split('\n').forEach(function (l) { log('print', l); });
        logInfo('Script finished in ' + Math.round(performance.now() - t0) + ' ms.');
        if (state.active) setDiagnostics(state.active, 'run', []);
      }).catch(function (err) {
        var parsed = window.Diagnostics.parsePythonError(err);
        log('error', parsed.message);
        if (state.active) setDiagnostics(state.active, 'run', [{ line: parsed.line || 1, severity: 'error', message: parsed.message, source: 'run' }]);
      });
    } catch (err) {
      var parsed2 = window.Diagnostics.parsePythonError(err);
      log('error', parsed2.message);
      if (state.active) setDiagnostics(state.active, 'run', [{ line: parsed2.line || 1, severity: 'error', message: parsed2.message, source: 'run' }]);
    }
  }

  function validateJson(source) {
    var file = state.active;
    var diags = window.Diagnostics.lintJson(source);
    if (!diags.length) {
      var value = JSON.parse(source);
      var keys = value && typeof value === 'object' ? Object.keys(value).length : 0;
      log('print', 'Valid JSON ✓  (' + (Array.isArray(value) ? value.length + ' items' : keys + ' keys') + ')');
      logInfo('JSON parsed successfully.');
      if (file) setDiagnostics(file, 'run', []);
    } else {
      diags = diags.map(function (d) { d.source = 'run'; return d; });
      if (file) setDiagnostics(file, 'run', diags);
      log('error', diags[0].message + '  (line ' + diags[0].line + ', column ' + diags[0].col + ')');
    }
  }

  function runActive() {
    if (!state.active) return;
    var f = state.files[state.active];
    if (!f) return;
    var entry = LANGS.find(function (l) { return l.id === f.lang; });
    clearConsole();
    logInfo('— ' + state.active + ' (' + LANG_LABEL[f.lang] + ') —');
    if (entry.run === 'lua') Promise.resolve(runLua(f.content)).catch(function (e) { log('error', String((e && e.message) || e)); });
    else if (entry.run === 'js') runJs(f.content);
    else if (entry.run === 'py') runPython(f.content);
    else if (entry.run === 'json') validateJson(f.content);
  }

  // REPL
  var replHistory = [], replIdx = -1;
  async function replEval(source) {
    if (!source.trim()) return;
    log('info', '> ' + source);
    var compiler = luaCompilerFor(state.active ? currentLang() : 'roblox');
    if (state.replSession && state.replCompiler !== compiler) {
      try { state.replSession.close(); } catch (e) { /* ignore */ }
      state.replSession = null;
      logInfo('REPL engine switched — starting a fresh ' + (compiler === 'luau' ? 'Luau' : LUA_VERSION_LABEL[compiler]) + ' session (previous state was reset).');
    }
    if (!state.replSession) {
      try {
        state.replSession = await makeLuaSession(function (level, text) { log(level, text); }, true, compiler);
      } catch (e) {
        log('error', 'Engine failed to start: ' + ((e && e.message) || e));
        state.replSession = null;
        return;
      }
      state.replCompiler = compiler;
      if (!state.replSession.ready) {
        log('error', state.replSession.bootError || 'The Lua engine failed to load.');
        try { state.replSession.close(); } catch (e) { /* ignore */ }
        state.replSession = null;
        return;
      }
    }
    try {
      await state.replSession.evalChunk(source, netOpts());
    } catch (e) {
      log('error', String((e && e.message) || e));
    }
  }

  // ============================== API dump browser
  function buildApiIndex() {
    var data = window.API_DUMP;
    if (!data) return null;
    return data;
  }
  var apiRenderedAll = false;
  function renderApiList(filter) {
    var data = buildApiIndex();
    var container = els.apiList;
    container.innerHTML = '';
    if (!data) { container.innerHTML = '<div class="api-stats">API dump not loaded.</div>'; return; }
    filter = (filter || '').trim().toLowerCase();
    var classes = data.Classes;
    var matches = [];
    var memberMatches = 0;
    for (var i = 0; i < classes.length; i++) {
      var c = classes[i];
      if (!filter) { matches.push({ cls: c, memberHits: null, rank: 2 }); continue; }
      if (c.n.toLowerCase().indexOf(filter) !== -1) { matches.push({ cls: c, memberHits: null, rank: 0 }); continue; }
      var hits = [];
      var members = c.props.concat(c.funcs.map(function (f) { return [f[0], '', 'Function', 0, f[1]]; }), c.events.map(function (e) { return [e, '', 'Event', 0, 0]; }));
      // member search across props and funcs and events
      for (var j = 0; j < c.props.length; j++) if (c.props[j][0].toLowerCase().indexOf(filter) !== -1) hits.push(c.props[j][0]);
      for (var k = 0; k < c.funcs.length; k++) if (c.funcs[k][0].toLowerCase().indexOf(filter) !== -1) hits.push(c.funcs[k][0]);
      for (var m2 = 0; m2 < c.events.length; m2++) if (c.events[m2].toLowerCase().indexOf(filter) !== -1) hits.push(c.events[m2]);
      if (hits.length) { memberMatches += hits.length; matches.push({ cls: c, memberHits: hits, rank: 1 }); }
    }
    matches.sort(function (a, b) { return a.rank - b.rank; });
    var LIMIT = filter ? 60 : 120;
    var shown = matches.slice(0, LIMIT);
    els.apiStats.textContent = filter
      ? shown.length + ' of ' + matches.length + ' classes match "' + filter + '"' + (memberMatches ? ' (' + memberMatches + ' member hits)' : '')
      : data.Classes.length + ' classes · ' + data.Enums.length + ' enums · showing first ' + shown.length;
    shown.forEach(function (entry) { container.appendChild(renderApiClass(entry.cls, entry.memberHits, filter)); });
    if (matches.length > LIMIT) {
      var more = document.createElement('div');
      more.className = 'api-stats';
      more.textContent = '…and ' + (matches.length - LIMIT) + ' more — refine your search.';
      container.appendChild(more);
    }
    if (!shown.length) {
      var none = document.createElement('div');
      none.className = 'api-stats';
      none.textContent = 'No matches for "' + filter + '".';
      container.appendChild(none);
    }
  }

  function renderApiClass(cls, memberHits, filter) {
    var wrap = document.createElement('div');
    wrap.className = 'api-class';
    var count = cls.props.length + cls.funcs.length + cls.events.length;
    var head = document.createElement('button');
    head.innerHTML = '<span class="cls-name"></span><span class="cls-inherit"></span><span class="cls-meta"></span>';
    head.querySelector('.cls-name').textContent = cls.n;
    head.querySelector('.cls-inherit').textContent = cls.sc && cls.sc !== '<<<ROOT>>>' ? '‹ ' + cls.sc : '';
    head.querySelector('.cls-meta').textContent = count + ' members';
    var body = document.createElement('div');
    body.className = 'api-members';
    body.style.display = 'none';
    var built = false;
    head.addEventListener('click', function () {
      var open = body.style.display !== 'none';
      body.style.display = open ? 'none' : '';
      if (!built) { buildMembers(body, cls, memberHits); built = true; }
    });
    wrap.appendChild(head);
    wrap.appendChild(body);
    return wrap;
  }

  function buildMembers(body, cls, memberHits) {
    var frag = document.createDocumentFragment();
    function addSection(label, rows) {
      if (!rows.length) return;
      var h = document.createElement('div');
      h.className = 'enum-name';
      h.textContent = label;
      frag.appendChild(h);
      rows.forEach(function (row) { frag.appendChild(row); });
    }
    function memberRow(tag, name, detail, deprecated) {
      var div = document.createElement('div');
      div.className = 'member' + (deprecated ? ' deprecated' : '');
      div.innerHTML = '<span class="m-tag ' + tag + '">' + tag + '</span><span class="m-name"></span><span class="m-detail"></span>';
      div.querySelector('.m-name').textContent = name;
      div.querySelector('.m-detail').textContent = detail || '';
      return div;
    }
    var highlightSet = memberHits ? {} : null;
    if (memberHits) memberHits.forEach(function (h) { highlightSet[h] = true; });
    addSection('Properties', cls.props.map(function (p) {
      return memberRow('P', p[0], (p[1] || '') + (p[4] ? ' · deprecated' : ''), p[4]);
    }));
    addSection('Functions', cls.funcs.map(function (f) {
      return memberRow('F', f[0] + '()', f[1] ? 'deprecated' : '', f[1]);
    }));
    addSection('Events', cls.events.map(function (e) {
      return memberRow('E', e, '', false);
    }));
    body.appendChild(frag);
  }

  function renderEnums(filter) {
    var data = buildApiIndex();
    var container = els.apiList;
    container.innerHTML = '';
    if (!data) return;
    filter = (filter || '').trim().toLowerCase();
    var shown = 0;
    for (var i = 0; i < data.Enums.length && shown < 200; i++) {
      var e = data.Enums[i];
      if (filter && e.n.toLowerCase().indexOf(filter) === -1 && !e.it.some(function (it) { return String(it[0]).toLowerCase().indexOf(filter) !== -1; })) continue;
      shown++;
      var block = document.createElement('div');
      block.className = 'enum-block';
      block.innerHTML = '<div class="enum-name"></div><div class="enum-items"></div>';
      block.querySelector('.enum-name').textContent = 'Enum.' + e.n + '  (' + e.it.length + ')';
      var items = block.querySelector('.enum-items');
      e.it.slice(0, 40).forEach(function (it) {
        var chip = document.createElement('span');
        chip.className = 'enum-item';
        chip.textContent = it[0];
        chip.title = 'Value ' + it[1];
        items.appendChild(chip);
      });
      if (e.it.length > 40) {
        var more = document.createElement('span');
        more.className = 'enum-item';
        more.textContent = '+' + (e.it.length - 40) + ' more…';
        items.appendChild(more);
      }
      container.appendChild(block);
    }
    els.apiStats.textContent = filter ? 'enums matching "' + filter + '": ' + shown : data.Enums.length + ' enums · showing ' + shown;
  }

  var apiTab = 'classes';
  function refreshApi() {
    var filter = els.apiSearch.value;
    if (apiTab === 'classes') renderApiList(filter); else renderEnums(filter);
  }

  // ============================== download
  function downloadActive() {
    if (!state.active) return;
    var f = state.files[state.active];
    var blob = new Blob([f.content], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.active;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('Downloaded ' + state.active);
  }

  // ============================== sidebar/rail
  var mobileMql = window.matchMedia ? window.matchMedia('(max-width: 760px)') : { matches: false };
  function isMobileLayout() { return !!mobileMql.matches; }
  function setSidebarOpen(open) {
    var want = !!open && isMobileLayout();
    document.body.classList.toggle('sidebar-open', want);
    var bd = document.getElementById('sidebar-backdrop');
    if (want) {
      if (!bd) {
        bd = document.createElement('div');
        bd.id = 'sidebar-backdrop';
        bd.addEventListener('click', function () { setSidebarOpen(false); });
        document.body.appendChild(bd);
      }
      bd.hidden = false;
    } else if (bd) {
      bd.hidden = true;
    }
  }
  function switchPanel(name) {
    $all('.rail-btn[data-panel]').forEach(function (b) { b.classList.toggle('active', b.dataset.panel === name); });
    $all('.panel').forEach(function (p) { p.classList.toggle('visible', p.id === 'panel-' + name); });
  }
  function onRailButton(b) {
    var isMobile = isMobileLayout();
    var already = b.classList.contains('active');
    if (isMobile && already && document.body.classList.contains('sidebar-open')) {
      setSidebarOpen(false);
      return;
    }
    switchPanel(b.dataset.panel);
    if (isMobile) setSidebarOpen(true);
  }

  // ============================== init
  function init() {
    grabEls();
    if (!restore()) loadSamples();
    if (!Object.keys(state.files).length) loadSamples();

    // deep-link boot mode (window.__BOOT_MODE, injected by the /editor/<mode>/ routes):
    // pick the matching sample, matching language, and Lua version if applicable.
    // Never deletes user work; adds the sample only if missing.
    var first;
    var BOOT = {
      lua51: { file: 'plain_lua.lua', lang: 'lua', luaVersion: 'lua51' },
      lua52: { file: 'plain_lua.lua', lang: 'lua', luaVersion: 'lua52' },
      lua53: { file: 'plain_lua.lua', lang: 'lua', luaVersion: 'lua53' },
      lua54: { file: 'plain_lua.lua', lang: 'lua', luaVersion: 'lua54' },
      luau: { file: 'vector_math.lua', lang: 'luau' },
      roblox: { file: 'demo_roblox.lua', lang: 'roblox' },
      js: { file: 'script.js', lang: 'javascript' },
      json: { file: 'config.json', lang: 'json' },
      python: { file: 'script.py', lang: 'python' },
    };
    var bootMode = null;
    try { bootMode = window.__BOOT_MODE || null; } catch (e) { bootMode = null; }
    var boot = bootMode && BOOT[bootMode];
    if (boot) {
      if (boot.luaVersion) {
        luaVersion = boot.luaVersion;
        try { localStorage.setItem('luau-lua-version', luaVersion); } catch (e) { /* ignore */ }
      }
      var sample = null;
      for (var i = 0; i < SAMPLES.length; i++) { if (SAMPLES[i].name === boot.file) { sample = SAMPLES[i]; break; } }
      if (sample && !state.files[boot.file]) state.files[boot.file] = { lang: sample.lang, content: sample.content };
      if (state.files[boot.file]) state.files[boot.file].lang = boot.lang;
      first = boot.file;
      document.title = 'Luau Workbench — ' + (boot.luaVersion ? LUA_VERSION_LABEL[boot.luaVersion] : (LANG_LABEL[boot.lang] || boot.lang));
    } else {
      // open demo by default
      first = state.files['demo_roblox.lua'] ? 'demo_roblox.lua' : Object.keys(state.files)[0];
    }

    wireExtras();
    els.code.addEventListener('input', onInput);
    els.code.addEventListener('scroll', syncScroll);
    els.code.addEventListener('keyup', updateStatusPos);
    els.code.addEventListener('click', updateStatusPos);
    els.code.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var start = els.code.selectionStart, end = els.code.selectionEnd;
        var v = els.code.value;
        if (e.shiftKey) {
          // unindent
          var lineStart = v.lastIndexOf('\n', start - 1) + 1;
          if (v.slice(lineStart, lineStart + 2) === '  ') {
            els.code.setRangeText('', lineStart, lineStart + 2, 'select');
            els.code.selectionStart = Math.max(lineStart, start - 2);
            els.code.selectionEnd = Math.max(lineStart, end - 2);
          }
        } else {
          els.code.setRangeText('  ', start, end, 'end');
        }
        onInput();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runActive(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); downloadActive(); }
    });

    els.langSelect.addEventListener('change', function () {
      if (!state.active) return;
      state.files[state.active].lang = els.langSelect.value;
      persistSoon();
      renderHighlight();
      renderTabs();
      renderFileList();
      updateStatusLang();
    });

    // console / problems tabs
    var activeConsoleTab = 'output';
    function switchConsoleTab(name) {
      activeConsoleTab = name;
      $all('.console-tab').forEach(function (b) { b.classList.toggle('active', b.dataset.ctab === name); });
      $('#console').hidden = name !== 'output';
      $('#problems').hidden = name !== 'problems';
      $('#repl-row').style.display = name === 'output' ? '' : 'none';
    }
    $all('.console-tab').forEach(function (b) {
      b.addEventListener('click', function () { switchConsoleTab(b.dataset.ctab); });
    });
    els.statusDiags.addEventListener('click', function () { switchConsoleTab('problems'); });
    els.statusDiags.style.cursor = 'pointer';

    $('#run-btn').addEventListener('click', runActive);
    $('#clear-console').addEventListener('click', function () {
      if (activeConsoleTab === 'problems') {
        if (state.active) {
          setDiagnostics(state.active, 'run', []);
          setDiagnostics(state.active, 'lint', []);
        }
      } else {
        clearConsole();
      }
    });
    $('#toggle-console').addEventListener('click', function () {
      $('#console-panel').classList.toggle('collapsed');
    });
    $('#download-btn').addEventListener('click', downloadActive);
    $('#new-file-btn').addEventListener('click', newFile);
    $('#reset-samples').addEventListener('click', function () {
      loadSamples();
      persist();
      renderFileList();
      state.tabs = [];
      openTab('demo_roblox.lua');
      toast('Sample files restored');
    });

    $all('.rail-btn[data-panel]').forEach(function (b) {
      b.addEventListener('click', function () { onRailButton(b); });
    });
    if (mobileMql.addEventListener) mobileMql.addEventListener('change', function () { if (!isMobileLayout()) setSidebarOpen(false); });

    els.apiSearch.addEventListener('input', refreshApi);
    $all('.api-tab').forEach(function (b) {
      b.addEventListener('click', function () {
        apiTab = b.dataset.apiTab;
        $all('.api-tab').forEach(function (x) { x.classList.toggle('active', x === b); });
        refreshApi();
      });
    });

    els.replInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var v = els.replInput.value;
        if (v.trim()) { replHistory.push(v); replIdx = replHistory.length; }
        els.replInput.value = '';
        Promise.resolve(replEval(v)).catch(function (e) { log('error', String((e && e.message) || e)); });
      } else if (e.key === 'ArrowUp') {
        if (replIdx > 0) { replIdx--; els.replInput.value = replHistory[replIdx] || ''; }
        e.preventDefault();
      } else if (e.key === 'ArrowDown') {
        if (replIdx < replHistory.length - 1) { replIdx++; els.replInput.value = replHistory[replIdx] || ''; }
        else { replIdx = replHistory.length; els.replInput.value = ''; }
        e.preventDefault();
      }
    });

    $('#theme-toggle').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') || 'dark';
      document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
      persist();
    });

    // console resize drag
    var handle = $('#resize-handle');
    var panel = $('#console-panel');
    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      var startY = e.clientY;
      var startH = panel.getBoundingClientRect().height;
      function onMove(ev) {
        var h = Math.min(Math.max(startH + (startY - ev.clientY), 90), window.innerHeight - 140);
        panel.style.height = h + 'px';
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    renderFileList();
    renderApiList('');
    openTab(first);
    lintActiveFile();
    updateStatusLang();

    logInfo('Welcome to Luau Workbench — emulated execution: Lua 5.1–5.4, Luau, and a Roblox API built from the public API dump.');
    logInfo('Type Lua below the console or press Ctrl+Enter to run the current file.');
  }


  // ============================== editor power-ups
  // find/replace, auto-pair wrapping with yellow flashes, read-only mode, word wrap, UNC-aware autocomplete

  var CHAR_W = null;
  function getCharW() {
    if (CHAR_W) return CHAR_W;
    try {
      var canvas = document.createElement('canvas');
      var ctx = canvas.getContext('2d');
      var cs = window.getComputedStyle(els.code);
      ctx.font = cs.font;
      CHAR_W = ctx.measureText('0').width || 7.5;
    } catch (e) { CHAR_W = 7.5; }
    return CHAR_W;
  }

  // Lua version for plain .lua files: lua51 | lua53 (default) | lua54.
  // Roblox/Luau files always execute on the Luau engine regardless of this setting.
  var LUA_VERSION_LABEL = { lua51: 'Lua 5.1', lua52: 'Lua 5.2', lua53: 'Lua 5.3', lua54: 'Lua 5.4' };
  var luaVersion = 'lua53';
  try {
    var savedVer = localStorage.getItem('luau-lua-version');
    if (savedVer === 'lua51' || savedVer === 'lua52' || savedVer === 'lua53' || savedVer === 'lua54') luaVersion = savedVer;
  } catch (e) { /* ignore */ }
  function luaCompilerFor(lang) { return lang === 'lua' ? luaVersion : 'luau'; }
  function engineLabelFor(lang) {
    if (lang === 'lua') return LUA_VERSION_LABEL[luaVersion] + (luaVersion === 'lua53' ? ' (fengari)' : luaVersion === 'lua52' ? ' (omnilua)' : ' (wasmoon)');
    if (lang === 'roblox' || lang === 'luau') return 'Luau VM (luau-web)';
    if (lang === 'javascript') return 'JavaScript (host)';
    if (lang === 'python') return 'Python (Skulpt)';
    if (lang === 'json') return 'JSON';
    return '—';
  }

  // network mode: 'stub' (default) | 'off' | 'real' — real is opt-in with a clear warning
  var networkMode = 'stub';
  try {
    var savedNet = localStorage.getItem('luau-network-mode');
    if (savedNet === 'off' || savedNet === 'real' || savedNet === 'stub') networkMode = savedNet;
    else if (localStorage.getItem('luau-network-stub') === '0') networkMode = 'off'; // migrate legacy flag
  } catch (e) { /* ignore */ }
  function netOpts() { return { networkStub: networkMode === 'stub', networkReal: networkMode === 'real' }; }
  function updateNetworkUI() {
    var b = $('#net-btn');
    if (b) {
      b.setAttribute('aria-pressed', networkMode === 'off' ? 'false' : 'true');
      b.classList.toggle('net-real', networkMode === 'real');
      b.classList.toggle('net-off', networkMode === 'off');
      var tip = networkMode === 'stub'
        ? 'Virtual network (default): HTTP answered locally — logged, nothing leaves this tab. Click to turn HTTP off.'
        : networkMode === 'real'
          ? 'REAL network ON: requests go to remote servers. Click to return to virtual network.'
          : 'HTTP disabled (locked-down game). Click to enable REAL network (opt-in).';
      b.title = tip;
      b.setAttribute('aria-label', tip);
    }
    var pill = $('#offline-pill');
    if (pill) {
      if (networkMode === 'real') {
        pill.classList.add('pill-real');
        pill.innerHTML = '<span class="dot"></span>NETWORK REAL';
        pill.title = 'Real network enabled — HTTP(S) requests leave this tab';
      } else if (networkMode === 'off') {
        pill.classList.remove('pill-real');
        pill.innerHTML = '<span class="dot"></span>HTTP off';
        pill.title = 'HttpService is disabled (locked-down game behavior)';
      } else {
        pill.classList.remove('pill-real');
        pill.innerHTML = '<span class="dot"></span>100% offline';
        pill.title = 'Everything runs locally — no network, no server';
      }
    }
  }
  function toggleNetwork() {
    networkMode = networkMode === 'stub' ? 'off' : networkMode === 'off' ? 'real' : 'stub';
    try { localStorage.setItem('luau-network-mode', networkMode); } catch (e) { /* ignore */ }
    updateNetworkUI();
    if (networkMode === 'real') {
      toast('REAL NETWORK ON — HTTP(S) requests reach remote servers. Only run scripts you trust. (In-browser CORS still applies; the Node CLI has no such limit.)');
    } else if (networkMode === 'off') {
      toast('Virtual network OFF — HttpService is disabled (locked-down game behavior)');
    } else {
      toast('Virtual network ON — HTTP answered locally (logged, nothing is sent)');
    }
  }

  var fxLayer = null;
  function ensureFxLayer() {
    if (fxLayer && fxLayer.isConnected) return fxLayer;
    fxLayer = document.createElement('div');
    fxLayer.id = 'fx-layer';
    fxLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;overflow:hidden;';
    $('#editor-scroll').appendChild(fxLayer);
    return fxLayer;
  }

  // ---------- soft wrap
  var wrapOn = false;
  try { wrapOn = localStorage.getItem('luau-wrap') === '1'; } catch (e) { /* ignore */ }
  function updateWrapUI() {
    // .soft-wrap lives on #editor-wrap so CSS can reach #editor-gutter (a sibling of #editor-scroll)
    els.editorWrap.classList.toggle('soft-wrap', wrapOn);
    var b = $('#wrap-btn');
    if (b) b.setAttribute('aria-pressed', wrapOn ? 'true' : 'false');
    renderFindOverlays();
  }
  function toggleWrap() {
    wrapOn = !wrapOn;
    try { localStorage.setItem('luau-wrap', wrapOn ? '1' : '0'); } catch (e) { /* ignore */ }
    updateWrapUI();
    toast(wrapOn ? 'Word wrap on' : 'Word wrap off');
  }

  // ---------- read-only mode (persisted per file)
  var readonlyMap = {};
  try { readonlyMap = JSON.parse(localStorage.getItem('luau-readonly') || '{}'); } catch (e) { readonlyMap = {}; }
  function isReadonly() { return !!(state.active && readonlyMap[state.active]); }
  function updateReadonlyUI() {
    var ro = isReadonly();
    els.code.readOnly = ro;
    els.editorWrap.classList.toggle('readonly-mode', ro);
    var badge = $('#readonly-badge'); if (badge) badge.hidden = !ro;
    var b = $('#readonly-btn'); if (b) b.setAttribute('aria-pressed', ro ? 'true' : 'false');
  }
  var lastReadonlyToast = 0;
  function readonlyNudge() {
    var now = Date.now();
    if (now - lastReadonlyToast > 1500) { lastReadonlyToast = now; toast('Read-only — press Ctrl+Alt+R or the lock to unlock'); }
  }
  function toggleReadonly() {
    if (!state.active) return;
    readonlyMap[state.active] = !readonlyMap[state.active];
    if (!readonlyMap[state.active]) delete readonlyMap[state.active];
    try { localStorage.setItem('luau-readonly', JSON.stringify(readonlyMap)); } catch (e) { /* ignore */ }
    updateReadonlyUI();
    toast(isReadonly() ? 'Read-only on — Ctrl+Alt+R to unlock' : 'Read-only off');
  }

  // ---------- squiggles for diagnostics (in addition to line tint + gutter)
  function renderSquiggles() {
    var container = els.highlight;
    var old = container.querySelectorAll('.diag-squiggle');
    for (var k = 0; k < old.length; k++) old[k].remove();
    if (wrapOn) return;
    var diags = state.diagnostics[state.active] || [];
    for (var d = 0; d < diags.length; d++) {
      var div = document.createElement('div');
      div.className = 'diag-squiggle ' + (diags[d].severity === 'error' ? 'error' : 'warn');
      div.style.top = (PAD_TOP + (diags[d].line - 1) * LINE_H) + 'px';
      container.appendChild(div);
    }
  }

  // ---------- auto-pairing + wrap selection with yellow flash
  var PAIR_OPEN = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  var PAIR_CLOSE = { ')': '(', ']': '[', '}': '{', '"': '"', "'": "'", '`': '`' };
  function lineColOf(value, offset) {
    var line = 0, lastBreak = -1;
    for (var i = 0; i < offset; i++) {
      if (value.charCodeAt(i) === 10) { line++; lastBreak = i; }
    }
    return { line: line, col: offset - lastBreak - 1 };
  }
  function contentToViewport(line, col) {
    var x = 14 + col * getCharW() - els.code.scrollLeft;
    var y = PAD_TOP + line * LINE_H - els.code.scrollTop;
    return { x: x, y: y };
  }
  function flashWrapPair(startOffset, endOffset) {
    var layer = ensureFxLayer();
    var v = els.code.value;
    var a = lineColOf(v, startOffset), b = lineColOf(v, endOffset - 1);
    [[a, startOffset], [b, endOffset - 1]].forEach(function (pair) {
      var p = contentToViewport(pair[0].line, pair[0].col);
      var div = document.createElement('div');
      div.className = 'wrap-flash';
      div.style.left = p.x + 'px';
      div.style.top = p.y + 'px';
      div.style.width = (getCharW() + 3) + 'px';
      layer.appendChild(div);
      setTimeout(function () { div.remove(); }, 1400);
    });
  }
  function insertPair(open, close) {
    var start = els.code.selectionStart, end = els.code.selectionEnd;
    var v = els.code.value;
    if (start !== end) {
      var sel = v.substring(start, end);
      els.code.setRangeText(open + sel + close, start, end, 'select');
      els.code.selectionStart = start + 1;
      els.code.selectionEnd = start + 1 + sel.length;
      onInput();
      flashWrapPair(start, start + 2 + sel.length);
      return true;
    }
    var nextChar = v[start];
    if (nextChar === close && PAIR_OPEN[open] === undefined) { els.code.selectionStart = els.code.selectionEnd = start + 1; return true; }
    if (nextChar === close) { els.code.selectionStart = els.code.selectionEnd = start + 1; return true; }
    els.code.setRangeText(open + close, start, start, 'end');
    els.code.selectionStart = els.code.selectionEnd = start + 1;
    onInput();
    flashWrapPair(start, start + 2);
    return true;
  }
  function handlePairKey(e) {
    var start = els.code.selectionStart, end = els.code.selectionEnd;
    var v = els.code.value;
    if (PAIR_OPEN[e.key] !== undefined) {
      e.preventDefault();
      insertPair(e.key, PAIR_OPEN[e.key]);
      return true;
    }
    if (PAIR_CLOSE[e.key] !== undefined && start === end && v[start] === e.key) {
      e.preventDefault();
      els.code.selectionStart = els.code.selectionEnd = start + 1;
      return true;
    }
    if (e.key === 'Backspace' && start === end && start > 0) {
      var prev = v[start - 1], next = v[start];
      if (PAIR_OPEN[prev] === next) {
        e.preventDefault();
        els.code.setRangeText('', start - 1, start + 1, 'start');
        onInput();
        return true;
      }
    }
    return false;
  }

  // ---------- UNC-aware autocomplete
  var UNC_SYMS = [
    ['checkcaller', 'fn', 'checkcaller() → boolean'], ['clonefunction', 'fn', 'clonefunction(func) → function'],
    ['cloneref', 'fn', 'cloneref(instance) → Instance (proxy)'], ['compareinstances', 'fn', 'compareinstances(a, b) → boolean'],
    ['comparefunction', 'fn', 'comparefunction(a, b) → boolean'], ['restorefunction', 'fn', 'restorefunction(func) → original'],
    ['hookfunction', 'fn', 'hookfunction(target, hook) → original'], ['hookmetamethod', 'fn', 'hookmetamethod(object, metamethod, hook) → original'],
    ['isexecutorclosure', 'fn', 'isexecutorclosure(func) → boolean'], ['islclosure', 'fn', 'islclosure(func) → boolean'],
    ['iscclosure', 'fn', 'iscclosure(func) → boolean'], ['newcclosure', 'fn', 'newcclosure(func) → function'],
    ['getfunctionhash', 'fn', 'getfunctionhash(func) → SHA-384 string'], ['loadstring', 'fn', 'loadstring(source, chunkname?) → function|nil, err?'],
    ['getrawmetatable', 'fn', 'getrawmetatable(obj) → table?'], ['setrawmetatable', 'fn', 'setrawmetatable(obj, mt) → obj'],
    ['isreadonly', 'fn', 'isreadonly(table) → boolean'], ['setreadonly', 'fn', 'setreadonly(table, state) → table'],
    ['getnamecallmethod', 'fn', 'getnamecallmethod() → string?'],
    ['readfile', 'fn', 'readfile(path) → string'], ['writefile', 'fn', 'writefile(path, data)'],
    ['appendfile', 'fn', 'appendfile(path, contents)'], ['delfile', 'fn', 'delfile(path)'],
    ['delfolder', 'fn', 'delfolder(path)'], ['isfile', 'fn', 'isfile(path) → boolean'],
    ['isfolder', 'fn', 'isfolder(path) → boolean'], ['makefolder', 'fn', 'makefolder(path)'],
    ['listfiles', 'fn', 'listfiles(path) → {string}'], ['loadfile', 'fn', 'loadfile(path) → function|nil'],
    ['dofile', 'fn', 'dofile(path) → any'], ['getcustomasset', 'fn', 'getcustomasset(path) → string'],
    ['crypt.hash', 'fn', 'crypt.hash(data, algorithm) — md5|sha256|sha384|sha512'],
    ['crypt.encrypt', 'fn', 'crypt.encrypt(data, key, iv?, mode?) → ciphertext, iv'],
    ['crypt.decrypt', 'fn', 'crypt.decrypt(data, key, iv?, mode?) → string'],
    ['crypt.base64encode', 'fn', 'crypt.base64encode(data) → string'], ['crypt.base64decode', 'fn', 'crypt.base64decode(data) → string'],
    ['crypt.generatebytes', 'fn', 'crypt.generatebytes(size) → base64 string'], ['crypt.generatekey', 'fn', 'crypt.generatekey() → base64 string'],
    ['base64encode', 'fn', 'base64encode(data) → string'], ['base64decode', 'fn', 'base64decode(data) → string'],
    ['lz4compress', 'fn', 'lz4compress(data) → string'], ['lz4decompress', 'fn', 'lz4decompress(data, size?) → string'],
    ['getgc', 'fn', 'getgc(includeTables?) → {values}'], ['filtergc', 'fn', 'filtergc(type, options?, returnOne?) → value|{values}'],
    ['getreg', 'fn', 'getreg() → table'],
    ['getscripts', 'fn', 'getscripts() → {Script}'], ['getrunningscripts', 'fn', 'getrunningscripts() → {Script}'],
    ['getloadedmodules', 'fn', 'getloadedmodules() → {ModuleScript}'], ['getcallingscript', 'fn', 'getcallingscript() → Script?'],
    ['getscriptfromthread', 'fn', 'getscriptfromthread(thread) → Script?'], ['getscriptbytecode', 'fn', 'getscriptbytecode(script) → string?'],
    ['getscriptclosure', 'fn', 'getscriptclosure(script) → function'], ['getscripthash', 'fn', 'getscripthash(script) → SHA-384 string'],
    ['getsenv', 'fn', 'getsenv(script) → table?'], ['getthreadidentity', 'fn', 'getthreadidentity() → number'],
    ['setthreadidentity', 'fn', 'setthreadidentity(id)'],
    ['getconnections', 'fn', 'getconnections(signal) → {Connection}'], ['firesignal', 'fn', 'firesignal(signal, ...)'],
    ['replicatesignal', 'fn', 'replicatesignal(signal, ...)'],
    ['getinstances', 'fn', 'getinstances() → {Instance}'], ['getnilinstances', 'fn', 'getnilinstances() → {Instance}'],
    ['gethui', 'fn', 'gethui() → Folder'], ['getcallbackvalue', 'fn', 'getcallbackvalue(object, property) → function?'],
    ['fireclickdetector', 'fn', 'fireclickdetector(detector, distance?, player?)'], ['fireproximityprompt', 'fn', 'fireproximityprompt(prompt)'],
    ['firetouchinterest', 'fn', 'firetouchinterest(part1, part2, toggle)'],
    ['getgenv', 'fn', 'getgenv() → table'], ['getrenv', 'fn', 'getrenv() → table'],
    ['gethiddenproperty', 'fn', 'gethiddenproperty(instance, name) → value, boolean'],
    ['sethiddenproperty', 'fn', 'sethiddenproperty(instance, name, value) → boolean'],
    ['isscriptable', 'fn', 'isscriptable(instance, property) → boolean?'],
    ['setscriptable', 'fn', 'setscriptable(instance, name, state) → boolean?'],
    ['isrenderobj', 'fn', 'isrenderobj(object) → boolean'], ['getrenderproperty', 'fn', 'getrenderproperty(drawing, property) → any'],
    ['setrenderproperty', 'fn', 'setrenderproperty(drawing, property, value)'], ['cleardrawcache', 'fn', 'cleardrawcache()'],
    ['identifyexecutor', 'fn', 'identifyexecutor() → name, version'], ['request', 'fn', 'request(options) → response'],
    ['setclipboard', 'fn', 'setclipboard(text)'], ['messagebox', 'fn', 'messagebox(text, caption?, flags?)'],
    ['setfpscap', 'fn', 'setfpscap(fps)'], ['isexecutorclosure', 'fn', ''], ['Drawing', 'rbx', 'Drawing.new(type) — Line/Text/Image/Circle/Square/Quad/Triangle'],
    ['cache.invalidate', 'fn', 'cache.invalidate(object)'], ['cache.iscached', 'fn', 'cache.iscached(object) → boolean'],
    ['cache.replace', 'fn', 'cache.replace(object, newObject)'],
    ['debug.getconstant', 'fn', 'debug.getconstant(func, index) → any'], ['debug.getconstants', 'fn', 'debug.getconstants(func) → {any}'],
    ['debug.getupvalue', 'fn', 'debug.getupvalue(func, index) → value'], ['debug.getupvalues', 'fn', 'debug.getupvalues(func) → {values}'],
    ['debug.setconstant', 'fn', 'debug.setconstant(func, index, value)'], ['debug.setupvalue', 'fn', 'debug.setupvalue(func, index, value)'],
    ['debug.getstack', 'fn', 'debug.getstack(level, index?) → value|{values}'], ['debug.setstack', 'fn', 'debug.setstack(level, index, value)'],
    ['debug.getprotos', 'fn', 'debug.getprotos(func) → {functions}'],
  ];
  var RBX_SYMS = [
    ['game', 'rbx', 'DataModel — the root instance'], ['workspace', 'rbx', 'Workspace — 3D world'], ['script', 'rbx', 'current Script instance'],
    ['shared', 'rbx', 'shared table across scripts'], ['task', 'rbx', 'task.spawn/defer/wait/cancel/delay'],
    ['Instance', 'rbx', 'Instance.new(className) → Instance'], ['Enum', 'rbx', 'Enum.* — enums'],
    ['Vector3', 'rbx', 'Vector3.new(x, y, z)'], ['Vector2', 'rbx', 'Vector2.new(x, y)'], ['CFrame', 'rbx', 'CFrame.new(...) / CFrame.Angles'],
    ['Color3', 'rbx', 'Color3.new(r, g, b) / Color3.fromRGB'], ['BrickColor', 'rbx', 'BrickColor.new(name|number)'],
    ['UDim2', 'rbx', 'UDim2.new(xScale, xOffset, yScale, yOffset)'], ['Ray', 'rbx', 'Ray.new(origin, direction)'],
    ['Random', 'rbx', 'Random.new(seed?)'], ['TweenInfo', 'rbx', 'TweenInfo.new(time, easing, direction, …)'],
    ['DateTime', 'rbx', 'DateTime.now()'], ['NumberRange', 'rbx', 'NumberRange.new(min, max?)'],
    ['ColorSequence', 'rbx', 'ColorSequence.new(...)'], ['NumberSequence', 'rbx', 'NumberSequence.new(...)'],
    ['Region3', 'rbx', 'Region3.new(min, max)'], ['tick', 'fn', 'tick() → number'], ['time', 'fn', 'time() → number'],
    ['typeof', 'fn', 'typeof(value) → string'], ['require', 'fn', 'require(moduleScript) → any'],
  ];
  var LUA_SYMS = [
    ['local', 'kw', 'local x = …'], ['function', 'kw', 'function name(…) / return function(…)'], ['end', 'kw', 'end block keyword'],
    ['if', 'kw', 'if cond then'], ['elseif', 'kw', 'elseif cond then'], ['else', 'kw', 'else'], ['then', 'kw', 'then'],
    ['for', 'kw', 'for i = 1, 10 do / for k, v in pairs(t)'], ['while', 'kw', 'while cond do'], ['repeat', 'kw', 'repeat … until cond'],
    ['until', 'kw', 'until cond'], ['return', 'kw', 'return values'], ['break', 'kw', 'break'], ['in', 'kw', 'in'],
    ['do', 'kw', 'do … end'], ['not', 'kw', 'not value'], ['and', 'kw', 'a and b'], ['or', 'kw', 'a or b'],
    ['nil', 'kw', 'nil'], ['true', 'kw', 'true'], ['false', 'kw', 'false'], ['goto', 'kw', 'goto label'],
    ['pairs', 'fn', 'pairs(table) → iterator'], ['ipairs', 'fn', 'ipairs(table) → iterator'], ['next', 'fn', 'next(table, key?) → key, value'],
    ['select', 'fn', 'select(index, ...) → values'], ['pcall', 'fn', 'pcall(fn, ...) → ok, err?'], ['xpcall', 'fn', 'xpcall(fn, handler, ...)'],
    ['assert', 'fn', 'assert(value, message?) → value'], ['error', 'fn', 'error(message, level?)'],
    ['print', 'fn', 'print(...) → output'], ['warn', 'fn', 'warn(...) → output (line number attached)'],
    ['tostring', 'fn', 'tostring(value) → string'], ['tonumber', 'fn', 'tonumber(value) → number?'],
    ['type', 'fn', 'type(value) → string'], ['tostring', 'fn', ''], ['rawget', 'fn', 'rawget(table, key)'],
    ['rawset', 'fn', 'rawset(table, key, value)'], ['rawequal', 'fn', 'rawequal(a, b) → boolean'],
    ['setmetatable', 'fn', 'setmetatable(table, mt) → table'], ['getmetatable', 'fn', 'getmetatable(object) → table|string?'],
    ['unpack', 'fn', 'unpack(list, i?, j?) → values'], ['require', 'fn', 'require(module) → module return'],
  ];
  var MEMBER_SYMS = {
    crypt: [['hash', 'fn', 'crypt.hash(data, algorithm)'], ['encrypt', 'fn', 'crypt.encrypt(data, key, iv?, mode?)'], ['decrypt', 'fn', 'crypt.decrypt(data, key, iv?, mode?)'], ['base64encode', 'fn', 'crypt.base64encode(data)'], ['base64decode', 'fn', 'crypt.base64decode(data)'], ['generatebytes', 'fn', 'crypt.generatebytes(size)'], ['generatekey', 'fn', 'crypt.generatekey()']],
    cache: [['invalidate', 'fn', 'cache.invalidate(object)'], ['iscached', 'fn', 'cache.iscached(object) → boolean'], ['replace', 'fn', 'cache.replace(object, newObject)']],
    task: [['spawn', 'fn', 'task.spawn(fn, ...)'], ['defer', 'fn', 'task.defer(fn, ...)'], ['delay', 'fn', 'task.delay(seconds, fn, ...)'], ['wait', 'fn', 'task.wait(seconds?) → elapsed'], ['cancel', 'fn', 'task.cancel(thread)'], ['synchronize', 'fn', 'task.synchronize()'], ['desynchronize', 'fn', 'task.desynchronize()']],
    debug: [['getconstant', 'fn', 'debug.getconstant(f, i)'], ['getconstants', 'fn', 'debug.getconstants(f)'], ['getupvalue', 'fn', 'debug.getupvalue(f, i)'], ['getupvalues', 'fn', 'debug.getupvalues(f)'], ['setconstant', 'fn', 'debug.setconstant(f, i, v)'], ['setupvalue', 'fn', 'debug.setupvalue(f, i, v)'], ['getstack', 'fn', 'debug.getstack(level, i?)'], ['setstack', 'fn', 'debug.setstack(level, i, v)']],
    Drawing: [['new', 'fn', 'Drawing.new(type) → DrawingObject'], ['Fonts', 'rbx', 'Drawing.Fonts.UI/System/Plex/Monospace']],
  };
  var ALL_SYMS = LUA_SYMS.concat(RBX_SYMS, UNC_SYMS);
  var acState = { open: false, items: [], active: 0, replaceStart: 0, replaceEnd: 0 };

  function acPrefixAtCaret() {
    var v = els.code.value, caret = els.code.selectionStart;
    var before = v.substring(0, caret);
    var member = before.match(/([A-Za-z_][\w]*)\.([A-Za-z_]\w*)$/);
    if (member && MEMBER_SYMS[member[1]]) {
      return { dot: true, receiver: member[1], prefix: member[2], start: caret - member[2].length, end: caret };
    }
    var word = before.match(/[A-Za-z_][\w]*$/);
    if (word && word[0].length >= 2) {
      return { dot: false, prefix: word[0], start: caret - word[0].length, end: caret };
    }
    return null;
  }
  function acFilter(ctx) {
    var p = ctx.prefix.toLowerCase();
    var source = ctx.dot ? MEMBER_SYMS[ctx.receiver] : ALL_SYMS;
    var out = [];
    for (var i = 0; i < source.length && out.length < 12; i++) {
      var item = source[i];
      var label = ctx.dot ? item[0] : item[0];
      var pos = label.toLowerCase().indexOf(p);
      if (pos === 0) out.push(item);
    }
    if (!out.length) {
      for (var j = 0; j < source.length && out.length < 8; j++) {
        var it = source[j];
        if (it[0].toLowerCase().indexOf(p) > 0) out.push(it);
      }
    }
    return out;
  }
  function acRender(items, ctx) {
    var popup = $('#ac-popup');
    popup.innerHTML = '';
    items.forEach(function (item, i) {
      var row = document.createElement('div');
      row.className = 'ac-item' + (i === acState.active ? ' active' : '');
      row.setAttribute('role', 'option');
      var label = document.createElement('span'); label.className = 'ac-label'; label.textContent = item[0];
      var kind = document.createElement('span'); kind.className = 'ac-kind ' + item[1]; kind.textContent = item[1] === 'fn' ? 'fn' : item[1];
      row.appendChild(label); row.appendChild(kind);
      row.addEventListener('mousedown', function (e) { e.preventDefault(); acState.active = i; acAccept(); });
      popup.appendChild(row);
    });
    var detail = document.createElement('div');
    detail.className = 'ac-detail';
    detail.textContent = items[acState.active] ? items[acState.active][2] : '';
    popup.appendChild(detail);
    acPosition(ctx);
    popup.hidden = false;
    acState.open = true;
  }
  function acMeasureCaret() {
    var cs = window.getComputedStyle(els.code);
    var mirror = document.querySelector('.caret-mirror');
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.className = 'caret-mirror';
      $('#editor-scroll').appendChild(mirror);
    }
    mirror.style.font = cs.font;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.style.padding = cs.padding;
    mirror.style.tabSize = cs.tabSize || '2';
    mirror.style.width = els.code.clientWidth + 'px';
    mirror.style.whiteSpace = wrapOn ? 'pre-wrap' : 'pre';
    var text = els.code.value.substring(0, els.code.selectionStart);
    mirror.textContent = '';
    mirror.appendChild(document.createTextNode(text));
    var marker = document.createElement('span');
    marker.textContent = '​';
    mirror.appendChild(marker);
    return { x: marker.offsetLeft, y: marker.offsetTop };
  }
  function acPosition(ctx) {
    var caret = acMeasureCaret();
    var gutterW = (els.gutter && els.gutter.offsetParent !== null) ? els.gutter.offsetWidth : 0;
    var x = gutterW + caret.x - els.code.scrollLeft + 2;
    var y = caret.y - els.code.scrollTop + LINE_H + 2;
    var popup = $('#ac-popup');
    popup.style.left = Math.max(4, Math.min(x, els.editorWrap.clientWidth - 260)) + 'px';
    popup.style.top = y + 'px';
  }
  function acUpdate() {
    var ctx = acPrefixAtCaret();
    if (!ctx) { acClose(); return; }
    var items = acFilter(ctx);
    if (!items.length) { acClose(); return; }
    acState.active = 0;
    acState.items = items;
    acState.replaceStart = ctx.start;
    acState.replaceEnd = ctx.end;
    acRender(items, ctx);
  }
  function acClose() {
    var popup = $('#ac-popup');
    popup.hidden = true;
    popup.innerHTML = '';
    acState.open = false;
    acState.items = [];
  }
  function acAccept() {
    var item = acState.items[acState.active];
    if (!item) { acClose(); return; }
    var label = item[0];
    var insert = label;
    var sig = item[2] || '';
    var isFn = sig.indexOf(label + '(') === 0 || sig.indexOf('(') !== -1;
    var ns = label === 'Drawing' || label === 'debug' || label === 'crypt' || label === 'cache' || label === 'task';
    if (isFn && !ns && label.indexOf('.') === -1) insert = label + '()';
    else if (item[1] === 'fn' && label.indexOf('.') !== -1) insert = label + '()';
    els.code.setRangeText(insert, acState.replaceStart, acState.replaceEnd, 'end');
    if (insert.charAt(insert.length - 1) === ')') {
      var pos = acState.replaceStart + insert.length - 1;
      els.code.selectionStart = els.code.selectionEnd = pos;
    }
    var v = els.code.value;
    if (isFn && insert.slice(-2) === '()') {
      els.code.selectionStart = els.code.selectionEnd = acState.replaceStart + insert.length - 1;
    }
    acClose();
    onInput();
    els.code.focus();
  }
  function acMove(delta) {
    if (!acState.items.length) return;
    acState.active = (acState.active + delta + acState.items.length) % acState.items.length;
    var items = acState.items;
    var popup = $('#ac-popup');
    var rows = popup.querySelectorAll('.ac-item');
    rows.forEach(function (row, i) {
      row.classList.toggle('active', i === acState.active);
    });
    var detail = popup.querySelector('.ac-detail');
    if (detail) detail.textContent = items[acState.active][2] || '';
  }

  // ---------- bracket matching: yellow boxes on the open & close pair
  var BR_OPEN = { '(': ')', '[': ']', '{': '}' };
  var BR_CLOSE = { ')': '(', ']': '[', '}': '{' };
  function scanBracket(v, from, openCh, closeCh, dir) {
    var depth = 0;
    for (var i = from; i >= 0 && i < v.length; i += dir) {
      var ch = v.charAt(i);
      if (dir > 0) {
        if (ch === openCh) depth++;
        else if (ch === closeCh) { depth--; if (depth === 0) return i; }
      } else {
        if (ch === closeCh) depth++;
        else if (ch === openCh) { depth--; if (depth === 0) return i; }
      }
      if (Math.abs(i - from) > 60000) break;
    }
    return -1;
  }
  function quoteMate(v, caret) {
    var lineStart = v.lastIndexOf('\n', caret - 1) + 1;
    var lineEnd = v.indexOf('\n', caret); if (lineEnd === -1) lineEnd = v.length;
    var quoteChars = ['"', "'"];
    var cand = [caret - 1, caret];
    for (var c = 0; c < quoteChars.length; c++) {
      var q = quoteChars[c];
      var idxs = [];
      for (var i = lineStart; i < lineEnd; i++) {
        if (v.charAt(i) !== q) continue;
        var bs = 0; for (var j = i - 1; j >= lineStart && v.charAt(j) === '\\'; j--) bs++;
        if (bs % 2 === 0) idxs.push(i);
      }
      for (var k = 0; k + 1 < idxs.length; k += 2) {
        var a = idxs[k], b = idxs[k + 1];
        if (cand.indexOf(a) !== -1 || cand.indexOf(b) !== -1) return { a: a, b: b };
      }
    }
    return null;
  }
  function bracketMate(v, caret) {
    var cand = [caret - 1, caret];
    for (var n = 0; n < cand.length; n++) {
      var i = cand[n];
      if (i < 0 || i >= v.length) continue;
      var ch = v.charAt(i);
      if (BR_OPEN[ch]) {
        var j = scanBracket(v, i, ch, BR_OPEN[ch], +1);
        return { a: i, b: j };
      }
      if (BR_CLOSE[ch]) {
        var k = scanBracket(v, i, BR_CLOSE[ch], ch, -1);
        return { a: k, b: i };
      }
    }
    return quoteMate(v, caret);
  }
  // ---------- keyword block matching: yellow boxes on if/while/for/do/function/repeat <-> end/until (elseif/else pair to the block's 'end')
  var BLOCK_KWS = { 'if': 1, 'while': 1, 'for': 1, 'do': 1, 'function': 1, 'repeat': 1 };
  var blockCache = { v: null, model: null };

  // tokenization: skip long strings, short strings, comments; emit keyword/name/num/op tokens
  function tokenizeLuau(v) {
    var tokens = [];
    var i = 0, n = v.length;
    function push(type, value, a, b) { tokens.push({ type: type, value: value, a: a, b: b }); }
    function isLongBracketAt(p) {
      // matches '[' '='* '['
      if (v.charAt(p) !== '[') return -1;
      var j = p + 1;
      while (j < n && v.charAt(j) === '=') j++;
      if (j < n && v.charAt(j) === '[') return j + 1;
      return -1;
    }
    function readLong(p) {
      var start = isLongBracketAt(p);
      if (start < 0) return -1;
      var level = start - p - 2; // number of '=' signs
      var close = ']' + new Array(level + 1).join('=') + ']';
      var end = v.indexOf(close, start);
      return end === -1 ? n : end + close.length;
    }
    while (i < n) {
      var ch = v.charAt(i);
      // whitespace
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
      // comments
      if (ch === '-' && v.charAt(i + 1) === '-') {
        var longStart = isLongBracketAt(i + 2);
        if (longStart >= 0) {
          var le = readLong(i + 2);
          push('comment', v.slice(i, le), i, le);
          i = le;
        } else {
          var eol = v.indexOf('\n', i);
          eol = eol === -1 ? n : eol;
          push('comment', v.slice(i, eol), i, eol);
          i = eol;
        }
        continue;
      }
      // long strings
      if (ch === '[') {
        var ls = isLongBracketAt(i);
        if (ls >= 0) {
          var le2 = readLong(i);
          push('str', v.slice(i, le2), i, le2);
          i = le2;
          continue;
        }
      }
      // short strings (double, single, backtick)
      if (ch === '"' || ch === "'" || ch === '`') {
        var j = i + 1;
        while (j < n) {
          var c2 = v.charAt(j);
          if (c2 === '\\') { j += 2; continue; }
          j++;
          if (c2 === ch) break;
        }
        push('str', v.slice(i, j), i, j);
        i = j;
        continue;
      }
      // numbers (rough)
      if (/[0-9]/.test(ch)) {
        var m = /^[0-9A-Za-z_\.]*/.exec(v.slice(i));
        var numTxt = m ? m[0] : ch;
        push('num', numTxt, i, i + numTxt.length);
        i += numTxt.length;
        continue;
      }
      // identifiers / keywords
      if (/[A-Za-z_]/.test(ch)) {
        var m2 = /^[A-Za-z_][A-Za-z0-9_]*/.exec(v.slice(i));
        var word = m2[0];
        push('kw', word, i, i + word.length);
        i += word.length;
        continue;
      }
      // operators / punctuation (single char is enough for our purpose)
      push('op', ch, i, i + 1);
      i++;
    }
    return tokens;
  }

  function buildBlockModel(v) {
    if (blockCache.v === v && blockCache.model) return blockCache.model;
    var tokens = tokenizeLuau(v);
    var stack = [];
    var blocks = []; // {openTok, closeTok|null, kw, elseToks:[tokIdx of elseif/else], tokIdxOpen}
    var KW = { 'if': 1, 'while': 1, 'for': 1, 'do': 1, 'function': 1, 'repeat': 1, 'elseif': 1, 'else': 1, 'end': 1, 'until': 1 };
    for (var ti = 0; ti < tokens.length; ti++) {
      var t = tokens[ti];
      if (t.type !== 'kw' || !KW[t.value]) continue;
      var kw = t.value;
      if (kw === 'while' || kw === 'for') {
        stack.push({ open: t, tokIdxOpen: ti, kw: kw, kind: 'end', needsDo: true, elseToks: [] });
      } else if (kw === 'if' || kw === 'function' || kw === 'do') {
        if (kw === 'do' && stack.length) {
          var top = stack[stack.length - 1];
          if (top.needsDo) { top.needsDo = false; top.doAlias = ti; continue; }
        }
        stack.push({ open: t, tokIdxOpen: ti, kw: kw, kind: 'end', needsDo: false, elseToks: [] });
      } else if (kw === 'repeat') {
        stack.push({ open: t, tokIdxOpen: ti, kw: kw, kind: 'until', needsDo: false, elseToks: [] });
      } else if (kw === 'elseif' || kw === 'else') {
        // attaches to the innermost if-block, if any
        for (var si = stack.length - 1; si >= 0; si--) {
          if (stack[si].kw === 'if') { stack[si].elseToks.push(ti); break; }
        }
      } else if (kw === 'end') {
        for (var sj = stack.length - 1; sj >= 0; sj--) {
          if (stack[sj].kind === 'end') {
            var blk = stack.splice(sj, 1)[0];
            blk.close = t; blk.tokIdxClose = ti;
            blocks.push(blk);
            break;
          }
        }
      } else if (kw === 'until') {
        for (var sk = stack.length - 1; sk >= 0; sk--) {
          if (stack[sk].kind === 'until') {
            var blk2 = stack.splice(sk, 1)[0];
            blk2.close = t; blk2.tokIdxClose = ti;
            blocks.push(blk2);
            break;
          }
        }
      }
    }
    if (stack.length) {
      // unterminated blocks (broken file): keep open-ended entries for potential one-sided boxing
      for (var ui = 0; ui < stack.length; ui++) stack[ui].close = null;
      blocks = blocks.concat(stack);
    }
    var model = { tokens: tokens, blocks: blocks };
    // index: which token idx opens a block
    var openIndex = {};
    for (var bi = 0; bi < blocks.length; bi++) {
      if (blocks[bi].open) openIndex[blocks[bi].tokIdxOpen] = bi;
      if (blocks[bi].close) openIndex[blocks[bi].tokIdxClose] = bi;
      var et = blocks[bi].elseToks || [];
      for (var ei = 0; ei < et.length; ei++) openIndex[et[ei]] = bi;
      if (blocks[bi].doAlias !== undefined) openIndex[blocks[bi].doAlias] = bi;
    }
    model.blockAtToken = openIndex;
    blockCache = { v: v, model: model };
    return model;
  }

  function keywordMate(v, caret) {
    var model = buildBlockModel(v);
    var tokens = model.tokens;
    if (!tokens.length) return null;
    // find the token under the caret (caret may sit just past the keyword)
    var idx = -1;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.type !== 'kw') continue;
      if (caret >= t.a && caret <= t.b) { idx = i; break; }
      if (t.a > caret) break;
    }
    if (idx < 0) return null;
    var tok = tokens[idx];
    var kw = tok.value;
    if (!BLOCK_KWS[kw] && kw !== 'end' && kw !== 'until' && kw !== 'elseif' && kw !== 'else') return null;
    var bi = model.blockAtToken[idx];
    if (bi === undefined) return null;
    var blk = model.blocks[bi];
    var openTok = blk.open, closeTok = blk.close;
    if (!openTok) return null;
    // caret on elseif/else -> pair it with the block's closing 'end'
    var srcTok = (kw === 'elseif' || kw === 'else') ? tok : openTok;
    if (!closeTok) return { a: srcTok.a, lenA: srcTok.b - srcTok.a, b: -1, lenB: 0 };
    return {
      a: srcTok.a, lenA: srcTok.b - srcTok.a,
      b: closeTok.a, lenB: closeTok.b - closeTok.a,
    };
  }

  function renderBracketMatch() {
    var layer = ensureFxLayer();
    layer.querySelectorAll('.bracket-box').forEach(function (n) { n.remove(); });
    if (wrapOn) return;
    var v = els.code.value;
    if (!v) return;
    var m = bracketMate(v, els.code.selectionStart) || keywordMate(v, els.code.selectionStart);
    if (!m) return;
    var boxes = [
      { i: m.a, len: m.lenA || 1 },
      { i: m.b, len: m.lenB || 1 },
    ];
    boxes.forEach(function (box) {
      var i = box.i;
      if (i < 0 || i === undefined) return;
      var lc = lineColOf(v, i);
      var p = contentToViewport(lc.line, lc.col);
      if (p.y < -LINE_H || p.y > els.code.clientHeight + LINE_H) return;
      var d = document.createElement('div');
      d.className = 'bracket-box';
      d.style.left = (p.x - 1.5) + 'px';
      d.style.top = (p.y - 0.5) + 'px';
      d.style.width = (getCharW() * (box.len || 1) + 3) + 'px';
      layer.appendChild(d);
    });
  }

  // ---------- find / replace
  var findState = { open: false, query: '', matches: [], index: -1 };
  function findElements() {
    return {
      bar: $('#findbar'), input: $('#find-input'), count: $('#find-count'),
      prev: $('#find-prev'), next: $('#find-next'), close: $('#find-close'),
      toggle: $('#replace-toggle'), row: $('#replace-row'),
      replaceInput: $('#replace-input'), replaceOne: $('#replace-one'), replaceAll: $('#replace-all'),
    };
  }
  function findComputeMatches() {
    var q = findState.query;
    findState.matches = [];
    if (!q) return;
    var v = els.code.value, hay = v.toLowerCase(), needle = q.toLowerCase();
    var idx = 0;
    while (true) {
      var at = hay.indexOf(needle, idx);
      if (at === -1) break;
      var lc = lineColOf(v, at);
      findState.matches.push({ start: at, end: at + q.length, line: lc.line, col: lc.col });
      idx = at + Math.max(1, q.length);
      if (findState.matches.length > 500) break;
    }
  }
  function renderFindOverlays() {
    var layer = ensureFxLayer();
    layer.querySelectorAll('.find-hit, .find-current').forEach(function (n) { n.remove(); });
    if (wrapOn) return;
    findState.matches.forEach(function (m, i) {
      var p = contentToViewport(m.line, m.col);
      if (p.y < -LINE_H || p.y > els.code.clientHeight + LINE_H) return;
      var div = document.createElement('div');
      div.className = i === findState.index ? 'find-current' : 'find-hit';
      div.style.left = p.x + 'px';
      div.style.top = p.y + 'px';
      div.style.width = (m.end - m.start) * getCharW() + 'px';
      layer.appendChild(div);
    });
  }
  function updateFindCount() {
    var elsF = findElements();
    if (!findState.query) { elsF.count.textContent = '0/0'; elsF.count.classList.remove('none'); return; }
    if (!findState.matches.length) { elsF.count.textContent = '0/' + 0; elsF.count.classList.add('none'); elsF.count.textContent = 'none'; return; }
    elsF.count.classList.remove('none');
    elsF.count.textContent = (findState.index + 1) + '/' + findState.matches.length;
  }
  function findRefresh() {
    findComputeMatches();
    if (findState.matches.length) {
      // keep selection near current caret
      var caret = els.code.selectionStart;
      var best = 0;
      for (var i = 0; i < findState.matches.length; i++) { if (findState.matches[i].start >= caret) { best = i; break; } best = i; }
      findState.index = best;
    } else {
      findState.index = -1;
    }
    renderFindOverlays();
    updateFindCount();
  }
  function findGo(delta) {
    if (!findState.matches.length) return;
    findState.index = (findState.index + delta + findState.matches.length) % findState.matches.length;
    var m = findState.matches[findState.index];
    els.code.focus();
    els.code.setSelectionRange(m.start, m.end);
    var target = Math.max(0, m.line * LINE_H + PAD_TOP - els.code.clientHeight / 2 + LINE_H);
    els.code.scrollTop = target;
    syncScroll();
    renderFindOverlays();
    updateFindCount();
    updateStatusPos();
  }
  function openFind(withReplace) {
    var elsF = findElements();
    elsF.bar.hidden = false;
    findState.open = true;
    if (withReplace) {
      elsF.row.hidden = false;
      elsF.toggle.setAttribute('aria-pressed', 'true');
      elsF.toggle.innerHTML = '&#8250;';
    }
    var v = els.code.value, s = els.code.selectionStart, e2 = els.code.selectionEnd;
    if (s !== e2) {
      var sel = v.substring(s, e2);
      if (sel.length <= 200 && sel.indexOf('\n') === -1) {
        elsF.input.value = sel;
        findState.query = sel;
        findRefresh();
      }
    } else if (elsF.input.value) {
      findState.query = elsF.input.value;
      findRefresh();
    }
    elsF.input.focus();
    elsF.input.select();
  }
  function closeFind() {
    var elsF = findElements();
    elsF.bar.hidden = true;
    findState.open = false;
    findState.matches = [];
    findState.index = -1;
    renderFindOverlays();
    els.code.focus();
  }
  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function findReplaceCurrent() {
    var elsF = findElements();
    var m = findState.matches[findState.index];
    if (!m) return;
    var repl = elsF.replaceInput.value;
    els.code.setRangeText(repl, m.start, m.end, 'select');
    onInput();
    findRefresh();
  }
  function findReplaceAll() {
    var elsF = findElements();
    var repl = elsF.replaceInput.value;
    var q = findState.query;
    if (!q || !findState.matches.length) return;
    var n = findState.matches.length;
    var lower = els.code.value.toLowerCase(), needle = q.toLowerCase();
    var offsets = [], idx = 0;
    while (true) { var at = lower.indexOf(needle, idx); if (at === -1) break; offsets.push(at); idx = at + Math.max(1, q.length); }
    for (var i = offsets.length - 1; i >= 0; i--) {
      els.code.setRangeText(repl, offsets[i], offsets[i] + q.length, 'select');
    }
    onInput();
    findRefresh();
    toast('Replaced ' + n + ' occurrence' + (n === 1 ? '' : 's'));
  }
  function wireFind() {
    var elsF = findElements();
    elsF.input.addEventListener('input', function () { findState.query = elsF.input.value; findRefresh(); });
    elsF.input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
      else if (e.key === 'Enter') { e.preventDefault(); findGo(e.shiftKey ? -1 : 1); }
      else if (e.key === 'F3') { e.preventDefault(); findGo(e.shiftKey ? -1 : 1); }
    });
    elsF.replaceInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
      else if (e.key === 'Enter') { e.preventDefault(); findReplaceCurrent(); }
    });
    elsF.next.addEventListener('click', function () { findGo(1); });
    elsF.prev.addEventListener('click', function () { findGo(-1); });
    elsF.close.addEventListener('click', closeFind);
    elsF.toggle.addEventListener('click', function () {
      var show = elsF.row.hidden;
      elsF.row.hidden = !show;
      elsF.toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
      elsF.toggle.innerHTML = show ? '&#8250;' : '&#8964;';
      if (show) elsF.replaceInput.focus(); else elsF.input.focus();
    });
    elsF.replaceOne.addEventListener('click', findReplaceCurrent);
    elsF.replaceAll.addEventListener('click', findReplaceAll);
    $('#find-btn').addEventListener('click', function () { findState.open ? closeFind() : openFind(false); });
    // close find overlays when clicking outside the bar (but not on the editor)
    document.addEventListener('mousedown', function (e) {
      if (!findState.open) return;
      if (e.target.closest('#findbar') || e.target === els.code) return;
      renderFindOverlays();
    });
  }

  function wireExtras() {
    wireFind();
    $('#wrap-btn').addEventListener('click', toggleWrap);
    $('#readonly-btn').addEventListener('click', toggleReadonly);
    $('#net-btn').addEventListener('click', toggleNetwork);

    // capture-phase keyboard handling for the new power-ups (runs before everything else)
    document.addEventListener('keydown', function (e) {
      var inCode = e.target === els.code;
      var inFind = !!(e.target && e.target.closest && e.target.closest('#findbar'));
      var modAll = e.ctrlKey || e.metaKey;
      // global shortcuts — work from anywhere in the workbench
      if (modAll && !e.altKey && e.key === 'Enter' && e.target !== els.code) { e.preventDefault(); e.stopPropagation(); runActive(); return; }
      if (modAll && !e.altKey && (e.key === 's' || e.key === 'S') && e.target !== els.code) { e.preventDefault(); e.stopPropagation(); downloadActive(); return; }
      if (modAll && !e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); e.stopPropagation(); openFind(false); return; }
      if (modAll && !e.altKey && (e.key === 'h' || e.key === 'H')) { e.preventDefault(); e.stopPropagation(); openFind(true); return; }
      if (modAll && e.altKey && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); e.stopPropagation(); toggleReadonly(); return; }
      if (modAll && e.altKey && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); e.stopPropagation(); toggleWrap(); return; }
      if (inFind) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
        return;
      }
      if (!inCode) return;
      // autocomplete navigation wins when open
      if (acState.open) {
        if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); acMove(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); acMove(-1); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); acAccept(); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); acClose(); return; }
      }
      var mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && findState.open) { e.preventDefault(); e.stopPropagation(); closeFind(); return; }

      // read-only gate
      if (isReadonly()) {
        var nav = ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Escape','Tab'];
        var isModCombo = mod && !e.altKey;
        var isPrintable = e.key.length === 1 && !mod && !e.altKey;
        if (isPrintable || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation(); readonlyNudge(); return;
        }
        if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return; }
        if (!isModCombo && nav.indexOf(e.key) === -1 && e.key !== 'F3') { /* let navigation through */ }
        return;
      }

      // auto-pairing (and skip-over / empty-pair backspace)
      if (!mod && !e.altKey && handlePairKey(e)) { e.stopPropagation(); return; }
    }, true);

    // autocomplete + find overlays on typing/scrolling
    els.code.addEventListener('input', function () { acUpdate(); });
    els.code.addEventListener('scroll', function () {
      if (acState.open) acClose();
      renderFindOverlays();
    });
    els.code.addEventListener('click', function () { acClose(); renderBracketMatch(); });
    els.code.addEventListener('keyup', renderBracketMatch);
    els.code.addEventListener('focus', renderBracketMatch);
    els.code.addEventListener('blur', function () { setTimeout(acClose, 120); });

    if (els.luaVersionSelect) {
      els.luaVersionSelect.value = luaVersion;
      els.luaVersionSelect.addEventListener('change', function () {
        var v = els.luaVersionSelect.value;
        if (v !== 'lua51' && v !== 'lua52' && v !== 'lua53' && v !== 'lua54') v = 'lua53';
        luaVersion = v;
        try { localStorage.setItem('luau-lua-version', luaVersion); } catch (e) { /* ignore */ }
        updateStatusLang();
        toast('Lua version: ' + LUA_VERSION_LABEL[luaVersion] + ' (applies to plain .lua files)');
      });
    }
    updateWrapUI();
    updateReadonlyUI();
    updateNetworkUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
