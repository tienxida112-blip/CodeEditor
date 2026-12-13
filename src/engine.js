/* Roblox API emulation engine.
 * UMD-ish module: window.RBXEngine in the browser, module.exports in Node (tests).
 * Lua VM (fengari) is loaded separately: window.fengari, or require('fengari') in Node.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.RBXEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Synchronous HTTP(S) for the opt-in 'real' network mode.
   * Returns a plain object: { ok:true, statusCode, statusText, body_b64 } or { ok:false, error }.
   * Browser: synchronous XHR (deprecated but functional; subject to CORS).
   * Node: curl via execFileSync (no CORS there). Binary-safe: body travels base64. */
  function httpRequestSync(method, url, body, headersJson) {
    var result;
    if (body != null && typeof body === 'string') body = latin1ToBytes(body);
    var headers = {};
    try { headers = JSON.parse(headersJson || '{}') || {}; } catch (e) { headers = {}; }
    var clean = {};
    for (var k in headers) {
      if (!Object.prototype.hasOwnProperty.call(headers, k)) continue;
      var name = String(k).replace(/[\r\n:]/g, '').trim();
      var value = String(headers[k]).replace(/[\r\n]/g, ' ').trim();
      if (name) clean[name] = value;
    }
    if (typeof XMLHttpRequest !== 'undefined') {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open(method, url, false); // synchronous — mirrors Roblox's blocking RequestAsync
        xhr.responseType = 'arraybuffer';
        for (var hk in clean) { try { xhr.setRequestHeader(hk, clean[hk]); } catch (e2) { /* header rejected */ } }
        try { xhr.send(body == null ? null : body); /* Uint8Array body — binary-safe */ } catch (e3) {
          return { ok: false, error: 'request failed: ' + String((e3 && e3.message) || e3) };
        }
        var status = xhr.status | 0;
        if (status === 0) {
          return { ok: false, error: 'blocked or failed (status 0). Browsers refuse cross-origin endpoints without CORS headers (e.g. pastebin raw) — such requests only work in the Node CLI, or use the virtual network stub.' };
        }
        var bytes = xhr.response ? new Uint8Array(xhr.response) : new Uint8Array(0);
        return { ok: true, statusCode: status, statusText: String(xhr.statusText || ''), body_b64: base64FromBytes(bytes) };
      } catch (e4) {
        return { ok: false, error: String((e4 && e4.message) || e4) };
      }
    }
    // Node path
    var cp;
    try { cp = require('child_process'); } catch (e5) { return { ok: false, error: 'no HTTP stack available in this host' }; }
    var args = ['-sS', '--max-time', '20', '--max-filesize', '16777216', '-X', method, '-w', '\n__RBX_STATUS:%{http_code}'];
    for (var hk2 in clean) { args.push('-H', hk2 + ': ' + clean[hk2]); }
    var curlOpts = { maxBuffer: 40 * 1024 * 1024 };
    if (body != null) { args.push('--data-binary', '@-'); curlOpts.input = Buffer.from(body); }
    args.push('--', url);
    var out;
    try { out = cp.execFileSync('curl', args, curlOpts); }
    catch (e6) {
      var msg = String((e6 && e6.message) || e6);
      return { ok: false, error: 'curl failed (no route, DNS, refused, or timeout): ' + msg.slice(0, 300) };
    }
    var marker = Buffer.from('\n__RBX_STATUS:');
    var idx = out.lastIndexOf(marker);
    if (idx === -1) return { ok: false, error: 'could not read HTTP status (curl output truncated?)' };
    var statusCode = parseInt(out.slice(idx + marker.length, idx + marker.length + 3).toString('utf8'), 10);
    if (!isFinite(statusCode)) return { ok: false, error: 'unparseable HTTP status from curl' };
    var bodyBytes = out.slice(0, idx);
    return { ok: true, statusCode: statusCode, statusText: '', body_b64: bodyBytes.toString('base64') };
  }
  function base64ToBytes(b64) {
    b64 = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
    if (typeof atob === 'function') {
      var bin = atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  function base64FromBytes(bytes) {
    var bin = '';
    var CHUNK = 8192;
    for (var i = 0; i < bytes.length; i += CHUNK) {
      var slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      for (var j = 0; j < slice.length; j++) bin += String.fromCharCode(slice[j]);
    }
    return btoa(bin);
  }

  function latin1ToBytes(s) {
    var u8 = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 0xff;
    return u8;
  }

  function getFengari() {
    if (typeof window !== 'undefined' && window.fengari) return window.fengari;
    if (typeof globalThis !== 'undefined' && globalThis.fengari) return globalThis.fengari;
    if (typeof require !== 'undefined') {
      try { return require('fengari'); } catch (e) { return null; }
    }
    return null;
  }

  function getLuauPreprocess() {
    if (typeof window !== 'undefined' && window.LuauPreprocess) return window.LuauPreprocess;
    if (typeof globalThis !== 'undefined' && globalThis.LuauPreprocess) return globalThis.LuauPreprocess;
    if (typeof require !== 'undefined') {
      try { return require('./luau.js'); } catch (e) { return null; }
    }
    return null;
  }
  // bytecode chunks start with the \x1bLua signature — never touch those bytes
  function looksLikeBytecode(src) {
    return src.charCodeAt(0) === 0x1B && src.substring(0, 4) === '\u001BLua';
  }
  var luauPre = getLuauPreprocess();
  function preprocessUserSource(src) {
    if (!luauPre || !src) return src;
    if (looksLikeBytecode(src)) return src;
    try { return luauPre.preprocessLuau(src); } catch (e) { return src; }
  }

  var PRINT_PREFIX = { print: '', warn: '\x1b[0m', error: '', info: '' };

  /* SHA-256 (pure JS, public-domain-style implementation) + random bytes. */
  function sha256Hex(input) {
    var K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var msg = unescape(encodeURIComponent(String(input)));
    var bitLen = msg.length * 8;
    msg += '\x80';
    while ((msg.length % 64) !== 56) msg += '\x00';
    for (var i = 7; i >= 0; i--) msg += String.fromCharCode((bitLen / Math.pow(2, i * 8)) & 0xff);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    function shr(x, n) { return x >>> n; }
    var w = new Array(64);
    for (var offset = 0; offset < msg.length; offset += 64) {
      for (var t = 0; t < 16; t++) {
        var j = offset + t * 4;
        w[t] = ((msg.charCodeAt(j) << 24) | (msg.charCodeAt(j + 1) << 16) | (msg.charCodeAt(j + 2) << 8) | msg.charCodeAt(j + 3)) | 0;
      }
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ shr(w[t - 15], 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ shr(w[t - 2], 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (var i2 = 0; i2 < 8; i2++) out += ('00000000' + (H[i2] >>> 0).toString(16)).slice(-8);
    return out;
  }

  /* MD5 (pure JS, 32-bit ops) */
  function md5Hex(input) {
    var s = unescape(encodeURIComponent(String(input)));
    var bytes = [];
    for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xff);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var lo = bitLen >>> 0, hi = Math.floor(bitLen / 4294967296) >>> 0;
    for (var i = 0; i < 4; i++) bytes.push((lo >>> (8 * i)) & 0xff);
    for (var i = 0; i < 4; i++) bytes.push((hi >>> (8 * i)) & 0xff);
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    var S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    var K = [];
    for (var i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    function rol(x, n) { return (x << n) | (x >>> (32 - n)); }
    for (var offset = 0; offset < bytes.length; offset += 64) {
      var M = [];
      for (var j = 0; j < 16; j++) {
        var q = offset + j * 4;
        M[j] = (bytes[q] | (bytes[q + 1] << 8) | (bytes[q + 2] << 16) | (bytes[q + 3] << 24)) | 0;
      }
      var A = a0, B = b0, C = c0, D = d0;
      for (var i2 = 0; i2 < 64; i2++) {
        var F, g;
        if (i2 < 16) { F = (B & C) | (~B & D); g = i2; }
        else if (i2 < 32) { F = (D & B) | (~D & C); g = (5 * i2 + 1) % 16; }
        else if (i2 < 48) { F = B ^ C ^ D; g = (3 * i2 + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i2) % 16; }
        var tmp = D; D = C; C = B;
        B = (B + rol((A + F + K[i2] + M[g]) | 0, S[i2])) | 0;
        A = tmp;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    function hexLE(x) {
      var out = '';
      for (var i = 0; i < 4; i++) out += ('0' + ((x >>> (8 * i)) & 0xff).toString(16)).slice(-2);
      return out;
    }
    return hexLE(a0) + hexLE(b0) + hexLE(c0) + hexLE(d0);
  }

  /* SHA-384 / SHA-512 (pure JS, BigInt, 64-bit words) */
  var SHA512_K = [
    0x428a2f98d728ae22n,0x7137449123ef65cdn,0xb5c0fbcfec4d3b2fn,0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n,0x59f111f1b605d019n,0x923f82a4af194f9bn,0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n,0x12835b0145706fben,0x243185be4ee4b28cn,0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn,0x80deb1fe3b1696b1n,0x9bdc06a725c71235n,0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n,0xefbe4786384f25e3n,0x0fc19dc68b8cd5b5n,0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n,0x4a7484aa6ea6e483n,0x5cb0a9dcbd41fbd4n,0x76f988da831153b5n,
    0x983e5152ee66dfabn,0xa831c66d2db43210n,0xb00327c898fb213fn,0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n,0xd5a79147930aa725n,0x06ca6351e003826fn,0x142929670a0e6e70n,
    0x27b70a8546d22ffcn,0x2e1b21385c26c926n,0x4d2c6dfc5ac42aedn,0x53380d139d95b3dfn,
    0x650a73548baf63den,0x766a0abb3c77b2a8n,0x81c2c92e47edaee6n,0x92722c851482353bn,
    0xa2bfe8a14cf10364n,0xa81a664bbc423001n,0xc24b8b70d0f89791n,0xc76c51a30654be30n,
    0xd192e819d6ef5218n,0xd69906245565a910n,0xf40e35855771202an,0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n,0x1e376c085141ab53n,0x2748774cdf8eeb99n,0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n,0x4ed8aa4ae3418acbn,0x5b9cca4f7763e373n,0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn,0x78a5636f43172f60n,0x84c87814a1f0ab72n,0x8cc702081a6439ecn,
    0x90befffa23631e28n,0xa4506cebde82bde9n,0xbef9a3f7b2c67915n,0xc67178f2e372532bn,
    0xca273eceea26619cn,0xd186b8c721c0c207n,0xeada7dd6cde0eb1en,0xf57d4f7fee6ed178n,
    0x06f067aa72176fban,0x0a637dc5a2c898a6n,0x113f9804bef90daen,0x1b710b35131c471bn,
    0x28db77f523047d84n,0x32caab7b40c72493n,0x3c9ebe0a15c9bebcn,0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n,0x597f299cfc657e2an,0x5fcb6fab3ad6faecn,0x6c44198c4a475817n];
  var SHA512_MASK64 = 0xffffffffffffffffn;
  function rotr64(x, n) { return ((x >> BigInt(n)) | (x << BigInt(64 - n))) & SHA512_MASK64; }
  function sha384Or512Hex(input, for384) {
    var s = unescape(encodeURIComponent(String(input)));
    var bytes = [];
    for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xff);
    var bitLen = BigInt(bytes.length) * 8n;
    bytes.push(0x80);
    while (bytes.length % 128 !== 112) bytes.push(0);
    for (var i = 0; i < 8; i++) bytes.push(0); // 128-bit length: high 64 bits zero (our inputs are small)
    for (var i = 7; i >= 0; i--) bytes.push(Number((bitLen >> BigInt(i * 8)) & 0xffn));
    var H = for384
      ? [0xcbbb9d5dc1059ed8n,0x629a292a367cd507n,0x9159015a3070dd17n,0x152fecd8f70e5939n,0x67332667ffc00b31n,0x8eb44a8768581511n,0xdb0c2e0d64f98fa7n,0x47b5481dbefa4fa4n]
      : [0x6a09e667f3bcc908n,0xbb67ae8584caa73bn,0x3c6ef372fe94f82bn,0xa54ff53a5f1d36f1n,0x510e527fade682d1n,0x9b05688c2b3e6c1fn,0x1f83d9abfb41bd6bn,0x5be0cd19137e2179n];
    var w = new Array(80);
    for (var offset = 0; offset < bytes.length; offset += 128) {
      for (var t = 0; t < 16; t++) {
        var q = offset + t * 8;
        var v = 0n;
        for (var k = 0; k < 8; k++) v = (v << 8n) | BigInt(bytes[q + k]);
        w[t] = v;
      }
      for (t = 16; t < 80; t++) {
        var s0 = rotr64(w[t - 15], 1) ^ rotr64(w[t - 15], 8) ^ (w[t - 15] >> 7n);
        var s1 = rotr64(w[t - 2], 19) ^ rotr64(w[t - 2], 61) ^ (w[t - 2] >> 6n);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) & SHA512_MASK64;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 80; t++) {
        var S1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
        var ch = (e & f) ^ ((~e & SHA512_MASK64) & g);
        var temp1 = (h + S1 + ch + SHA512_K[t] + w[t]) & SHA512_MASK64;
        var S0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) & SHA512_MASK64;
        h = g; g = f; f = e; e = (d + temp1) & SHA512_MASK64; d = c; c = b; b = a; a = (temp1 + temp2) & SHA512_MASK64;
      }
      H[0] = (H[0] + a) & SHA512_MASK64; H[1] = (H[1] + b) & SHA512_MASK64; H[2] = (H[2] + c) & SHA512_MASK64; H[3] = (H[3] + d) & SHA512_MASK64;
      H[4] = (H[4] + e) & SHA512_MASK64; H[5] = (H[5] + f) & SHA512_MASK64; H[6] = (H[6] + g) & SHA512_MASK64; H[7] = (H[7] + h) & SHA512_MASK64;
    }
    var words = for384 ? 6 : 8;
    var out = '';
    for (var i2 = 0; i2 < words; i2++) out += ('0000000000000000' + H[i2].toString(16)).slice(-16);
    return out;
  }
  function sha384Hex(input) { return sha384Or512Hex(input, true); }
  function sha512Hex(input) { return sha384Or512Hex(input, false); }

  function createFengariSession(opts) {
    var fengari = getFengari();
    if (!fengari) throw new Error('Lua VM (fengari) is not loaded.');
    var lua = fengari.lua, lauxlib = fengari.lauxlib, lualib = fengari.lualib;
    var to_luastring = fengari.to_luastring, to_jsstring = fengari.to_jsstring;
    var onOutput = opts.onOutput || function () {};
    var apiData = opts.apiData, runtime = opts.runtime;

    var L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);

    function pushc(name, fn) {
      lua.lua_pushcfunction(L, fn);
      lua.lua_setglobal(L, to_luastring(name));
    }
    function luaStringToJs(p, maxLen) {
      if (p === null || p === undefined) return '';
      try { return to_jsstring(p, 0, maxLen == null ? p.length : Math.min(p.length, maxLen), true); }
      catch (e) { return '<unprintable>'; }
    }
    function stackString(state, idx) {
      var p = lua.lua_tolstring(state, idx);
      if (p === null || p === undefined) return '<unprintable>';
      return luaStringToJs(p);
    }
    function pop(n) { lua.lua_pop(L, n); }

    pushc('__js_print', function (state) {
      var msg = stackString(state, 1);
      onOutput('print', msg);
      return 0;
    });
    pushc('__js_warn', function (state) {
      var msg = stackString(state, 1);
      onOutput('warn', msg);
      return 0;
    });
    function randomBytesHex(n) {
      var arr = null;
      try {
        var c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : ((typeof globalThis !== 'undefined' && globalThis.crypto) || null);
        if (c && c.getRandomValues) { arr = c.getRandomValues(new Uint8Array(n)); }
      } catch (e) { arr = null; }
      var hex = '';
      if (arr) {
        for (var i = 0; i < arr.length; i++) hex += ('0' + arr[i].toString(16)).slice(-2);
        return hex;
      }
      for (var j = 0; j < n; j++) hex += ('0' + Math.floor(Math.random() * 256).toString(16)).slice(-2);
      return hex;
    }
    pushc('__js_random_bytes_hex', function (state) {
      var n = lua.lua_tonumber(state, 1) || 16;
      n = Math.max(0, Math.min(1024, Math.floor(n)));
      lua.lua_pushstring(state, to_luastring(randomBytesHex(n)));
      return 1;
    });
    pushc('__js_sha256_hex', function (state) {
      lua.lua_pushstring(state, to_luastring(sha256Hex(stackString(state, 1))));
      return 1;
    });
    pushc('__js_md5_hex', function (state) {
      lua.lua_pushstring(state, to_luastring(md5Hex(stackString(state, 1))));
      return 1;
    });
    pushc('__js_sha384_hex', function (state) {
      lua.lua_pushstring(state, to_luastring(sha384Hex(stackString(state, 1))));
      return 1;
    });
    // Multiple return values (no JSON in the hot path — payloads can be megabytes):
    // success: true, statusCode, statusText, bodyBytes (binary-safe Lua string)
    // failure: false, error
    pushc('__js_http_request', function (state) {
      var method = stackString(state, 1) || 'GET';
      var url = stackString(state, 2) || '';
      var hasBody = lua.lua_type(state, 3) !== lua.LUA_TNIL;
      var body = hasBody ? stackString(state, 3) : null;
      var headersJson = (lua.lua_type(state, 4) !== lua.LUA_TNIL) ? stackString(state, 4) : '{}';
      var result;
      try { result = httpRequestSync(method, url, body, headersJson); }
      catch (e) { result = { ok: false, error: String((e && e.message) || e) }; }
      if (!result || result.ok === false) {
        lua.lua_pushboolean(state, false);
        lua.lua_pushstring(state, to_luastring(String((result && result.error) || 'unknown error')));
        return 2;
      }
      var bytes = base64ToBytes(result.body_b64 || '');
      lua.lua_pushboolean(state, true);
      lua.lua_pushnumber(state, result.statusCode | 0);
      lua.lua_pushstring(state, to_luastring(String(result.statusText || '')));
      lua.lua_pushlstring(state, bytes, bytes.length);
      return 4;
    });
    pushc('__js_preprocess_luau', function (state) {
      var src = stackString(state, 1);
      lua.lua_pushstring(state, to_luastring(preprocessUserSource(src)));
      return 1;
    });
    pushc('__js_sha512_hex', function (state) {
      lua.lua_pushstring(state, to_luastring(sha512Hex(stackString(state, 1))));
      return 1;
    });

    // Load the generated API dump, capture it into global __API_DATA.
    function loadApiData() {
      var chunk = to_luastring(apiData);
      var ok = lauxlib.luaL_loadbuffer(L, chunk, chunk.length, to_luastring('api-data'));
      if (ok !== 0) {
        var err = stackString(L, -1); pop(1);
        return { ok: false, error: 'API data failed to parse: ' + err };
      }
      var rc = lua.lua_pcall(L, 0, 1, 0);
      if (rc !== 0) {
        var err2 = stackString(L, -1); pop(1);
        return { ok: false, error: 'API data failed to build: ' + err2 };
      }
      lua.lua_setglobal(L, to_luastring('__API_DATA'));
      return { ok: true };
    }

    // Error handler: appends a Lua stack traceback to the error message.
    // Only used for user chunks; keeps prelude errors noise-free.
    var tracebackHandler = null;
    var callTraceRing = null;
    function installCallTrace() {
      if (callTraceRing) return;
      var ring = [];
      callTraceRing = ring;
      var callCount = 0;
      var lastSnap = 0;
      lua.lua_sethook(L, function (Ls, ar) {
        try {
          if (ar && (ar.event === lua.LUA_HOOKCALL || ar.event === lua.LUA_HOOKTAILCALL)) {
            callCount++;
            if (process && process.env && process.env.CALLTRACE_SNAPSHOT && callCount - lastSnap >= 3000000) {
              lastSnap = callCount;
              console.error('[snapshot ' + callCount + '] ' + ring.slice(-16).join(' -> '));
            }
            var entry = '?';
            try {
              var st = lua.lua_getinfo(Ls, 'nSl', ar);
              var src = ar.short_src ? luaStringToJs(ar.short_src) : '?';
              var line = typeof ar.linedefined === 'number' ? ar.linedefined : -1;
              var nm = ar.name ? luaStringToJs(ar.name) : null;
              entry = src + ':' + line + (nm ? ' ' + nm : (ar.namewhat === 'local' ? ' (local)' : ''));
            } catch (e2) { entry = '<getinfo fail>'; }
            ring.push(entry);
            if (ring.length > 150) ring.shift();
          }
        } catch (e) { /* never break the VM from the hook */ }
      }, lua.LUA_MASKCALL, 0);
    }
    function ensureTracebackHandler() {
      if (tracebackHandler) return tracebackHandler;
      function fmtStackValue(state) {
        // reads and formats the value on top of the stack (does not pop it)
        var t = lua.lua_type(state, -1);
        if (t === lua.LUA_TNUMBER) return String(lua.lua_tonumber(state, -1));
        if (t === lua.LUA_TSTRING) return '"' + String(luaStringToJs(lua.lua_tostring(state, -1)) || '').slice(0, 40) + '"';
        if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(state, -1) ? 'true' : 'false';
        if (t === lua.LUA_TNIL) return 'nil';
        if (t === lua.LUA_TFUNCTION) return 'function';
        if (t === lua.LUA_TTABLE) {
          var tc = lua.lua_gettop(state);
          try {
            var keys = [];
            lua.lua_pushnil(state);
            var iter = 0;
            while (keys.length < 42 && iter++ < 200 && lua.lua_next(state, tc) === 1) {
              var ktype = lua.lua_type(state, -2);
              var kstr;
              if (ktype === lua.LUA_TSTRING) kstr = luaStringToJs(lua.lua_tostring(state, -2));
              else if (ktype === lua.LUA_TNUMBER) kstr = String(lua.lua_tonumber(state, -2));
              else kstr = '<' + (lua.lua_typename ? String(lua.lua_typename(state, ktype)) : ktype) + '>';
              var vtype = lua.lua_type(state, -1);
              var vtxt = '';
              if (vtype === lua.LUA_TSTRING) vtxt = '="' + (luaStringToJs(lua.lua_tostring(state, -1)) || '').slice(0, 24) + '"';
              else if (vtype === lua.LUA_TNUMBER) vtxt = '=' + lua.lua_tonumber(state, -1);
              else if (vtype === lua.LUA_TBOOLEAN) vtxt = '=' + (lua.lua_toboolean(state, -1) ? 't' : 'f');
              else if (vtype === lua.LUA_TFUNCTION) vtxt = '=function';
              else if (vtype === lua.LUA_TTABLE) vtxt = '=table';
              keys.push(String(kstr).slice(0, 30) + vtxt);
              lua.lua_pop(state, 1);
            }
            // one-level metatable dump for table values
            var mtTxt = '';
            try {
              if (lua.lua_getmetatable && lua.lua_getmetatable(state, tc) === 1) {
                var mkeys = [];
                lua.lua_pushnil(state);
                var miter = 0;
                while (mkeys.length < 42 && miter++ < 200 && lua.lua_next(state, tc + 1) === 1) {
                  var mk = lua.lua_type(state, -2);
                  var mkstr = mk === lua.LUA_TSTRING ? String(luaStringToJs(lua.lua_tostring(state, -2))) : (mk === lua.LUA_TNUMBER ? String(lua.lua_tonumber(state, -2)) : '<' + mk + '>');
                  var mv = lua.lua_type(state, -1);
                  var mvtxt = mv === lua.LUA_TFUNCTION ? 'function' : (mv === lua.LUA_TTABLE ? 'table' : (mv === lua.LUA_TSTRING ? '"' + (luaStringToJs(lua.lua_tostring(state, -1)) || '').slice(0, 20) + '"' : (mv === lua.LUA_TNUMBER ? String(lua.lua_tonumber(state, -1)) : '<' + mv + '>')));
                  mkeys.push(String(mkstr).slice(0, 30) + '=' + mvtxt);
                  lua.lua_pop(state, 1);
                }
                lua.lua_pop(state, 1);
                mtTxt = ' metatable{' + mkeys.join(',') + '}';
              }
            } catch (e) { mtTxt = ' metatable-dump-error:' + String(e && e.message || e); }
            // explicit integer-key probe 1..46 — pair iteration can lie (see dead entries)
            var ints = [];
            try {
              for (var i2 = 1; i2 <= 46; i2++) {
                lua.lua_rawgeti(state, tc, i2);
                var t2 = lua.lua_type(state, -1);
                if (t2 !== lua.LUA_TNIL) {
                  var tname = lua.lua_typename ? String(lua.lua_typename(state, t2)) : String(t2);
                  ints.push(i2 + ':' + tname);
                }
                lua.lua_pop(state, 1);
              }
            } catch (e) { ints.push('intprobe-error:' + String(e && e.message || e)); lua.lua_settop(state, tc); }
            lua.lua_settop(state, tc);
            return 'table{' + keys.join(',') + '} intkeys[' + ints.join(',') + '] tid-' + (t && t.__log_id ? t.__log_id : '?');
          } catch (e) { lua.lua_settop(state, tc); return 'table'; }
        }
        return lua.lua_typename ? String(lua.lua_typename(state, t)) : ('type:' + t);
      }
      function localValue(state, ar, n) {
        var nameC = lua.lua_getlocal(state, ar, n);
        if (nameC == null) return null; // no local at index n (nothing pushed)
        var val = fmtStackValue(state);
        var nm;
        try { nm = luaStringToJs(nameC) || String(nameC); } catch (e) { nm = String(nameC); }
        pop(1);
        return nm + '=' + String(val).slice(0, 70);
      }
      function upvalueDump(state, ar) {
        // pushes the closure with getinfo 'f', reads its upvalues, pops it
        var base = lua.lua_gettop(state);
        try {
          lua.lua_getinfo(state, 'f', ar);
          var fi = lua.lua_gettop(state);
          if (fi === base) return null; // getinfo did not push a function
          var ups = [];
          for (var i = 1; i <= 14; i++) {
            var nmC = lua.lua_getupvalue(state, fi, i);
            if (nmC == null) break;
            var nm2;
            try { nm2 = luaStringToJs(nmC) || '?'; } catch (e) { nm2 = '?'; }
            var v2 = fmtStackValue(state);
            ups.push(nm2 + '=' + String(v2).slice(0, 60));
            pop(1);
          }
          lua.lua_settop(state, base);
          return ups.length ? ups.join(', ').slice(0, 900) : null;
        } catch (e) { lua.lua_settop(state, base); return 'upvalue dump error: ' + String(e && e.message || e); }
      }
      tracebackHandler = function (state) {
        var msg = stackString(state, -1);
        var lines = [String(msg), 'stack traceback:'];
        for (var level = 0; level < 96; level++) {
          var ar = {};
          if (!lua.lua_getstack(state, level, ar)) break;
          lua.lua_getinfo(state, 'nSl', ar);
          var srcName = ar.short_src ? luaStringToJs(ar.short_src) : '?';
          if (srcName === '[C]' || srcName === '[JS]') { lines.push('\t[C]' + (fnName ? " in '" + fnName + "'" : '')); continue; }
          var ln = typeof ar.currentline === 'number' ? ar.currentline : -1;
          var fnName = ar.name ? luaStringToJs(ar.name) : null;
          lines.push('\t' + srcName + ':' + ln + (fnName ? " in '" + fnName + "'" : ''));
          if (/script\.lua|loadstring/.test(srcName)) {
            var locals = [];
            for (var n = 1; n <= 32; n++) {
              var top0 = lua.lua_gettop(state);
              var s = null;
              try { s = localValue(state, ar, n); } catch (e) { lua.lua_settop(state, top0); lines.push('\t  localdump error: ' + String(e && e.message || e)); break; }
              if (s == null) break;
              locals.push(s);
            }
            if (locals.length) lines.push('\t  locals: ' + locals.join(', ').slice(0, 1500));
            var ups = upvalueDump(state, ar);
            if (ups) lines.push('\t  upvalues: ' + ups);
            try {
              // identify whether '(for generator)' IS one of the frame's named locals
              var frameInfo = [];
              for (var n2 = 1; n2 <= 40; n2++) {
                var nm3 = lua.lua_getlocal(state, ar, n2);
                if (nm3 == null) break;
                var nmText;
                try { nmText = luaStringToJs(nm3) || String(nm3); } catch (e) { nmText = String(nm3); }
                frameInfo.push({ n: n2, name: nmText, type: lua.lua_type(state, -1) });
                pop(1);
              }
              var genEntry = null;
              for (var fi2 = 0; fi2 < frameInfo.length; fi2++) {
                if (frameInfo[fi2].name === '(for generator)') { genEntry = frameInfo[fi2]; break; }
              }
              if (genEntry) {
                var baseIdx = lua.lua_gettop(state);
                var matches = [];
                for (var gm = 0; gm < frameInfo.length; gm++) {
                  var cand = frameInfo[gm];
                  if (cand === genEntry) continue;
                  if (cand.type !== lua.LUA_TTABLE && cand.type !== lua.LUA_TFUNCTION) continue;
                  var a = lua.lua_getlocal(state, ar, genEntry.n);
                  var b2 = lua.lua_getlocal(state, ar, cand.n);
                  if (a != null && b2 != null) {
                    var eq = lua.lua_rawequal(state, -2, -1);
                    if (eq) matches.push(cand.name || ('#' + cand.n));
                  }
                  lua.lua_settop(state, baseIdx);
                }
                if (matches.length) lines.push('\t  generator-identity: (for generator) == ' + matches.join(' == '));
                // deep-dump the generator table: value at key 1 and its metatable/__call
                var gx = lua.lua_getlocal(state, ar, genEntry.n);
                if (gx != null && lua.lua_type(state, -1) === lua.LUA_TTABLE) {
                  var gtIdx = lua.lua_gettop(state);
                  lua.lua_rawgeti(state, gtIdx, 1);
                  var innerType = lua.lua_type(state, -1);
                  var innerDesc = fmtStackValue(state);
                  lines.push('\t  generator[1] (' + (lua.lua_typename ? String(lua.lua_typename(state, innerType)) : innerType) + '): ' + String(innerDesc).slice(0, 200));
                  if ((innerType === lua.LUA_TTABLE) && lua.lua_getmetatable && lua.lua_getmetatable(state, -1) === 1) {
                    var mtp = lua.lua_gettop(state);
                    lua.lua_pushstring(state, to_luastring('__call'));
                    lua.lua_rawget(state, mtp);
                    var callType = lua.lua_type(state, -1);
                    lines.push('\t  generator[1].metatable.__call = ' + (lua.lua_typename ? String(lua.lua_typename(state, callType)) : callType));
                    lua.lua_settop(state, gtIdx + 1); // keep inner, drop mt and __call (inner is at gtIdx+1)
                  } else {
                    lines.push('\t  generator[1].metatable = none');
                  }
                  lua.lua_settop(state, baseIdx);
                }
              }
            } catch (ge) { try { lua.lua_settop(state, 0); } catch (e2) {} lines.push('\t  generator-analysis error: ' + String(ge && ge.message || ge)); }
          }
        }
        if (callTraceRing && callTraceRing.length) {
          lines.push('last calls (oldest to newest):');
          lines.push('\t' + callTraceRing.slice(-60).join(' -> ').slice(0, 3000));
        }
        lua.lua_pushstring(state, to_luastring(lines.join('\n')));
        return 1;
      };
      return tracebackHandler;
    }

    function loadChunk(src, chunkname, optsTrace) {
      if (optsTrace) src = preprocessUserSource(src);
      var chunk = to_luastring(src);
      var err, ok = lauxlib.luaL_loadbuffer(L, chunk, chunk.length, to_luastring(chunkname || 'script.lua'));
      if (ok !== 0) {
        err = stackString(L, -1); pop(1);
        return { ok: false, error: err };
      }
      var errfunc = 0;
      if (optsTrace) {
        var top = lua.lua_gettop(L);
        lua.lua_pushcfunction(L, ensureTracebackHandler());
        lua.lua_insert(L, top); // handler below the chunk frame
        errfunc = top;
      }
      // reset the instruction budget for this chunk if the environment installed it
      var prc = lua.lua_pcall(L, 0, 0, errfunc);
      if (prc !== 0) {
        err = stackString(L, -1); pop(1);
        // drop the consumed handler slot if it is still on the stack (it cannot be)
        return { ok: false, error: err };
      }
      return { ok: true };
    }

    function tryResetBudget() {
      loadChunk('if __rbx_install_limit then __rbx_install_limit() end');
    }

    var boot = loadApiData();
    if (!boot.ok) { onOutput('error', boot.error); }
    var runtimeBoot = boot.ok ? loadChunk(runtime, 'rbx-runtime') : { ok: false, error: boot.error };

    function runEnvHook(src) {
      loadChunk('do local ok, err = pcall(function() ' + src + ' end) if not ok then __js_warn("(env) " .. tostring(err)) end end');
    }

    function formatError(err) {
      if (!err) return 'unknown error';
      return String(err);
    }

    var session = {
      ready: !!runtimeBoot.ok,
      bootError: runtimeBoot.ok ? null : formatError(runtimeBoot.error),
      checkSyntax: function (source) {
        if (!runtimeBoot.ok) return { ok: false, error: session.bootError };
        var pre = null;
        try { pre = preprocessUserSource(String(source)); } catch (e) { pre = String(source); }
        var chunk = to_luastring(pre);
        var ok = lauxlib.luaL_loadbuffer(L, chunk, chunk.length, to_luastring('check.lua'));
        if (ok !== 0) { var err = stackString(L, -1); pop(1); return { ok: false, error: err }; }
        pop(1);
        return { ok: true };
      },

      run: function (source, runOpts) {
        if (!runtimeBoot.ok) return { ok: false, error: session.bootError };
        tryResetBudget();
        if (runOpts && runOpts.callTrace) installCallTrace();
        if (runOpts && runOpts.compatUnknownMembers) {
          runEnvHook('__rbx_compat_unknown_members = true');
        }
        if (runOpts && runOpts.debugAccess) {
          runEnvHook('__rbx_debug_access = true');
        }
        if (runOpts && runOpts.networkStub) {
          runEnvHook('__rbx_network_mode = \'stub\'');
        }
        if (runOpts && runOpts.networkReal) {
          runEnvHook('__rbx_network_mode = \'real\'');
        }
        if (runOpts && runOpts.pcallLog) {
          runEnvHook('__rbx_debug_pcall = true');
        }
        if (runOpts && runOpts.setfenvDump) {
          runEnvHook('__rbx_debug_setfenv = true');
        }
        if (runOpts && runOpts.maxSteps) {
          runEnvHook('__rbx_set_max_steps(' + Math.floor(Number(runOpts.maxSteps)) + ')');
        }
        var res = loadChunk(source, 'script.lua', true);
        runEnvHook('__rbx_pump()');
        if (res.ok) runEnvHook('__fire_game_loaded()');
        runEnvHook('__rbx_pump()');
        if (!res.ok) onOutput('error', res.error);
        return { ok: res.ok, error: res.ok ? null : res.error };
      },

      evalChunk: function (source, runOpts) {
        // REPL: try to evaluate as an expression first ("return <expr>"), fall back to statements.
        if (!runtimeBoot.ok) return { ok: false, error: session.bootError };
        tryResetBudget();
        if (runOpts && runOpts.compatUnknownMembers) runEnvHook('__rbx_compat_unknown_members = true');
        if (runOpts && runOpts.networkStub) runEnvHook("__rbx_network_mode = 'stub'");
        if (runOpts && runOpts.networkReal) runEnvHook("__rbx_network_mode = 'real'");
        var expr = 'return ' + source;
        var probe = lauxlib.luaL_loadstring(L, to_luastring(expr));
        if (probe === 0) {
          pop(1);
          var res = loadChunk('local results = {pcall(function() return ' + source + ' end)}; if results[1] then for i=2,#results do __js_print(tostring(results[i])) end else __js_warn(tostring(results[2])) end');
          runEnvHook('__rbx_pump()');
          return { ok: res.ok, error: res.ok ? null : res.error };
        }
        pop(1); // pop the syntax error from the probe
        // REPL convenience: promote top-of-line locals to globals so they persist across entries
        var repl = source.replace(/(^|\n)local\s+/g, '$1');
        var res2 = loadChunk(repl);
        runEnvHook('__rbx_pump()');
        if (!res2.ok) onOutput('error', res2.error);
        return { ok: res2.ok, error: res2.ok ? null : res2.error };
      },

      close: function () {
        try { lua.lua_close(L); } catch (e) { /* fengari may already have torn down */ }
      },
    };
    return session;
  }

  /* ============================================================ multi-engine backends
   * Lua 5.1 / 5.4 run on wasmoon (real PUC Lua compiled to WASM).
   * Luau runs on luau-web (Roblox-accurate syntax and stdlib).
   * All backends expose the same session API as the fengari one. Every backend
   * is async from the caller's perspective (createSession always returns a Promise). */
  function printableJs(m) {
    if (m === null || m === undefined) return 'nil';
    return String(m);
  }
  function isProbablyNode() {
    return typeof process !== 'undefined' && !!(process.versions && process.versions.node);
  }
  function wasmUriFor(which) {
    if (isProbablyNode()) {
      try { return require.resolve(which === 'wasmoon54' ? 'wasmoon/dist/glue.wasm' : 'wasmoon-lua5.1/dist/liblua5.1.wasm'); } catch (e) { return null; }
    }
    return which === 'wasmoon54' ? 'glue.wasm' : 'liblua5.1.wasm';
  }
  async function getWasmoon(variant) {
    var is54 = variant === '5.4';
    if (typeof window !== 'undefined' && window) { var g = is54 ? window.Wasmoon54 : window.Wasmoon51; if (g) return g; }
    if (typeof globalThis !== 'undefined' && globalThis) { var g2 = is54 ? globalThis.Wasmoon54 : globalThis.Wasmoon51; if (g2) return g2; }
    if (isProbablyNode()) { try { return await import(is54 ? 'wasmoon' : 'wasmoon-lua5.1'); } catch (e) { return null; } }
    return null;
  }
  async function getLuauWeb() {
    if (typeof window !== 'undefined' && window && window.LuauWeb) return window.LuauWeb;
    if (typeof globalThis !== 'undefined' && globalThis && globalThis.LuauWeb) return globalThis.LuauWeb;
    // Browser: luau-web ships as a deferred ES module (Asyncify forbids IIFE). index.html
    // defines window.__luauWebReady up front; the module resolves it once window.LuauWeb is set.
    if (typeof window !== 'undefined' && window && window.__luauWebReady && typeof window.__luauWebReady.then === 'function') {
      try { return await window.__luauWebReady; } catch (e) { return null; }
    }
    if (isProbablyNode()) { try { return await import('luau-web'); } catch (e) { return null; } }
    return null;
  }
  function omniluaWasmUri() {
    if (isProbablyNode()) {
      try {
        var entry = require.resolve('omnilua'); // .../node_modules/omnilua/index.mjs
        return require('path').join(require('path').dirname(entry), 'dist', 'lua_wasm.wasm');
      } catch (e) { return null; }
    }
    return 'lua_wasm.wasm';
  }
  async function getOmnilua() {
    if (typeof window !== 'undefined' && window && window.Omnilua) return window.Omnilua;
    if (typeof globalThis !== 'undefined' && globalThis && globalThis.Omnilua) return globalThis.Omnilua;
    // Browser: ships as a deferred ES module setting window.Omnilua; Node: import() the package.
    if (isProbablyNode()) { try { return await import('omnilua'); } catch (e) { return null; } }
    return null;
  }
  /* omnilua emits stdout as arbitrary token chunks; buffer and re-split into lines,
   * routing __js_print/__js_warn marker lines to the right levels. */
  var MARK_PRINT = '\x01P\x01', MARK_WARN = '\x01W\x01';

  function makeHostGlobals(onOutput, multi) {
    var log = function (level, text) { try { onOutput(level, String(text == null ? '' : text)); } catch (e) { /* listener gone */ } };
    var sha = function (fn) { return function (s) { try { return fn(String(s == null ? '' : s)); } catch (e) { return ''; } }; };
    var globals = {
      __js_print: function (m) { log('print', printableJs(m)); },
      __js_warn: function (m) { log('warn', printableJs(m)); },
      __js_random_bytes_hex: function (n) { n = Number(n); if (!isFinite(n)) n = 16; return randomBytesHex(Math.max(0, Math.min(1024, Math.floor(n)))); },
      __js_sha256_hex: sha(sha256Hex),
      __js_md5_hex: sha(md5Hex),
      __js_sha384_hex: sha(sha384Hex),
      __js_sha512_hex: sha(sha512Hex),
      __js_preprocess_luau: function (src) { src = String(src == null ? '' : src); try { return preprocessUserSource(src); } catch (e) { return src; } },
      __rbx_http_body_b64: true,
      __rbx_http_binary_body: true,
    };
    globals.__js_http_request = function (method, url, body, headersJson) {
      var bytes = null;
      if (body != null) { try { bytes = base64ToBytes(String(body)); } catch (e) { return multi([false, 'failed to decode request body']); } }
      var result;
      try { result = httpRequestSync(String(method || 'GET'), String(url || ''), bytes, headersJson == null ? '{}' : String(headersJson)); }
      catch (e) { result = { ok: false, error: String((e && e.message) || e) }; }
      if (!result || result.ok === false) return multi([false, String((result && result.error) || 'unknown error')]);
      return multi([true, result.statusCode | 0, String(result.statusText || ''), String(result.body_b64 || '')]);
    };
    return globals;
  }
  function bootFailureSession(bootError) {
    var msg = String(bootError || 'engine failed to load');
    return Promise.resolve({
      ready: false, bootError: msg,
      checkSyntax: function () { return Promise.resolve({ ok: false, error: msg }); },
      run: function () { return Promise.resolve({ ok: false, error: msg }); },
      evalChunk: function () { return Promise.resolve({ ok: false, error: msg }); },
      close: function () {},
    });
  }
  function stripWasmoonPrefix(msg) {
    msg = String(msg || 'unknown error');
    return msg.replace(/^(\[C\]:\?: |\?\?: )+/, '');
  }
  function runEnvHookList(runChunk, hooks) {
    var chain = Promise.resolve();
    hooks.forEach(function (h) {
      chain = chain.then(function () {
        return runChunk('do local ok, err = pcall(function() ' + h + ' end) if not ok then __js_warn("(env) " .. tostring(err)) end end', 'env.lua');
      });
    });
    return chain;
  }
  function envHooksFor(runOpts) {
    var hooks = [];
    if (!runOpts) return hooks;
    if (runOpts.compatUnknownMembers) hooks.push('__rbx_compat_unknown_members = true');
    if (runOpts.debugAccess) hooks.push('__rbx_debug_access = true');
    if (runOpts.networkStub) hooks.push("__rbx_network_mode = 'stub'");
    if (runOpts.networkReal) hooks.push("__rbx_network_mode = 'real'");
    if (runOpts.pcallLog) hooks.push('__rbx_debug_pcall = true');
    if (runOpts.setfenvDump) hooks.push('__rbx_debug_setfenv = true');
    if (runOpts.maxSteps) hooks.push('__rbx_set_max_steps(' + Math.floor(Number(runOpts.maxSteps)) + ')');
    return hooks;
  }

  async function createWasmoonSession(opts, variant) {
    opts = opts || {};
    var onOutput = opts.onOutput || function () {};
    var w = await getWasmoon(variant);
    if (!w) return bootFailureSession('Lua ' + variant + ' engine failed to load (run: node build.js)');
    var lua = null;
    try {
      if (variant === '5.1') {
        var uri51 = wasmUriFor('wasmoon51');
        lua = await w.Lua.create(uri51 ? { customWasmUri: uri51 } : {});
      } else {
        var uri = wasmUriFor('wasmoon54');
        var factory = new w.LuaFactory(uri || undefined);
        lua = await factory.createEngine();
      }
    } catch (e) {
      return bootFailureSession('Lua ' + variant + ' VM failed to start: ' + String((e && e.message) || e));
    }
    var apiData = opts.apiData, runtime = opts.runtime;
    var wallTimeoutMs = Math.max(1000, Number(opts.wallTimeoutMs) || 15000);
    var multi = function (arr) { var mr = new w.LuaMultiReturn(); for (var i = 0; i < arr.length; i++) mr.push(arr[i]); return mr; };
    var globals = makeHostGlobals(onOutput, multi);
    for (var name in globals) {
      if (!Object.prototype.hasOwnProperty.call(globals, name)) continue;
      try { lua.global.set(name, globals[name]); } catch (e2) { try { lua.global.close(); } catch (e3) {} return bootFailureSession('failed to bind ' + name + ': ' + String((e2 && e2.message) || e2)); }
    }
    try {
      lua.global.set('__RBX_API_DATA_SRC', apiData);
      await lua.doString("__API_DATA = (function()\nlocal src = __RBX_API_DATA_SRC\n__RBX_API_DATA_SRC = nil\nreturn (loadstring or load)(src, 'api-data')()\nend)()");
    } catch (e4) { try { lua.global.close(); } catch (e5) {} return bootFailureSession('API data failed to build: ' + stripWasmoonPrefix((e4 && e4.message) || e4)); }
    try {
      lua.global.set('__RBX_RUNTIME_SRC', runtime);
      await lua.doString('local src = __RBX_RUNTIME_SRC\n__RBX_RUNTIME_SRC = nil\nlocal fn, err = (loadstring or load)(src, "rbx-runtime")\nif not fn then error("runtime failed to compile: " .. tostring(err), 0) end\nfn()\n');
    } catch (e6) { try { lua.global.close(); } catch (e7) {} return bootFailureSession('runtime failed to load: ' + stripWasmoonPrefix((e6 && e6.message) || e6)); }
    async function runChunk(src, chunkname) {
      var thread = lua.global.newThread();
      var threadIndex = lua.global.getTop();
      try {
        thread.loadString(src, chunkname || 'script.lua');
        var values = await thread.run(0, { timeout: wallTimeoutMs });
        return { ok: true, values: values };
      } catch (e8) {
        return { ok: false, error: stripWasmoonPrefix((e8 && e8.message) || e8) };
      } finally {
        try { lua.global.remove(threadIndex); } catch (e9) { /* ignore */ }
      }
    }
    var session = {
      ready: true, bootError: null,
      checkSyntax: async function (source) {
        var pre = String(source); try { pre = preprocessUserSource(pre); } catch (e) { /* keep raw */ }
        try { lua.global.set('__RBX_CHECK_SRC', pre); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
        var res = await runChunk("local fn, err = (loadstring or load)(__RBX_CHECK_SRC, 'check.lua'); __RBX_CHECK_SRC = nil; return fn ~= nil, err", 'check.lua');
        if (!res.ok) return { ok: false, error: res.error };
        var vals = res.values;
        if (vals && vals[0]) return { ok: true };
        return { ok: false, error: String((vals && vals[1]) || 'syntax error') };
      },
      run: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor(runOpts));
        var pre = String(source); try { pre = preprocessUserSource(pre); } catch (e) { /* keep raw */ }
        var res = await runChunk(pre, 'script.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (res.ok) await runEnvHookList(runChunk, ['__fire_game_loaded()']);
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res.ok) onOutput('error', res.error);
        return { ok: res.ok, error: res.ok ? null : res.error };
      },
      evalChunk: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor({ compatUnknownMembers: runOpts && runOpts.compatUnknownMembers, networkStub: runOpts && runOpts.networkStub, networkReal: runOpts && runOpts.networkReal }));
        var src = String(source);
        try { lua.global.set('__RBX_EVAL_SRC', 'return (' + src + ')'); } catch (e) { /* fall through to statements mode */ }
        var probe = await runChunk("local ok = (loadstring or load)(__RBX_EVAL_SRC, 'eval.lua') ~= nil; __RBX_EVAL_SRC = nil; return ok", 'eval-probe.lua');
        var exprOk = !!(probe.ok && probe.values && probe.values[0]);
        if (exprOk) {
          var wrapper = 'local results = {pcall(function() return ' + src + ' end)}; if results[1] then for i=2,#results do __js_print(tostring(results[i])) end else __js_warn(tostring(results[2])) end';
          var res = await runChunk(wrapper, 'eval.lua');
          await runEnvHookList(runChunk, ['__rbx_pump()']);
          if (!res.ok) onOutput('error', res.error);
          return { ok: res.ok, error: res.ok ? null : res.error };
        }
        var repl = src.replace(/(^|\n)local\s+/g, '$1');
        var res2 = await runChunk(repl, 'eval.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res2.ok) onOutput('error', res2.error);
        return { ok: res2.ok, error: res2.ok ? null : res2.error };
      },
      close: function () { try { lua.global.close(); } catch (e) { /* already closed */ } },
    };
    return session;
  }

  /* Lua 5.2 runs on omnilua (pure-Rust Lua 5.1-5.5 compiled to WASM). The sandboxed
   * WASM VM has no function-injection host bridge, so the runtime's host functions are
   * provided as Lua prelude definitions that write marker-prefixed lines to stdout; the
   * host buffers the chunk stream and re-dispatches whole lines. */
  // Build a Lua long-bracket literal with a collision-free level for arbitrary source text.
  function longBracketOf(src) {
    var level = 0;
    for (;;) {
      var close = ']' + new Array(level + 1).join('=') + ']';
      if (src.indexOf(close) === -1) break;
      level += 1;
    }
    var eq = new Array(level + 1).join('=');
    return '[' + eq + '[' + src + ']' + eq + ']';
  }

  async function createOmniluaSession(opts) {
    opts = opts || {};
    var onOutput = opts.onOutput || function () {};
    var om = await getOmnilua();
    if (!om || typeof om.loadLuaRs !== 'function') return bootFailureSession('Lua 5.2 engine failed to load (run: node build.js)');
    var wasmSource = omniluaWasmUri();
    if (isProbablyNode()) {
      try {
        var buf = await require('fs').promises.readFile(wasmSource);
        wasmSource = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      } catch (e) {
        return bootFailureSession('Lua 5.2 wasm binary not found (' + String((e && e.message) || e) + '); run: npm install');
      }
    }

    var outBuf = '';
    var dispatchLine = function (line) {
      if (line.indexOf(MARK_PRINT) === 0) { onOutput('print', line.slice(MARK_PRINT.length)); return; }
      if (line.indexOf(MARK_WARN) === 0) { onOutput('warn', line.slice(MARK_WARN.length)); return; }
      if (line) onOutput('print', line);
    };
    var flushBuffered = function () {
      var i;
      while ((i = outBuf.indexOf('\n')) >= 0) { var line = outBuf.slice(0, i); outBuf = outBuf.slice(i + 1); dispatchLine(line); }
    };
    var flushAll = function () { if (outBuf) { dispatchLine(outBuf); outBuf = ''; } };
    var onStdout = function (chunk) { outBuf += String(chunk); flushBuffered(); };

    var handle;
    try {
      handle = await om.loadLuaRs(wasmSource, { version: '5.2', onStdout: onStdout, unixTime: BigInt(Math.floor(Date.now() / 1000)) });
    } catch (e) {
      return bootFailureSession('Lua 5.2 VM failed to start: ' + String((e && e.message) || e));
    }
    var lua = handle.lua;

    var prelude = [
      '__js_print = function(m) io.write("' + MARK_PRINT + '" .. tostring(m) .. "\\n") end',
      '__js_warn = function(m) io.write("' + MARK_WARN + '" .. tostring(m) .. "\\n") end',
      'math.randomseed(os.time() % 100000)',
      '__js_random_bytes_hex = function(n) local s = "" for i = 1, n do s = s .. string.format("%02x", math.random(0, 255)) end return s end',
    ].join('\n');

    var apiData = opts.apiData, runtime = opts.runtime;
    var tryRun = function (src) {
      var r = lua.tryExec(src);
      if (r && r.ok) return { ok: true };
      return { ok: false, error: String((r && r.error) || 'unknown error') };
    };

    try { lua.run(prelude); } catch (e) {
      return bootFailureSession('Lua 5.2 prelude failed: ' + String((e && e.message) || e));
    }
    var apiRes = tryRun('__API_DATA = (function()\n' + apiData + '\nend)()');
    if (!apiRes.ok) { flushAll(); return bootFailureSession('API data failed to build: ' + apiRes.error); }
    var rtRes = tryRun(runtime);
    if (!rtRes.ok) { flushAll(); return bootFailureSession('runtime failed to load: ' + rtRes.error); }
    flushAll();

    async function runChunk(src, chunkname) {
      var r = tryRun(String(src));
      flushAll();
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true };
    }
    // evalChunk probes compileability out-of-band: the chunk raises a sentinel
    // error so we can read a boolean back without a value bridge.
    var sentinel = function (src, name) {
      var lb = longBracketOf(src);
      return tryRun('if load(' + lb + ', "' + name + '") then error("__probe_ok", 0) else error("__probe_fail", 0) end');
    };
    var session = {
      ready: true, bootError: null,
      checkSyntax: function (source) {
        var lb = longBracketOf(String(source));
        var r = tryRun('local fn, err = load(' + lb + ', "check.lua")\nif not fn then error(tostring(err), 0) end');
        flushAll();
        if (r.ok) return Promise.resolve({ ok: true });
        return Promise.resolve({ ok: false, error: r.error });
      },
      run: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor(runOpts));
        var res = await runChunk(String(source), 'script.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (res.ok) await runEnvHookList(runChunk, ['__fire_game_loaded()']);
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res.ok) onOutput('error', res.error);
        return { ok: res.ok, error: res.ok ? null : res.error };
      },
      evalChunk: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor({ compatUnknownMembers: runOpts && runOpts.compatUnknownMembers, networkStub: runOpts && runOpts.networkStub, networkReal: runOpts && runOpts.networkReal }));
        var src = String(source);
        var exprProbe = sentinel('return (' + src + ')', 'eval.lua');
        var exprOk = exprProbe.error === '__probe_ok';
        if (exprOk) {
          var wrapper = 'local results = {pcall(function() return ' + src + ' end)}; if results[1] then for i=2,#results do __js_print(tostring(results[i])) end else __js_warn(tostring(results[2])) end';
          var res = await runChunk(wrapper, 'eval.lua');
          await runEnvHookList(runChunk, ['__rbx_pump()']);
          if (!res.ok) onOutput('error', res.error);
          return { ok: res.ok, error: res.ok ? null : res.error };
        }
        var repl = src.replace(/(^|\n)local\s+/g, '$1');
        var res2 = await runChunk(repl, 'eval.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res2.ok) onOutput('error', res2.error);
        return { ok: res2.ok, error: res2.ok ? null : res2.error };
      },
      close: function () { try { lua.reset(); } catch (e) { /* VM is disposable anyway */ } },
    };
    return session;
  }

  async function createLuauSession(opts) {
    opts = opts || {};
    var onOutput = opts.onOutput || function () {};
    var l = await getLuauWeb();
    if (!l) return bootFailureSession('Luau engine failed to load (run: node build.js)');
    var multi = function (arr) { return arr; };
    var stateRef = { state: null };
    var globals = makeHostGlobals(onOutput, multi);
    var env = {};
    for (var k in globals) { if (Object.prototype.hasOwnProperty.call(globals, k)) env[k] = globals[k]; }
    // Luau rejects chunks that contain no statements at all, while Lua accepts them
    // (empty chunk = no-op). Emulate Lua semantics inside the bridge.
    var luaLoadstringable = function (s) {
      var stripped = s.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, '').replace(/--[^\n]*/g, '').trim();
      if (stripped === '' && !/["']/.test(s) && !/\[=*\[/.test(s)) return 'return';
      return s;
    };
    env.__js_loadstring = function (src, name) {
      try {
        var s = luaLoadstringable(String(src == null ? '' : src));
        return stateRef.state.loadstring(s, name ? String(name) : 'loadstring', true);
      } catch (e) {
        return [null, String((e && e.message) || e)];
      }
    };
    var state;
    try {
      state = await l.LuauState.createAsync(env);
    } catch (e) {
      return bootFailureSession('Luau VM failed to start: ' + String((e && e.message) || e));
    }
    stateRef.state = state;
    var runtime = opts.runtime, apiData = opts.apiData;
    async function runChunk(src, chunkname) {
      try {
        var fn = state.loadstring(src, chunkname || 'script.lua', true);
        var values = await fn();
        return { ok: true, values: values };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }
    var apiRes = await runChunk('__API_DATA = (function()\n' + apiData + '\nend)()', 'api-data');
    if (!apiRes.ok) { try { state.destroy(); } catch (e) {} return bootFailureSession('API data failed to build: ' + apiRes.error); }
    var rtRes = await runChunk(runtime, 'rbx-runtime');
    if (!rtRes.ok) { try { state.destroy(); } catch (e) {} return bootFailureSession('runtime failed to load: ' + rtRes.error); }
    var session = {
      ready: true, bootError: null,
      checkSyntax: async function (source) {
        try {
          state.loadstring(String(source), 'check.lua', true);
          return { ok: true };
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
      },
      run: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor(runOpts));
        var res = await runChunk(String(source), 'script.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (res.ok) await runEnvHookList(runChunk, ['__fire_game_loaded()']);
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res.ok) onOutput('error', res.error);
        return { ok: res.ok, error: res.ok ? null : res.error };
      },
      evalChunk: async function (source, runOpts) {
        await runEnvHookList(runChunk, ['if __rbx_install_limit then __rbx_install_limit() end']);
        await runEnvHookList(runChunk, envHooksFor({ compatUnknownMembers: runOpts && runOpts.compatUnknownMembers, networkStub: runOpts && runOpts.networkStub, networkReal: runOpts && runOpts.networkReal }));
        var src = String(source);
        // expression mode: probe-compile 'return (<src>)'
        var exprOk = false;
        try { state.loadstring('return (' + src + ')', 'eval.lua', true); exprOk = true; } catch (e) { exprOk = false; }
        if (exprOk) {
          var wrapper = 'local results = {pcall(function() return ' + src + ' end)}; if results[1] then for i=2,#results do __js_print(tostring(results[i])) end else __js_warn(tostring(results[2])) end';
          var res = await runChunk(wrapper, 'eval.lua');
          await runEnvHookList(runChunk, ['__rbx_pump()']);
          if (!res.ok) onOutput('error', res.error);
          return { ok: res.ok, error: res.ok ? null : res.error };
        }
        var repl = src.replace(/(^|\n)local\s+/g, '$1');
        var res2 = await runChunk(repl, 'eval.lua');
        await runEnvHookList(runChunk, ['__rbx_pump()']);
        if (!res2.ok) onOutput('error', res2.error);
        return { ok: res2.ok, error: res2.ok ? null : res2.error };
      },
      close: function () { try { state.destroy(); } catch (e) { /* already gone */ } },
    };
    return session;
  }

  function createSession(opts) {
    opts = opts || {};
    var compiler = String(opts.compiler || 'lua53').toLowerCase().replace(/[^a-z0-9]/g, '');
    // Always async: callers never need a sync vs Promise branch.
    if (compiler === 'lua53' || compiler === '53' || compiler === 'fengari') {
      return new Promise(function (resolve) {
        var session;
        try { session = createFengariSession(opts); }
        catch (e) { resolve(bootFailureSession(String((e && e.message) || e))); return; }
        resolve(session);
      }).then(function (s) { return s; });
    }
    if (compiler === 'lua51' || compiler === '51') return createWasmoonSession(opts, '5.1');
    if (compiler === 'lua52' || compiler === '52') return createOmniluaSession(opts);
    if (compiler === 'lua54' || compiler === '54') return createWasmoonSession(opts, '5.4');
    if (compiler === 'luau') return createLuauSession(opts);
    return bootFailureSession('unknown compiler: ' + String(opts.compiler));
  }

  return { createSession: createSession, _PRINT_PREFIX: PRINT_PREFIX };
});
