/* Hand-written syntax highlighting for the 6 supported languages.
 * No dependencies — everything runs offline. Returns escaped HTML with <span class="tok-*">.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Highlighter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // spec: array of [tokenClass, regexSource(no outer groups)] — first matching alternative wins.
  function makeTokenizer(spec, opts) {
    opts = opts || {};
    var combined = new RegExp(
      spec.map(function (entry, i) { return '(?<g' + i + '>' + entry[1] + ')'; }).join('|'),
      'gm' + (opts.dotAll ? 's' : '')
    );
    return function highlight(code) {
      code = String(code == null ? '' : code);
      var out = '', last = 0, m;
      combined.lastIndex = 0;
      while ((m = combined.exec(code)) !== null) {
        if (m[0].length === 0) { combined.lastIndex++; continue; }
        out += escapeHtml(code.slice(last, m.index));
        var cls = null;
        for (var i = 0; i < spec.length; i++) {
          if (m.groups['g' + i] !== undefined) { cls = spec[i][0]; break; }
        }
        var text = m[0];
        if (opts.stringHint && cls === 'str') {
          // JSON: a string followed by ':' is a key
          var rest = code.slice(m.index + text.length);
          if (/^\s*:/.test(rest)) cls = 'key';
        }
        out += '<span class="tok-' + cls + '">' + escapeHtml(text) + '</span>';
        last = m.index + text.length;
      }
      out += escapeHtml(code.slice(last));
      return out;
    };
  }

  // ---------- Lua / Luau / Roblox Lua
  var LUA_KEYWORDS = 'local|function|end|if|then|else|elseif|for|while|do|repeat|until|return|break|in|not|and|or|goto|true|false|nil|continue|export|declare|type';
  var LUA_BUILTINS = [
    'print', 'warn', 'error', 'assert', 'pcall', 'xpcall', 'ipairs', 'pairs', 'next', 'select',
    'rawequal', 'rawget', 'rawset', 'rawlen', 'setmetatable', 'getmetatable', 'tonumber', 'tostring',
    'type', 'typeof', 'unpack', 'require', 'loadstring', 'tostring', 'printTable',
    'table', 'string', 'math', 'os', 'io', 'coroutine', 'utf8', 'bit32', 'package', 'collectgarbage',
  ].join('|');
  var ROBLOX_GLOBALS = [
    'game', 'workspace', 'script', 'shared', 'task', 'tick', 'elapsedTime', 'delay', 'spawn', 'wait', 'time',
    'Instance', 'Enum', 'Vector2', 'Vector3', 'CFrame', 'Color3', 'BrickColor', 'UDim', 'UDim2',
    'NumberRange', 'NumberSequence', 'NumberSequenceKeypoint', 'ColorSequence', 'ColorSequenceKeypoint',
    'Ray', 'Region3', 'TweenInfo', 'DateTime', 'Random',
  ].join('|');

  var LUA_LONG = '\\[=*\\[[\\s\\S]*?\\]=*\\]';
  var luaSpec = [
    ['comment', '--\\[=*\\[[\\s\\S]*?\\]=*\\]'],
    ['comment', '--[^\\n]*'],
    ['str', LUA_LONG],
    ['str', '"(?:\\\\.|[^"\\\\\\n])*"'],
    ['str', "'(?:\\\\.|[^'\\\\\\n])*'"],
    ['num', '0[xX][0-9a-fA-F_]+'],
    ['num', '0[bB][01_]+'],
    ['num', '\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?'],
    ['num', '\\.\\d[\\d_]*(?:[eE][+-]?\\d+)?'],
    ['kw', '\\b(?:' + LUA_KEYWORDS + ')\\b'],
    ['rbx', '\\b(?:' + ROBLOX_GLOBALS + ')\\b'],
    ['builtin', '\\b(?:' + LUA_BUILTINS + ')\\b'],
    ['fn', '[A-Za-z_]\\w*(?=\\s*\\()'],
  ];
  var highlightLua = makeTokenizer(luaSpec, { dotAll: true });

  // ---------- JavaScript
  var JS_KEYWORDS = 'const|let|var|function|return|if|else|for|while|do|break|continue|switch|case|default|try|catch|finally|throw|new|typeof|instanceof|of|in|class|extends|super|import|export|from|as|async|await|static|get|set|delete|void|yield|null|undefined|true|false|this';
  var JS_BUILTINS = 'console|Math|JSON|Object|Array|String|Number|Boolean|Date|RegExp|Error|TypeError|RangeError|Map|Set|WeakMap|WeakSet|Promise|Symbol|Proxy|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|decodeURIComponent|globalThis|window|document|fetch|setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame|require|module|exports|process|Buffer|btoa|atob|queueMicrotask';
  var jsSpec = [
    ['comment', '//[^\\n]*'],
    ['comment', '/\\*[\\s\\S]*?\\*/'],
    ['str', '"(?:\\\\.|[^"\\\\\\n])*"'],
    ['str', "'(?:\\\\.|[^'\\\\\\n])*'"],
    ['str', '`(?:\\\\.|[^`\\\\])*`'],
    ['num', '0[xX][0-9a-fA-F_]+'],
    ['num', '0[bB][01_]+'],
    ['num', '0[oO][0-7_]+'],
    ['num', '\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?'],
    ['num', '\\.\\d[\\d_]*(?:[eE][+-]?\\d+)?'],
    ['kw', '\\b(?:' + JS_KEYWORDS + ')\\b'],
    ['builtin', '\\b(?:' + JS_BUILTINS + ')\\b'],
    ['fn', '[A-Za-z_$][\\w$]*(?=\\s*\\()'],
  ];
  var highlightJs = makeTokenizer(jsSpec, { dotAll: true });

  // ---------- Python
  var PY_KEYWORDS = 'and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|match|case|True|False|None';
  var PY_BUILTINS = 'print|len|range|int|float|str|bool|list|dict|set|tuple|type|isinstance|issubclass|sum|min|max|abs|round|enumerate|zip|map|filter|sorted|reversed|any|all|chr|ord|hex|bin|oct|id|hash|dir|vars|help|input|open|super|property|staticmethod|classmethod|Exception|ValueError|TypeError|KeyError|IndexError|StopIteration';
  var pySpec = [
    ['comment', '#[^\\n]*'],
    ['str', '(?:[fFrRbBuU]{0,2})(?:"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')'],
    ['decorator', '@[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*'],
    ['num', '0[xX][0-9a-fA-F_]+'],
    ['num', '0[bB][01_]+'],
    ['num', '0[oO][0-7_]+'],
    ['num', '\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?j?'],
    ['num', '\\.\\d[\\d_]*'],
    ['kw', '\\b(?:' + PY_KEYWORDS + ')\\b'],
    ['builtin', '\\b(?:' + PY_BUILTINS + ')\\b'],
    ['fn', '[A-Za-z_]\\w*(?=\\s*\\()'],
  ];
  var highlightPy = makeTokenizer(pySpec, { dotAll: true });

  // ---------- JSON
  var jsonSpec = [
    ['str', '"(?:\\\\.|[^"\\\\])*"'],
    ['num', '-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'],
    ['literal', '\\b(?:true|false|null)\\b'],
    ['punct', '[\\{\\}\\[\\]:,]'],
  ];
  var highlightJson = makeTokenizer(jsonSpec, { dotAll: true, stringHint: true });

  var LANGS = [
    { id: 'roblox', label: 'Roblox Lua (Luau)', ext: '.lua', run: 'lua' },
    { id: 'luau', label: 'Luau', ext: '.luau', run: 'lua' },
    { id: 'lua', label: 'Lua', ext: '.lua', run: 'lua' },
    { id: 'json', label: 'JSON', ext: '.json', run: 'json' },
    { id: 'javascript', label: 'JavaScript', ext: '.js', run: 'js' },
    { id: 'python', label: 'Python', ext: '.py', run: 'py' },
  ];

  function highlight(code, lang) {
    switch (lang) {
      case 'lua': case 'luau': case 'roblox': return highlightLua(code);
      case 'javascript': return highlightJs(code);
      case 'python': return highlightPy(code);
      case 'json': return highlightJson(code);
      default: return escapeHtml(code);
    }
  }

  return { highlight: highlight, LANGS: LANGS, escapeHtml: escapeHtml };
});
