/* Luau preprocessing for the Lua 5.3 (fengari) engine.
 *
 * Lua 5.3 cannot parse Luau-only syntax that obfuscated Luau output routinely
 * uses. This tokenizer rewrites the minimum needed so Luau scripts compile:
 *
 *   0b10110 binary literals          -> decimal integer
 *   1_000_000 / 0xDEAD_BEEF / etc.  -> underscores stripped from numbers
 *   continue                         -> goto __luau_cont_N with a label injected
 *                                       at the end of the enclosing loop
 *                                       (for/while -> before `end`,
 *                                        repeat -> before `until`)
 *   for k, v in <expr> do            -> wrap <expr> as __luau_iter(<expr>)
 *                                       (emulates Luau's direct table iteration:
 *                                        a plain table in the iterator slot is
 *                                        iterated raw, like pairs())
 *
 * Everything else passes through untouched, including strings, long strings,
 * comments, goto/labels (native to Lua 5.3) and hex floats.
 *
 * `continue` inside a nested function still fails to compile (a label is not
 * visible across function boundaries), which matches Luau semantics.
 *
 * Not handled (will surface as Lua syntax errors until added):
 *   - Luau if-then-else expressions  (`local x = if a then b else c`)
 *   - compound assignment            (`x += 1`)
 *   - type annotations / Luau types  (rare in obfuscated output)
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.LuauPreprocess = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var OPEN_FRAME = { function: 1, if: 1, for: 1, while: 1, repeat: 1, do: 1 };
  var LOOP_FRAME = { for: 1, while: 1, repeat: 1 };

  function isDigit(c) { return c >= 48 && c <= 57; }
  function isNameStart(c) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95; }
  function isNameChar(c) { return isNameStart(c) || isDigit(c); }

  function matchLongBracket(src, i) {
    // i points at '[': match [=*[ ... ]=*] ; returns { end } or null
    var n = src.length, j = i + 1, eq = 0;
    while (j < n && src.charCodeAt(j) === 61 /* '=' */) { eq++; j++; }
    if (j >= n || src.charCodeAt(j) !== 91 /* '[' */) return null;
    var close = ']' + new Array(eq + 1).join('=') + ']';
    var endIdx = src.indexOf(close, j + 1);
    if (endIdx === -1) return null;
    return { end: endIdx + close.length };
  }

  function readNumber(src, i) {
    var n = src.length, j = i, c = src.charCodeAt(j);
    if (c === 46 /* '.' */) {
      // .5 form
      j++;
      while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++;
      if (src.charCodeAt(j) === 101 || src.charCodeAt(j) === 69) { // e/E
        j++;
        if (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45) j++;
        while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++;
      }
      return j;
    }
    if (c === 48 /* '0' */ && (src.charCodeAt(j + 1) === 98 || src.charCodeAt(j + 1) === 66)) { // 0b
      j += 2;
      while (j < n && ((src.charCodeAt(j) >= 48 && src.charCodeAt(j) <= 49) || src.charCodeAt(j) === 95)) j++;
      return j;
    }
    if (c === 48 && (src.charCodeAt(j + 1) === 120 || src.charCodeAt(j + 1) === 88)) { // 0x
      j += 2;
      while (j < n && isHex(src.charCodeAt(j))) j++;
      if (src.charCodeAt(j) === 46) { j++; while (j < n && isHex(src.charCodeAt(j))) j++; }
      var c2 = src.charCodeAt(j);
      if (c2 === 112 || c2 === 80) { // p/P exponent
        j++;
        if (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45) j++;
        while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++;
      }
      return j;
    }
    // decimal
    while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++;
    if (src.charCodeAt(j) === 46) { j++; while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++; }
    var e = src.charCodeAt(j);
    if (e === 101 || e === 69) { // e/E
      j++;
      if (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45) j++;
      while (j < n && (isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 95)) j++;
    }
    return j;
  }
  function isHex(c) {
    return isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102) || c === 95;
  }

  function readString(src, i) {
    var n = src.length, quote = src.charCodeAt(i), j = i + 1;
    while (j < n) {
      var c = src.charCodeAt(j);
      if (c === 92) { j += 2; continue; } // backslash escape
      if (c === quote) { return j + 1; }
      j++;
    }
    return j;
  }

  function readName(src, i) {
    var n = src.length, j = i;
    while (j < n && isNameChar(src.charCodeAt(j))) j++;
    return j;
  }

  function readComment(src, i) {
    var n = src.length;
    var longC = matchLongBracket(src, i + 2);
    if (longC) return longC.end;
    var j = src.indexOf('\n', i + 2);
    return j === -1 ? n : j;
  }

  function rewriteNumberToken(tok) {
    if (tok.indexOf('_') !== -1) tok = tok.replace(/_/g, '');
    if (/^0[bB]/.test(tok)) {
      var bin = tok.slice(2);
      var value = 0;
      try {
        value = parseInt(bin, 2);
        if (!isFinite(value)) return tok;
        return String(value);
      } catch (e) { return tok; }
    }
    return tok;
  }

  function preprocessLuau(source) {
    var n = source.length;
    var out = [];
    var frames = []; // { kind, pending: [label ids], generic: 'names'|'expr'|null }
    var contId = 0;
    var expectLoopDo = null;
    var exprCollect = null; // the for-frame currently buffering its iterator expression
    var i = 0;
    function emit(text) { (exprCollect ? exprCollect.parts : out).push(text); }

    while (i < n) {
      var c = source.charCodeAt(i);

      // comment: -- (but not a long string handled below)
      if (c === 45 && source.charCodeAt(i + 1) === 45) {
        var cEnd = readComment(source, i);
        emit(source.substring(i, cEnd));
        i = cEnd;
        continue;
      }

      // string literal
      if (c === 34 || c === 39) {
        var sEnd = readString(source, i);
        emit(source.substring(i, sEnd));
        i = sEnd;
        continue;
      }

      // long string
      if (c === 91) {
        var ls = matchLongBracket(source, i);
        if (ls) {
          emit(source.substring(i, ls.end));
          i = ls.end;
          continue;
        }
      }

      // number literal
      if (isDigit(c) || (c === 46 && isDigit(source.charCodeAt(i + 1)))) {
        var numEnd = readNumber(source, i);
        var tok = source.substring(i, numEnd);
        emit(rewriteNumberToken(tok));
        i = numEnd;
        continue;
      }

      // name / keyword
      if (isNameStart(c)) {
        var nameEnd = readName(source, i);
        var word = source.substring(i, nameEnd);
        // generic-for expression collection: buffer everything except the closing `do`
        if (word === 'do' && exprCollect && frames.length && frames[frames.length - 1] === exprCollect) {
          var collected = exprCollect.parts.join('');
          out.push('in __luau_iter(' + collected + ') ');
          out.push('do');
          var collectFrame = exprCollect;
          exprCollect = null;
          collectFrame.generic = null;
          collectFrame.parts = null;
          expectLoopDo = null; // the do belongs to the for statement
          i = nameEnd;
          continue;
        }
        if (word === 'continue') {
          var depth = -1;
          var blockedByFunction = false;
          for (var f = frames.length - 1; f >= 0; f--) {
            if (LOOP_FRAME[frames[f].kind]) { depth = f; break; }
            if (frames[f].kind === 'function') { blockedByFunction = true; break; }
          }
          if (depth >= 0) {
            var id = ++contId;
            frames[depth].pending.push(id);
            emit('goto __luau_cont_' + id);
            i = nameEnd;
            continue;
          }
          emit(word); // leave it: not inside a loop (Lua will error)
          i = nameEnd;
          continue;
        }
        // the `do` of `for ... do` / `while ... do` belongs to the loop statement,
        // it does not open a new block
        if (word === 'do' && expectLoopDo && frames[frames.length - 1] === expectLoopDo) {
          emit(word);
          expectLoopDo = null;
          i = nameEnd;
          continue;
        }
        if (word === 'in') {
          var ft = frames.length ? frames[frames.length - 1] : null;
          if (ft && ft.kind === 'for' && ft.generic === 'names') {
            // do not emit 'in' yet: buffer the iterator expression until the matching `do`
            ft.generic = 'expr';
            ft.parts = [];
            exprCollect = ft;
            i = nameEnd;
            continue;
          }
          emit(word);
          i = nameEnd;
          continue;
        }
        if (OPEN_FRAME[word]) {
          frames.push({ kind: word, pending: [], generic: (word === 'for') ? 'names' : null });
          emit(word);
          expectLoopDo = (word === 'for' || word === 'while') ? frames[frames.length - 1] : null;
          i = nameEnd;
          continue;
        }
        if (word === 'end' || word === 'until') {
          var wantKind = word === 'until' ? 'repeat' : null;
          var topFrame = frames.length ? frames[frames.length - 1] : null;
          if (topFrame && (word === 'end' ? topFrame.kind !== 'repeat' : topFrame.kind === 'repeat')) {
            frames.pop();
            if (exprCollect === topFrame) { exprCollect = null; } // unterminated expression: bail out safely
            for (var p = 0; p < topFrame.pending.length; p++) {
              emit('::__luau_cont_' + topFrame.pending[p] + ':: ');
            }
            emit(word);
            i = nameEnd;
            continue;
          }
          emit(word);
          i = nameEnd;
          continue;
        }
        emit(word);
        i = nameEnd;
        continue;
      }

      if (source[i] === '=' && frames.length) {
        // `for x = ...` is a numeric for: stop tracking it as a generic-for
        for (var cf = frames.length - 1; cf >= 0; cf--) {
          if (frames[cf].kind === 'for' && frames[cf].generic === 'names') { frames[cf].generic = null; break; }
          if (frames[cf].kind !== 'for') break;
        }
      }
      emit(source[i]);
      i++;
    }
    return out.join('');
  }

  return { preprocessLuau: preprocessLuau };
});
