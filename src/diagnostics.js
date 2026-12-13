/* Lightweight diagnostics: static lint (line-numbered) + error-message parsers.
 * Every diagnostic carries a 1-based line number. UMD, no dependencies.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Diagnostics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var OPEN = { '(': ')', '[': ']', '{': '}' };
  var CLOSE = { ')': '(', ']': '[', '}': '{' };

  function pushDiag(out, source, line, col, severity, message) {
    if (out.length >= 60) return;
    out.push({ line: Math.max(1, line | 0), col: Math.max(1, col | 0 || 1), severity: severity, message: String(message), source: source });
  }

  /* Generic bracket/string/comment scanner.
   * opts: {
   *   lineComment: '--' | '//' | '#',
   *   blockComment: ['/*','*\/'] (optional),
   *   longLua: true,        // supports --[==[ --]] and [==[ strings
   *   tripleQuote: true,    // python """ / ''' strings
   *   templateStrings: true // js `…`
   * }
   */
  function scan(source, opts, sourceTag) {
    var out = [], words = [];
    var n = source.length, i = 0, line = 1, col = 1;
    var opens = [];
    function here() { return { line: line, col: col }; }
    function advanceChar() {
      var ch = source[i];
      i++;
      if (ch === '\n') { line++; col = 1; } else col++;
    }
    function err(message, at, severity) { pushDiag(out, sourceTag, at.line, at.col, severity || 'error', message); }

    while (i < n) {
      var rest = source.slice(i);

      // Lua long comment: --[=*[ ... ]=*]
      var m;
      if (opts.longLua && (m = rest.match(/^--\[(=*)\[/))) {
        var openAt = here(), lvl = m[1];
        var closeSeq = ']' + lvl + ']';
        var ci = source.indexOf(closeSeq, i + m[0].length);
        if (ci === -1) { err('Unterminated long comment', openAt); i = n; break; }
        var end = ci + closeSeq.length;
        while (i < end) advanceChar();
        continue;
      }
      // line comment
      if (opts.lineComment && rest.indexOf(opts.lineComment) === 0) {
        var nl = source.indexOf('\n', i);
        if (nl === -1) { i = n; } else { while (i < nl) advanceChar(); }
        continue;
      }
      // block comment
      if (opts.blockComment && rest.indexOf(opts.blockComment[0]) === 0) {
        var bcOpen = here();
        var bcEnd = source.indexOf(opts.blockComment[1], i + opts.blockComment[0].length);
        if (bcEnd === -1) { err('Unterminated comment', bcOpen); i = n; break; }
        var bcStop = bcEnd + opts.blockComment[1].length;
        while (i < bcStop) advanceChar();
        continue;
      }
      // Lua long string: [=*[ ... ]=*]
      if (opts.longLua && (m = rest.match(/^\[(=*)\[/))) {
        var lsOpen = here();
        var lsClose = ']' + m[1] + ']';
        var li = source.indexOf(lsClose, i + m[0].length);
        if (li === -1) { err('Unterminated long string', lsOpen); i = n; break; }
        var lsStop = li + lsClose.length;
        while (i < lsStop) advanceChar();
        continue;
      }
      // Python triple-quoted string
      if (opts.tripleQuote && (rest.indexOf('"""') === 0 || rest.indexOf("'''") === 0)) {
        var tqOpen = here(), tq = rest.slice(0, 3);
        var ti = source.indexOf(tq, i + 3);
        if (ti === -1) { err('Unterminated triple-quoted string', tqOpen); i = n; break; }
        var tqStop = ti + 3;
        while (i < tqStop) advanceChar();
        continue;
      }
      // regular quoted string
      var quote = rest[0];
      if (quote === '"' || quote === "'" || (opts.templateStrings && quote === '`')) {
        var sOpen = here(), j = i + 1, closed = false, esc = false;
        while (j < n) {
          var ch = source[j];
          if (esc) { esc = false; j++; continue; }
          if (ch === '\\') { esc = true; j++; continue; }
          if (ch === quote) { closed = true; break; }
          if (ch === '\n') break;
          j++;
        }
        if (closed) {
          var stop = j + 1;
          while (i < stop) advanceChar();
        } else {
          err('Unterminated string', sOpen);
          while (i < n && source[i] !== '\n') advanceChar();
        }
        continue;
      }
      // word
      m = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (m) {
        words.push({ text: m[0].toLowerCase(), line: line, col: col });
        for (var w = 0; w < m[0].length; w++) advanceChar();
        continue;
      }
      // brackets
      var ch0 = rest[0];
      if (OPEN[ch0]) { opens.push({ ch: ch0, line: line, col: col }); advanceChar(); continue; }
      if (CLOSE[ch0]) {
        var want = CLOSE[ch0], top = opens[opens.length - 1];
        if (top && top.ch === want) opens.pop();
        else err("Unexpected '" + ch0 + "'", here());
        advanceChar();
        continue;
      }
      advanceChar();
    }
    for (var k = 0; k < opens.length; k++) {
      var o = opens[k];
      err("Missing closing '" + OPEN[o.ch] + "' for '" + o.ch + "' opened at line " + o.line, { line: o.line, col: o.col });
    }
    return { diagnostics: out, words: words };
  }

  var LUA_OPTS = { lineComment: '--', longLua: true };
  var JS_OPTS = { lineComment: '//', blockComment: ['/*', '*/'], templateStrings: true };
  var PY_OPTS = { lineComment: '#', tripleQuote: true };

  // ---------- Lua block keyword matching (function/if/do/repeat … end)
  function lintLuaBlocks(words, out, sourceTag) {
    var stack = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i], top;
      switch (w.text) {
        case 'function': stack.push({ kind: 'function', line: w.line, col: w.col }); break;
        case 'if': stack.push({ kind: 'if', line: w.line, col: w.col }); break;
        case 'for':
        case 'while': stack.push({ kind: 'loop-pending', line: w.line, col: w.col }); break;
        case 'do':
          top = stack[stack.length - 1];
          if (top && top.kind === 'loop-pending') top.kind = 'loop';
          else stack.push({ kind: 'do', line: w.line, col: w.col });
          break;
        case 'repeat': stack.push({ kind: 'repeat', line: w.line, col: w.col }); break;
        case 'end':
          top = stack.pop();
          if (!top) pushDiag(out, sourceTag, w.line, w.col, 'error', "unexpected 'end'");
          else if (top.kind === 'repeat') pushDiag(out, sourceTag, w.line, w.col, 'error', "'end' cannot close 'repeat' opened at line " + top.line + " (use 'until')");
          else if (top.kind === 'loop-pending') pushDiag(out, sourceTag, w.line, w.col, 'error', "'for'/'while' opened at line " + top.line + " is missing its 'do'");
          break;
        case 'until':
          top = stack.pop();
          if (!top) pushDiag(out, sourceTag, w.line, w.col, 'error', "unexpected 'until'");
          else if (top.kind !== 'repeat') { pushDiag(out, sourceTag, w.line, w.col, 'error', "'until' without 'repeat' (closes '" + top.kind + "' from line " + top.line + ")"); stack.push(top); }
          break;
        case 'else':
        case 'elseif':
          top = stack[stack.length - 1];
          if (!top || top.kind !== 'if') pushDiag(out, sourceTag, w.line, w.col, 'error', "'" + w.text + "' outside of an 'if' block");
          break;
        case 'continue':
          pushDiag(out, sourceTag, w.line, w.col, 'warn', "'continue' is a Luau keyword and is not supported by this Lua runtime");
          break;
      }
    }
    for (var j = 0; j < stack.length; j++) {
      var s = stack[j];
      if (s.kind === 'loop-pending') pushDiag(out, sourceTag, s.line, s.col, 'error', "'for'/'while' at line " + s.line + " is missing its 'do'");
      else pushDiag(out, sourceTag, s.line, s.col, 'error', "Missing 'end' for '" + s.kind + "' opened at line " + s.line);
    }
  }

  var COMPOUND = /(^|[^\w.])(\+=|-=|\*=|\/=|\.\.=|%=|\^=)/;
  function lintLuauOnly(source, out, sourceTag) {
    var lines = source.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t.indexOf('--') === 0) continue;
      var m = COMPOUND.exec(lines[i]);
      if (m) pushDiag(out, sourceTag, i + 1, (m.index || 0) + 1, 'warn', "'" + m[2] + "' is Luau-only compound assignment and is not supported by this Lua runtime");
    }
  }

  function lintLua(source) {
    var res = scan(String(source || ''), LUA_OPTS, 'lint');
    lintLuaBlocks(res.words, res.diagnostics, 'lint');
    lintLuauOnly(String(source || ''), res.diagnostics, 'lint');
    return cap(res.diagnostics);
  }
  function lintJavaScript(source) {
    source = String(source || '');
    var res = scan(source, JS_OPTS, 'lint');
    try {
      // Compile-only probe: never executes the code.
      new Function(source);
    } catch (e) {
      var line = (res.diagnostics[0] && res.diagnostics[0].line) || 1;
      pushDiag(res.diagnostics, 'lint', line, 1, 'error', (e && e.message) ? e.message : String(e));
    }
    return cap(res.diagnostics);
  }
  function lintPython(source) {
    var res = scan(String(source || ''), PY_OPTS, 'lint');
    return cap(res.diagnostics);
  }
  /* Hand-written recursive-descent JSON check: exact line/column of the
   * first problem, independent of the engine's error message format. */
  function lintJson(source) {
    source = String(source || '');
    var i = 0, line = 1, col = 1, n = source.length;
    var fail = null;
    function here() { return { line: line, col: col }; }
    function advance() { var ch = source[i]; i++; if (ch === '\n') { line++; col = 1; } else col++; }
    function skipWs() { while (i < n && /\s/.test(source[i])) advance(); }
    function bad(msg, at) { fail = { line: (at || here()).line, col: (at || here()).col, severity: 'error', message: 'Invalid JSON: ' + msg, source: 'lint' }; }
    function expectValue() {
      skipWs();
      if (i >= n) return bad('unexpected end of input');
      var ch = source[i];
      if (ch === '{') return expectObject();
      if (ch === '[') return expectArray();
      if (ch === '"') return expectString();
      if (ch === '-' || /\d/.test(ch)) return expectNumber();
      if (source.slice(i, i + 4) === 'true') { for (var a = 0; a < 4; a++) advance(); return; }
      if (source.slice(i, i + 5) === 'false') { for (var b = 0; b < 5; b++) advance(); return; }
      if (source.slice(i, i + 4) === 'null') { for (var c = 0; c < 4; c++) advance(); return; }
      bad("unexpected token '" + ch + "'");
    }
    function expectObject() {
      var openAt = here(); advance(); // {
      skipWs();
      if (source[i] === '}') { advance(); return; }
      while (i < n) {
        skipWs();
        if (source[i] !== '"') return bad('expected a string key', here());
        expectString(); if (fail) return;
        skipWs();
        if (source[i] !== ':') return bad("expected ':' after key", here());
        advance();
        expectValue(); if (fail) return;
        skipWs();
        if (source[i] === ',') { advance(); continue; }
        if (source[i] === '}') { advance(); return; }
        return bad("expected ',' or '}'", here());
      }
      bad("'{' opened at line " + openAt.line + ' is never closed');
    }
    function expectArray() {
      var openAt = here(); advance(); // [
      skipWs();
      if (source[i] === ']') { advance(); return; }
      while (i < n) {
        expectValue(); if (fail) return;
        skipWs();
        if (source[i] === ',') { advance(); continue; }
        if (source[i] === ']') { advance(); return; }
        return bad("expected ',' or ']'", here());
      }
      bad("'[' opened at line " + openAt.line + ' is never closed');
    }
    function expectString() {
      advance(); // opening quote
      while (i < n) {
        var ch = source[i];
        if (ch === '\\') { advance(); advance(); continue; }
        if (ch === '"') { advance(); return; }
        if (ch === '\n') return bad('unterminated string', here());
        advance();
      }
      bad('unterminated string');
    }
    function expectNumber() {
      var m = source.slice(i).match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/);
      if (!m) return bad('invalid number', here());
      for (var a = 0; a < m[0].length; a++) advance();
    }
    expectValue();
    if (fail) return [fail];
    skipWs();
    if (i < n) return [{ line: line, col: col, severity: 'error', message: "Invalid JSON: unexpected trailing content", source: 'lint' }];
    return [];
  }
  function lineOfOffset(source, offset) { return source.slice(0, offset).split('\n').length; }
  function colOfOffset(source, offset) { var s = source.slice(0, offset); return offset - s.lastIndexOf('\n'); }
  function cap(diags) {
    diags.sort(function (a, b) { return a.line - b.line || (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1); });
    return diags.slice(0, 60);
  }

  /* Strip a leading traceback block from a raw error dump. */
  function stripTraceback(raw) { return String(raw).replace(/\nstack traceback[\s\S]*$/i, '').trim(); }

  /* Parse a Lua chunk error: 'script.lua:12: msg' or '[string "script.lua"]:12: msg' */
  function parseLuaError(raw) {
    var cleaned = stripTraceback(raw);
    var m = cleaned.match(/^\[string "[^"]*"\]:(\d+):\s*([\s\S]+)$/);
    if (!m) m = cleaned.match(/^[^\n:]*:(\d+):\s*([\s\S]+)$/);
    if (m) return { line: +m[1], message: m[2].trim() };
    return { line: null, message: cleaned };
  }
  /* Warnings emitted by the runtime are prefixed '@<line>: msg' */
  function parseRuntimeWarn(raw) {
    var m = /^@(\d+):\s*([\s\S]*)$/.exec(String(raw));
    if (m) return { line: +m[1], message: m[2].trim() };
    return { line: null, message: String(raw) };
  }
  /* JavaScript runtime error: line from the sourceURL-tagged stack frame */
  function parseJsError(err, sourceUrl) {
    var stack = String((err && err.stack) || '');
    var re = new RegExp(escapeRegExp(sourceUrl) + ':(\\d+):(\\d+)');
    var m = re.exec(stack);
    var line = m ? +m[1] : null;
    var msg = (err && err.message) ? (err.name && err.name !== 'Error' ? err.name + ': ' + err.message : err.message) : String(err);
    return { line: line, message: msg };
  }
  function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  /* Python: Skulpt errors carry traceback entries with lineno */
  function parsePythonError(err) {
    var msg = String((err && err.toString && err.toString()) || err);
    var line = null;
    if (err && err.traceback && err.traceback.length) {
      for (var i = 0; i < err.traceback.length; i++) {
        var ln = err.traceback[i] && err.traceback[i].lineno;
        if (ln) { line = ln; break; }
      }
    }
    if (line === null) {
      var m = /line (\d+)/i.exec(msg);
      if (m) line = +m[1];
    }
    return { line: line, message: msg };
  }

  return {
    lintLua: lintLua,
    lintJavaScript: lintJavaScript,
    lintPython: lintPython,
    lintJson: lintJson,
    parseLuaError: parseLuaError,
    parseRuntimeWarn: parseRuntimeWarn,
    parseJsError: parseJsError,
    parsePythonError: parsePythonError,
  };
});
