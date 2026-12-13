__rbx_iter_n = 0
-- Roblox API emulation layer for the in-browser Lua interpreter family
-- (fengari 5.3, wasmoon 5.1/5.4, omnilua 5.2, Luau). Implements: type()/typeof(), Roblox data types, Enum, Instance hierarchy,
-- services, signals, task scheduler, JSON. Pure Lua + __js_print bridge.
-- Expects global __API_DATA (classes, enums) to be loaded before this chunk.

-- Some hosts (omnilua's sandboxed WASM) ship os.clock but have no CPU-clock host
-- import; calling it raises. Fall back to a monotonic virtual clock so boot and the
-- task scheduler survive (real elapsed time is only cosmetic here).
local __rbx_clock_ok = pcall(os.clock)
if not __rbx_clock_ok then
  local __vt = 0
  os.clock = function() __vt = __vt + 0.0005; return __vt end
end

local API = assert(__API_DATA, '__API_DATA not loaded')
__API_DATA = nil

-- ============================================================ utils
local raw_type, raw_tostring = type, tostring
-- Global-table access: Lua 5.x has one writable global table (_G). Luau exposes two
-- disjoint rawget() views: _G sees the JS-provided bindings only, while getfenv(0) sees
-- the Lua-set globals only. Plain name reads see both; rawget needs a two-table lookup.
local __rbx_global
do
  local ok, g = pcall(function() return getfenv(0) end)
  if ok and type(g) == 'table' then __rbx_global = g else __rbx_global = _G end
end
local __rbx_gal_js = _G
local function __rbx_setglobal(name, value) rawset(__rbx_global, name, value) end
-- Capture the native chunk-loading primitives before anything overrides them.
local __rbx_native_load = load
local __rbx_native_loadstring = loadstring
local __rbx_version = tostring(_VERSION or '')
local function __rbx_getglobal(name)
  local v = rawget(__rbx_gal_js, name)
  if v ~= nil then return v end
  return rawget(__rbx_global, name)
end
-- cloneref() proxies unwrap to their inner reference at every internal entry point
local function unwrapRef(v)
  while raw_type(v) == 'table' and rawget(v, '__rbx_ref') do v = rawget(v, '__rbx_ref') end
  return v
end
local _namecallCurrent = nil
local pack = table.pack or function(...) return { n = select('#', ...), ... } end
local unpack = table.unpack or unpack
-- Luau ships only debug.info/debug.traceback; Lua 5.3 ships debug.getinfo (+getmetatable/setmetatable).
local __rbx_debug_getinfo = (debug and debug.getinfo) or (function()
  -- Luau: debug.info(level, options) — lowercase option letters only; multiple
  -- letters return multiple values in the same order. Map from Lua-style 'Sl'.
  if not (debug and debug.info) then return function() return nil end end
  return function(level, options)
    options = tostring(options or 'Sl')
    local wantSource, wantLine, wantName = options:find('S') ~= nil, options:find('l') ~= nil, options:find('n') ~= nil
    local opts = (wantSource and 's' or '') .. (wantLine and 'l' or '') .. (wantName and 'n' or '')
    if opts == '' then opts = 's' end
    local vals = { pcall(debug.info, level, opts) }
    if not vals[1] then return nil end
    local result = {}
    local i = 2
    if wantSource then result.source = vals[i]; i = i + 1 end
    if wantLine then result.currentline = vals[i]; i = i + 1 end
    if wantName then result.name = vals[i]; i = i + 1 end
    return result
  end
end)()
local __rbx_debug_getmetatable = (debug and debug.getmetatable) or getmetatable
local __rbx_debug_setmetatable = (debug and debug.setmetatable) or setmetatable

-- ============================================================ diagnostics support
-- Walk up the stack to the frame whose source is the user's chunk ('script.lua')
-- and return its current line, or nil if the call originates inside the runtime.
local function callerLine()
  local i = 1
  while true do
    local info = __rbx_debug_getinfo(i, 'Sl')
    if not info then return nil end
    local src = info.source or ''
    if src:sub(1, 1) == '@' then src = src:sub(2) end
    src = src:gsub('^%[string "', ''):gsub('"%]$', '')  -- Luau wraps chunk names in [string "…"]
    if src == 'script.lua' or src == 'loadstring' or src == 'wasm-hosted-script' then
      local l = info.currentline
      if l and l > 0 then return l end
      return nil
    end
    i = i + 1
  end
end
-- Emits a runtime warning; when the triggering frame belongs to the user's
-- script the message is prefixed with '@<line>: ' so the UI can paint the line.
local function warnWithLine(msg)
  local line = callerLine()
  if line then __js_warn('@' .. line .. ': ' .. msg) else __js_warn(msg) end
end

-- fengari's collectgarbage() raises 'lua_gc not implemented' for every option, and
-- Luau does not expose collectgarbage at all. Provide the harmless read-side queries
-- so scripts that poll memory behave.
if collectgarbage then
  local _cg = collectgarbage
  __rbx_setglobal('collectgarbage', function(opt, ...)
    opt = opt or 'collect'
    if opt == 'count' then return 1024 + math.floor(os.clock() * 0) end -- ~1 MB baseline, stable
    if opt == 'isrunning' then return true end
    local ok = pcall(_cg, opt, ...)
    return 0
  end)
end

-- Luau's typeof() / userdata-aware type() — defined early because data types use them.
do
  local _rt = raw_type
  __rbx_setglobal('type', function(v)
    local mt = getmetatable(v)
    if mt and _rt(mt) == 'table' and mt.__rbx_type then return 'userdata' end
    return _rt(v)
  end)
  __rbx_setglobal('typeof', function(v)
    local mt = getmetatable(v)
    if mt and _rt(mt) == 'table' and mt.__rbx_type then return mt.__rbx_type end
    return _rt(v)
  end)
end

-- Luau's stdlib tables are readonly; Lua 5.3's (fengari) are writable. Where readonly,
-- shadow the globals with superset tables {__index = native} — globals stay writable.
local __rbx_stdlib_readonly = (function()
  local ok = pcall(function()
    function string.__rbx_mut_probe__(a) return a end
    string.__rbx_mut_probe__ = nil
  end)
  return not ok
end)()
if __rbx_stdlib_readonly then
  local function shadow(native, extra)
    return setmetatable(extra or {}, { __index = native })
  end
  string = shadow(string, {
    gfind = string.gmatch,
    dump = function() error('string.dump is not supported in the Luau engine', 2) end,
  })
  math = shadow(math, {
    maxinteger = 9223372036854775807,
    mininteger = -9223372036854775807 - 1,
    ult = function(a, b) return math.floor(a) % 4294967296 < math.floor(b) % 4294967296 end,
    type = function() return 'number' end,
  })
  table = shadow(table, {})
  bit32 = shadow(bit32, {})
end

if not string.split then
  string.split = function(s, sep)
    local out = {}
    s, sep = tostring(s), sep or ''
    if sep == '' then for i = 1, #s do out[#out + 1] = s:sub(i, i) end return out end
    local i = 1
    while true do
      local a, b = s:find(sep, i, true)
      if not a then out[#out + 1] = s:sub(i) break end
      out[#out + 1] = s:sub(i, a - 1)
      i = b + 1
    end
    return out
  end
end
if not math.clamp then
  math.clamp = function(v, lo, hi) return math.min(math.max(v, lo), hi) end
end
if not math.frexp then
  -- Luau/PUC: frexp(x) -> m, e with x = m * 2^e, 0.5 <= |m| < 1
  math.frexp = function(x)
    x = tonumber(x) or 0
    if x == 0 or x ~= x or x == math.huge or x == -math.huge then return x, 0 end
    local e = math.floor(math.log(math.abs(x)) * 1.4426950408889634) + 1
    local m = x / 2^e
    while math.abs(m) >= 1 do e = e + 1; m = x / 2^e end
    while math.abs(m) < 0.5 and m ~= 0 do e = e - 1; m = x / 2^e end
    return m, e
  end
end
if not math.ldexp then
  -- Luau/PUC: ldexp(m, e) -> m * 2^e (exact for integer e; chunks avoid overflow)
  math.ldexp = function(m, e)
    m = tonumber(m) or 0; e = math.floor(tonumber(e) or 0)
    if m == 0 or m ~= m then return m end
    while e > 1000 do m = m * 2^1000; e = e - 1000 end
    while e < -1000 do m = m / 2^1000; e = e + 1000 end
    if e >= 0 then return m * 2^e end
    return m / 2^(-e)
  end
end
if not math.log10 then math.log10 = function(x) return math.log(x, 10) end end
if not table.find then
  table.find = function(t, target, init)
    if type(t) ~= 'table' then error('table expected', 2) end
    for i = init or 1, #t do if rawequal(t[i], target) then return i end end
    return nil
  end
end
if not table.create then
  table.create = function(n, v)
    local t = {}
    n = math.floor(tonumber(n) or 0)
    for i = 1, n do t[i] = v end
    return t
  end
end
if not table.freeze then table.freeze = function(t) return t end end
if __rbx_getglobal('unpack') == nil then __rbx_setglobal('unpack', unpack) end
if not math.sign then math.sign = function(v) return (v > 0 and 1) or (v < 0 and -1) or 0 end end
if not math.round then
  math.round = function(v) return v >= 0 and math.floor(v + 0.5) or math.ceil(v - 0.5) end
end
if not table.clear then table.clear = function(t) for k in pairs(t) do t[k] = nil end end end
if not table.create then table.create = function() return {} end end

-- bit32 shim over Lua 5.3 operators
if not bit32 then
  bit32 = {}
  -- NOTE: fengari uses 32-bit integers, so math.tointeger()/native bitwise ops
  -- cannot represent values >= 2^31. All bit32 math below is done on plain
  -- doubles (exact below 2^53), matching Luau's double-based bit32 semantics.
  -- Native int32 ops are only ever used on 16-bit operands.
  local function toI32(n)
    -- normalize any Lua number to a double in [0, 2^32)
    n = tonumber(n)
    if n == nil or n ~= n or n == math.huge or n == -math.huge then return 0 end
    n = n % 4294967296
    if n < 0 then n = n + 4294967296 end
    return math.floor(n)
  end
  local function unsign(n) return (n % 4294967296 + 4294967296) % 4294967296 end
  local function toUint(n) return toI32(n) end
  local function num(n) return toI32(n) end
  local function split32(a) a = toI32(a); return math.floor(a / 65536), a % 65536 end
  local function join32(hi, lo) return hi * 65536.0 + lo end
  -- 16-bit helpers implemented arithmetically: valid in Lua 5.3 and Luau (no operators needed)
  local function band16(a, b)
    local r, bit = 0, 1
    while a > 0 and b > 0 do
      local x, y = a % 2, b % 2
      if x == 1 and y == 1 then r = r + bit end
      a = math.floor(a / 2); b = math.floor(b / 2); bit = bit * 2
    end
    return r
  end
  local function bor16(a, b)
    local r, bit = 0, 1
    while a > 0 or b > 0 do
      local x, y = a % 2, b % 2
      if x == 1 or y == 1 then r = r + bit end
      a = math.floor(a / 2); b = math.floor(b / 2); bit = bit * 2
    end
    return r
  end
  local function bxor16(a, b)
    local r, bit = 0, 1
    while a > 0 or b > 0 do
      local x, y = a % 2, b % 2
      if x ~= y then r = r + bit end
      a = math.floor(a / 2); b = math.floor(b / 2); bit = bit * 2
    end
    return r
  end
  bit32.band = function(...) local hi, lo = 65535, 65535; for i = 1, select('#', ...) do local h, l = split32(select(i, ...)); hi = band16(hi, h); lo = band16(lo, l) end return join32(hi, lo) end
  bit32.bor  = function(...) local hi, lo = 0, 0;       for i = 1, select('#', ...) do local h, l = split32(select(i, ...)); hi = bor16(hi, h); lo = bor16(lo, l) end return join32(hi, lo) end
  bit32.bxor = function(...) local hi, lo = 0, 0;       for i = 1, select('#', ...) do local h, l = split32(select(i, ...)); hi = bxor16(hi, h); lo = bxor16(lo, l) end return join32(hi, lo) end
  bit32.bnot = function(a) local hi, lo = split32(a); return join32(65535 - hi, 65535 - lo) end
  bit32.lshift = function(a, b) b = math.abs(num(b)); if b >= 32 then return 0 end; local s = 32 - b; return unsign((toUint(a) % (2 ^ s)) * (2 ^ b)) end
  bit32.rshift = function(a, b) b = math.abs(num(b)); return b >= 32 and 0 or math.floor(toUint(a) / (2 ^ b)) end
  bit32.arshift = function(a, b) b = math.abs(num(b)); if b >= 32 then return toUint(a) >= 0x80000000 and 0xFFFFFFFF or 0 end
    local s = toUint(a)
    if s >= 0x80000000 then s = s - 0x100000000 end
    return unsign(math.floor(s / (2 ^ b))) end
  bit32.btest = function(...) return bit32.band(...) ~= 0 end
  bit32.extract = function(n, field, width) width = width or 1; return math.floor(toUint(n) / (2 ^ field)) % (2 ^ width) end
  bit32.replace = function(n, v, field, width)
    width = width or 1
    local mask = (2 ^ width - 1) * (2 ^ field)
    return (toUint(n) - (toUint(n) % (2 ^ field)) % (2 ^ (field + width))) + (toUint(v) % (2 ^ width)) * (2 ^ field)
  end
  -- Luau / Lua 5.2 extras
  bit32.lrotate = function(a, b)
    a = toUint(a); b = ((num(b) % 32) + 32) % 32
    if b == 0 then return a end
    return unsign((a % (2 ^ (32 - b))) * (2 ^ b) + math.floor(a / (2 ^ (32 - b))))
  end
  bit32.rrotate = function(a, b)
    a = toUint(a); b = ((num(b) % 32) + 32) % 32
    if b == 0 then return a end
    return unsign(math.floor(a / (2 ^ b)) + (a % (2 ^ b)) * (2 ^ (32 - b)))
  end
  bit32.byteswap = function(a)
    a = toUint(a)
    return unsign((a % 256) * 16777216 + (math.floor(a / 256) % 256) * 65536 + (math.floor(a / 65536) % 256) * 256 + math.floor(a / 16777216))
  end
  bit32.countlz = function(a)
    a = toUint(a)
    if a == 0 then return 32 end
    local n = 0
    for i = 31, 0, -1 do
      if bit32.band(a, 2 ^ i) ~= 0 then break end
      n = n + 1
    end
    return n
  end
  bit32.countrz = function(a)
    a = toUint(a)
    if a == 0 then return 32 end
    local n = 0
    while bit32.band(a, 1) == 0 do a = math.floor(a / 2); n = n + 1 end
    return n
  end
end

-- ============================================================ string.pack/unpack (Luau semantics)
-- fengari's string.pack rejects integer values >= 2^31 even though Luau accepts any
-- double (floor-mod to the format's width). Where the stdlib is writable (fengari) we
-- replace the implementation; where it is readonly (Luau) the native (correct, fast)
-- string.pack/unpack/packsize are kept as-is.
if not __rbx_stdlib_readonly then
do
  local raw_pack = string.pack or function() error('string.pack float formats are not available on this engine', 2) end
  local raw_unpack = string.unpack or function() error('string.unpack float formats are not available on this engine', 2) end
  local parseCache = {}
  local function parseFmt(fmt)
    local cached = parseCache[fmt]
    if cached then return cached[1], cached[2] end
    local endian = 0 -- 0 = little, 1 = big (default little, like x86/ARM)
    local items = {}
    local i = 1
    local function digits(j)
      local s = j
      while fmt:sub(j, j):match('%d') do j = j + 1 end
      return tonumber(fmt:sub(s, j - 1)), j
    end
    while i <= #fmt do
      local c = fmt:sub(i, i)
      if c == '<' then endian = 0; i = i + 1
      elseif c == '>' then endian = 1; i = i + 1
      elseif c == '=' then endian = 0; i = i + 1
      elseif c == '!' then local _, j = digits(i + 1); i = j -- alignment ignored (packed layout, like Luau)
      elseif c:match('%s') then i = i + 1
      elseif c == 'x' then items[#items + 1] = { kind = 'pad', size = 1 }; i = i + 1
      elseif c == 'X' then i = i + 1 -- Xop alignment padding: no-op in packed layout
      elseif c == 'b' or c == 'B' then items[#items + 1] = { kind = 'int', signed = c == 'b', size = 1 }; i = i + 1
      elseif c == 'h' or c == 'H' then items[#items + 1] = { kind = 'int', signed = c == 'h', size = 2 }; i = i + 1
      elseif c == 'l' or c == 'L' then items[#items + 1] = { kind = 'int', signed = c == 'l', size = 4 }; i = i + 1
      elseif c == 'j' or c == 'J' or c == 'T' then items[#items + 1] = { kind = 'int', signed = c ~= 'J', size = 8 }; i = i + 1
      elseif c == 'i' or c == 'I' then
        local n, j = digits(i + 1)
        n = n or 8
        if n < 1 or n > 8 then error('integer size out of range (1-8): ' .. n) end
        items[#items + 1] = { kind = 'int', signed = (c == 'i'), size = n }; i = j
      elseif c == 'f' then items[#items + 1] = { kind = 'f32' }; i = i + 1
      elseif c == 'd' or c == 'n' then items[#items + 1] = { kind = 'f64' }; i = i + 1
      elseif c == 'z' then items[#items + 1] = { kind = 'zstr' }; i = i + 1
      elseif c == 'c' then
        local n, j = digits(i + 1)
        if not n then error('invalid format (expecting "c" followed by count)') end
        items[#items + 1] = { kind = 'cstr', size = n }; i = j
      elseif c == 's' then
        local n, j = digits(i + 1)
        items[#items + 1] = { kind = 'lstr', size = n or 8 }; i = j
      else
        error('unsupported string.format option: ' .. c)
      end
    end
    if #parseCache < 64 then parseCache[fmt] = { endian, items } end
    return endian, items
  end
  local function uintOf(v, size)
    local mod = 2 ^ (8 * size)
    v = tonumber(v) or 0
    if v ~= v or v == math.huge or v == -math.huge then v = 0 end
    v = v % mod
    if v < 0 then v = v + mod end
    return math.floor(v)
  end
  local function encodeInt(v, size, endian, out)
    v = uintOf(v, size)
    local bytes = {}
    for k = 1, size do
      bytes[k] = math.floor(v % 256)
      v = math.floor(v / 256)
    end
    if endian == 1 then
      for k = size, 1, -1 do out[#out + 1] = string.char(bytes[k]) end
    else
      for k = 1, size do out[#out + 1] = string.char(bytes[k]) end
    end
  end
  local function decodeInt(data, pos, size, endian, signed)
    if pos + size - 1 > #data then error('data string too short', 2) end
    local bytes = {}
    for k = 1, size do bytes[k] = data:byte(pos + k - 1) end
    if endian == 1 then
      local rev = {}
      for k = 1, size do rev[k] = bytes[size - k + 1] end
      bytes = rev
    end
    local v, mult = 0.0, 1.0 -- keep floats: fengari int32 arithmetic wraps above 2^31
    for k = 1, size do v = v + bytes[k] * mult; mult = mult * 256.0 end
    if signed then
      local full = 256 ^ size
      if v >= full / 2 then v = v - full end
    end
    return v, pos + size
  end
  function string.pack(fmt, ...)
    local endian, items = parseFmt(fmt)
    local out = {}
    local args = { ... }
    local ai = 0
    local function nextArg() ai = ai + 1; return args[ai] end
    for _, item in ipairs(items) do
      if item.kind == 'pad' then
        out[#out + 1] = '\0'
      elseif item.kind == 'int' then
        encodeInt(nextArg(), item.size, endian, out)
      elseif item.kind == 'f32' then
        local s = raw_pack(endian == 1 and '>f' or '<f', tonumber(nextArg()) or 0)
        out[#out + 1] = s
      elseif item.kind == 'f64' then
        local s = raw_pack(endian == 1 and '>d' or '<d', tonumber(nextArg()) or 0)
        out[#out + 1] = s
      elseif item.kind == 'zstr' then
        local s = tostring(nextArg())
        if s:find('\0', 1, true) then error('string contains zeros', 2) end
        out[#out + 1] = s .. '\0'
      elseif item.kind == 'cstr' then
        local s = tostring(nextArg())
        if #s > item.size then error('string does not fit into given size', 2) end
        out[#out + 1] = s .. string.rep('\0', item.size - #s)
      elseif item.kind == 'lstr' then
        local s = tostring(nextArg())
        encodeInt(#s, item.size, endian, out)
        out[#out + 1] = s
      end
    end
    if ai < #args then error('extra arguments to string.pack', 2) end
    return table.concat(out)
  end
  function string.unpack(fmt, data, pos)
    data = tostring(data)
    local endian, items = parseFmt(fmt)
    pos = pos or 1
    local out = {}
    for _, item in ipairs(items) do
      if item.kind == 'pad' then
        if pos > #data then error('data string too short', 2) end
        pos = pos + 1
      elseif item.kind == 'int' then
        local v
        v, pos = decodeInt(data, pos, item.size, endian, item.signed)
        out[#out + 1] = v
      elseif item.kind == 'f32' then
        local v
        v, pos = raw_unpack(endian == 1 and '>f' or '<f', data, pos)
        out[#out + 1] = v
      elseif item.kind == 'f64' then
        local v
        v, pos = raw_unpack(endian == 1 and '>d' or '<d', data, pos)
        out[#out + 1] = v
      elseif item.kind == 'zstr' then
        local z = data:find('\0', pos, true)
        if not z then error('unfinished string for format "z"', 2) end
        out[#out + 1] = data:sub(pos, z - 1)
        pos = z + 1
      elseif item.kind == 'cstr' then
        if pos + item.size - 1 > #data then error('data string too short', 2) end
        out[#out + 1] = data:sub(pos, pos + item.size - 1)
        pos = pos + item.size
      elseif item.kind == 'lstr' then
        if pos + item.size - 1 > #data then error('data string too short', 2) end
        local n
        n, pos = decodeInt(data, pos, item.size, endian, false)
        if pos + n - 1 > #data then error('data string too short', 2) end
        out[#out + 1] = data:sub(pos, pos + n - 1)
        pos = pos + n
      end
    end
    out[#out + 1] = pos
    return table.unpack(out)
  end
  function string.packsize(fmt)
    local _, items = parseFmt(fmt)
    local n = 0
    for _, item in ipairs(items) do
      if item.kind == 'pad' then n = n + 1
      elseif item.kind == 'int' then n = n + item.size
      elseif item.kind == 'f32' then n = n + 4
      elseif item.kind == 'f64' then n = n + 8
      elseif item.kind == 'cstr' then n = n + item.size
      else error('variable-length format in packsize', 2) end
    end
    return n
  end
end
end

-- ============================================================ JSON (HttpService style)
local json = {}
local json_null = setmetatable({}, { __tostring = function() return 'null' end })
json.null = json_null
local json_escapes = { ['"']='\\"', ['\\']='\\\\', ['\b']='\\b', ['\f']='\\f', ['\n']='\\n', ['\r']='\\r', ['\t']='\\t' }
local function json_encode_value(v, depth)
  depth = (depth or 0) + 1
  if depth > 128 then error('table cycle in JSON encode') end
  local t = raw_type(v)
  if v == json_null then return 'null'
  elseif t == 'nil' then return 'null'
  elseif t == 'boolean' then return v and 'true' or 'false'
  elseif t == 'number' then
    if v ~= v or v == math.huge or v == -math.huge then error('unable to encode NaN/Infinity') end
    return string.format('%.14g', v)
  elseif t == 'string' then return '"' .. v:gsub('[%c"\\]', function(c) return json_escapes[c] or string.format('\\u%04x', c:byte()) end) .. '"'
  elseif t == 'table' then
    local mt = getmetatable(v)
    if mt and mt.__rbx_type then error('cannot JSON-encode Roblox type ' .. tostring(mt.__rbx_type)) end
    -- array?
    local isArray, n = true, #v
    local count = 0; for _ in pairs(v) do count = count + 1 end
    if count ~= n then isArray = false end
    local parts = {}
    if isArray then
      for i = 1, n do parts[#parts + 1] = json_encode_value(v[i], depth) end
      return '[' .. table.concat(parts, ',') .. ']'
    else
      for k, val in pairs(v) do
        if raw_type(k) ~= 'string' then error('JSON object keys must be strings, got ' .. raw_type(k)) end
        parts[#parts + 1] = json_encode_value(k) .. ':' .. json_encode_value(val, depth)
      end
      return '{' .. table.concat(parts, ',') .. '}'
    end
  end
  error('cannot JSON-encode value of type ' .. t)
end
function json.encode(v) return json_encode_value(v, 0) end
local function json_decode(str)
  local pos, len = 1, #str
  local function skip() local _, b = str:find('^[ \t\n\r]*', pos); pos = (b or pos - 1) + 1 end
  local parseValue
  local function parseString()
    pos = pos + 1
    local out = {}
    while pos <= len do
      local c = str:sub(pos, pos)
      if c == '"' then pos = pos + 1 return table.concat(out)
      elseif c == '\\' then
        local e = str:sub(pos + 1, pos + 1)
        if e == 'u' then
          local hex = str:sub(pos + 2, pos + 5)
          local cp = tonumber(hex, 16) or 0
          pos = pos + 6
          if cp >= 0xD800 and cp <= 0xDBFF and str:sub(pos, pos + 1) == '\\u' then
            local lo = tonumber(str:sub(pos + 2, pos + 5), 16) or 0
            if lo >= 0xDC00 and lo <= 0xDFFF then cp = 0x10000 + (cp - 0xD800) * 0x400 + (lo - 0xDC00); pos = pos + 6 end
          end
          if cp < 0x80 then out[#out+1] = string.char(cp)
          elseif cp < 0x800 then out[#out+1] = string.char(0xC0 + math.floor(cp/64), 0x80 + cp%64)
          elseif cp < 0x10000 then out[#out+1] = string.char(0xE0 + math.floor(cp/4096), 0x80 + math.floor(cp/64)%64, 0x80 + cp%64)
          else out[#out+1] = string.char(0xF0 + math.floor(cp/262144), 0x80 + math.floor(cp/4096)%64, 0x80 + math.floor(cp/64)%64, 0x80 + cp%64) end
        else
          local map = { ['"']='"', ['\\']='\\', ['/']='/', b='\b', f='\f', n='\n', r='\r', t='\t' }
          out[#out+1] = map[e] or e; pos = pos + 2
        end
      else out[#out+1] = c; pos = pos + 1 end
    end
    error('unterminated string in JSON at position ' .. pos)
  end
  local function parseNumber()
    local a, b = str:find('^-?%d+%.?%d*[eE]?[%+%-]?%d*', pos)
    local num = tonumber(str:sub(a, b)); pos = b + 1; return num
  end
  local function parseLiteral(lit, val)
    if str:sub(pos, pos + #lit - 1) == lit then pos = pos + #lit; return val end
    error('unexpected token in JSON at position ' .. pos)
  end
  local function parseObject()
    pos = pos + 1; local obj = {}; skip()
    if str:sub(pos, pos) == '}' then pos = pos + 1 return obj end
    while true do
      skip(); assert(str:sub(pos, pos) == '"', 'expected string key in JSON object at position ' .. pos)
      local key = parseString(); skip()
      assert(str:sub(pos, pos) == ':', 'expected ":" in JSON object at position ' .. pos); pos = pos + 1
      obj[key] = parseValue(); skip()
      local c = str:sub(pos, pos); pos = pos + 1
      if c == '}' then return obj end
      assert(c == ',', 'expected "," or "}" in JSON object at position ' .. pos)
    end
  end
  local function parseArray()
    pos = pos + 1; local arr = {}; skip()
    if str:sub(pos, pos) == ']' then pos = pos + 1 return arr end
    while true do
      arr[#arr + 1] = parseValue(); skip()
      local c = str:sub(pos, pos); pos = pos + 1
      if c == ']' then return arr end
      assert(c == ',', 'expected "," or "]" in JSON array at position ' .. pos)
    end
  end
  parseValue = function()
    skip()
    local c = str:sub(pos, pos)
    if c == '"' then return parseString()
    elseif c == '{' then return parseObject()
    elseif c == '[' then return parseArray()
    elseif c == '-' or c:match('%d') then return parseNumber()
    elseif c == 't' then return parseLiteral('true', true)
    elseif c == 'f' then return parseLiteral('false', false)
    elseif c == 'n' then return parseLiteral('null', json_null)
    end
    error('unexpected character "' .. c .. '" in JSON at position ' .. pos)
  end
  local v = parseValue(); skip()
  if pos <= len then error('trailing data in JSON at position ' .. pos) end
  return v
end
function json.decode(s)
  if raw_type(s) ~= 'string' then error('Expected string for JSONDecode, got ' .. raw_type(s), 2) end
  return json_decode(s)
end

-- ============================================================ Luau-compatible number <-> string
-- fengari (a) stringifies integral doubles >= 2^32 as "<n>.0" and (b) returns
-- "NaN" from string.format("%d", x) for |x| >= 2^31 (int32 internals).
-- Luau prints exact integers and converts across the full double range.
-- Helpers below restore Luau behavior. Values are exact for |n| < 2^53;
-- beyond that, doubles cannot represent them anyway.
local function rbx_divmod64(hi, lo, mod) -- divide 64-bit (hi,lo) by small mod; exact in doubles
  hi = hi + 0.0; lo = lo + 0.0; mod = mod + 0.0 -- force double path (fengari wraps int32 int ops)
  local rem = hi % mod
  local qhi = math.floor(hi / mod)
  local combined = rem * 4294967296.0 + lo
  local qlo = math.floor(combined / mod)
  return qhi, qlo, math.floor(combined - qlo * mod + 0.5)
end
local function rbx_u64_limbs(n) -- 32-bit limbs (hi, lo), value = hi*2^32 + lo (mod 2^64 for negatives)
  n = math.floor(n) + 0.0
  if n < 0 then
    local a = math.floor(0.0 - n) + 0.0
    local lo = a % 4294967296.0
    local hi = math.floor(a / 4294967296.0) % 4294967296.0
    lo = 4294967296.0 - lo
    local borrow = 1
    if lo == 4294967296.0 then lo = 0.0; borrow = 0 end
    hi = (4294967296.0 - hi - borrow) % 4294967296.0
    return hi, lo
  end
  local hi = math.floor(n / 4294967296.0) % 4294967296.0
  return hi, n - math.floor(n / 4294967296.0) * 4294967296.0
end
local function rbx_base(n, base, alphabet, signed) -- integer -> base-b digits (n truncated)
  if n ~= n then return 'nan' end
  if n == math.huge then return 'inf' elseif n == -math.huge then return '-inf' end
  local neg = false
  if signed and n < 0 then neg = true end
  local hi, lo = rbx_u64_limbs(neg and (0.0 - n) or n)
  local digits = {}
  while hi > 0 or lo > 0 do
    local qh, ql, r = rbx_divmod64(hi, lo, base)
    digits[#digits + 1] = alphabet:sub(r + 1, r + 1)
    hi, lo = qh, ql
  end
  if #digits == 0 then digits[1] = alphabet:sub(1, 1) end
  local s = table.concat(digits):reverse()
  return (neg and '-' or '') .. s
end
local function rbx_dec(n) return rbx_base(n, 10, '0123456789', true) end

-- global tostring: never emit "<int>.0"
local __rbx_orig_tostring = tostring
__rbx_setglobal('tostring', function(v)
  local n = raw_type(v) == 'number' and v or nil
  if n ~= nil then
    if n ~= n then return 'nan' end
    if n == math.huge then return 'inf' elseif n == -math.huge then return '-inf' end
    if n == math.floor(n) and math.abs(n) < 9.007199254740992e15 then return rbx_dec(n) end
  end
  return __rbx_orig_tostring(v)
end)

-- string.format: exact integer verbs; other directives pass through untouched
if not __rbx_stdlib_readonly then
local __rbx_orig_format = string.format
local function __rbx_fmt_int(n, verb, flags, width, prec)
  n = math.floor(n)
  local digits, prefix = nil, ''
  local neg = false
  n = n + 0.0
  if verb == 'd' or verb == 'i' then
    neg = n < 0
    digits = rbx_base(neg and (0.0 - n) or n, 10, '0123456789', false)
    if neg then prefix = '-' elseif flags:find('+', 1, true) then prefix = '+' elseif flags:find(' ', 1, true) then prefix = ' ' end
  elseif verb == 'u' then
    digits = rbx_base(n, 10, '0123456789', false)
  elseif verb == 'x' or verb == 'X' then
    digits = rbx_base(n, 16, verb == 'X' and '0123456789ABCDEF' or '0123456789abcdef', false)
    if flags:find('#', 1, true) then prefix = (verb == 'X' and '0X' or '0x') end
  elseif verb == 'o' then
    digits = rbx_base(n, 8, '01234567', false)
    if flags:find('#', 1, true) then prefix = '0' end
  end
  if prec then digits = string.rep('0', math.max(0, prec - #digits)) .. digits end
  local core = prefix .. digits
  local w = tonumber(width) or 0
  if #core >= w then return core end
  local minus = prefix == '-'
  if flags:find('0', 1, true) and not flags:find('-', 1, true) and not prec then
    return prefix .. string.rep('0', w - #prefix - #digits) .. digits
  elseif flags:find('%-') then
    return core .. string.rep(' ', w - #core)
  end
  return string.rep(' ', w - #core) .. core
end
rawset(string, 'format', function(fmt, ...)
  -- Fast path only when there is no '%' at all: fmt:find('%') non-pattern (a bare '%' is not a valid pattern).
  if fmt:find('%', 1, true) == nil then return __rbx_orig_format(fmt, ...) end
  local parts, newargs = {}, {}
  local argt = { ... }
  local ai, i, nn = 0, 1, #fmt
  while i <= nn do
    local s = fmt:find('%', i, true)
    if not s then parts[#parts + 1] = fmt:sub(i) break end
    parts[#parts + 1] = fmt:sub(i, s - 1)
    local j = s + 1
    if fmt:sub(j, j) == '%' then
      parts[#parts + 1] = '%%'; i = j + 1
    else
      local flags = ''
    while true do
      local c = fmt:sub(j, j)
      if c == '-' or c == '+' or c == ' ' or c == '0' or c == '#' then flags = flags .. c; j = j + 1 else break end
    end
    local wstart = j
    while fmt:match('^%d', j) do j = j + 1 end
    local width = fmt:sub(wstart, j - 1)
    local prec = nil
    if fmt:sub(j, j) == '.' then
      j = j + 1
      local pstart = j
      while fmt:match('^%d', j) do j = j + 1 end
      prec = tonumber(fmt:sub(pstart, j - 1)) or 0
    end
    while fmt:sub(j, j) == 'l' or fmt:sub(j, j) == 'L' or fmt:sub(j, j) == 'h' do j = j + 1 end
    local verb = fmt:sub(j, j)
    j = j + 1
    ai = ai + 1
    local arg = argt[ai]
    if verb == 'd' or verb == 'i' or verb == 'u' or verb == 'x' or verb == 'X' or verb == 'o' then
      local n = tonumber(arg)
      if n == nil then error('number expected, got ' .. raw_type(arg), 2) end
      if n ~= n or n == math.huge or n == -math.huge then error('number has no integer representation', 2) end
      newargs[#newargs + 1] = __rbx_fmt_int(n, verb, flags, width, prec)
      parts[#parts + 1] = '%s'
      else
        parts[#parts + 1] = fmt:sub(s, j - 1)
        newargs[#newargs + 1] = arg
      end
      i = j
    end
  end
  return __rbx_orig_format(table.concat(parts), unpack(newargs))
end)
end

-- ============================================================ compat: unknown globals
-- Executor-aware obfuscators probe for executor-only globals (getrawmetatable,
-- hookmetamethod, newcclosure, ...) to pick code paths. Reporting them as nil makes
-- the script take its normal-Roblox path, which is almost always what we want.
-- Each missing name is logged once so we can implement genuinely-needed APIs later.
if __rbx_getglobal('__rbx_compat_unknown_members') then
  local logged = {}
  setmetatable(__rbx_global, { __index = function(_, k)
    if type(k) ~= 'string' then return nil end
    if not logged[k] then logged[k] = true; __js_warn('compat:global: ' .. k) end
    return newPermissiveNode(k)
  end })
end

-- ============================================================ compat: legacy globals + env-copy phantoms
-- Luau keeps several Lua 5.1 globals (gcinfo, newproxy, unpack, ...). Implement them for real.
if not __rbx_getglobal('gcinfo') then __rbx_setglobal('gcinfo', function() return collectgarbage('count') * 1024 end) end
if not __rbx_getglobal('newproxy') then
  __rbx_setglobal('newproxy', function(withmt) local t = {}; if withmt then setmetatable(t, {}) end return t end)
end
if not table.getn then __rbx_setglobal('table.getn', nil) end  -- placeholder no-op to satisfy static analyzers
table.getn = table.getn or function(t) return #t end
table.maxn = table.maxn or function(t) local m = 0 for k in pairs(t) do if type(k) == 'number' and k > m then m = math.floor(k) end end return m end
if not math.mod then math.mod = math.fmod end
if not math.pow then math.pow = function(a, b) return a ^ b end end
if not string.gfind then string.gfind = string.gmatch end
-- Lua 5.1 iteration helpers (Luraph 5.1-era payloads still call these)
if not table.foreach then
  table.foreach = function(t, fn)
    for k, v in pairs(t) do local r = fn(k, v); if r ~= nil then return r end end
    return nil
  end
end
if not table.foreachi then
  table.foreachi = function(t, fn)
    for i = 1, #t do local r = fn(i, t[i]); if r ~= nil then return r end end
    return nil
  end
end
if not __rbx_getglobal('foreach') then __rbx_setglobal('foreach', table.foreach) end
if not __rbx_getglobal('foreachi') then __rbx_setglobal('foreachi', table.foreachi) end
if not string.len then string.len = function(s) return #s end end

-- Executor-aware obfuscators copy _G (pairs(getfenv())) and then look up executor-only
-- names in the *copy*, where our _G __index fallback cannot help. Wrap pairs(_G) so the
-- copy also gains phantom executor names (callable decoy nodes). Real keys keep priority.
do
  local _next = next
  local _rawpairs = pairs
  local phantomList = {
    'newcclosure','hookfunction','hookmetamethod','getrawmetatable','setreadonly','isreadonly',
    'getgenv','getrenv','getsenv','getreg','getgc','getinstances','getnilinstances',
    'getconnections','firesignal','fireclickdetector','getcallbackvalue','getcallbackbyname',
    'saveinstance','getscriptbytecode','getscripthash','decompile','identifyexecutor','getexecutorname',
    'isourcaller','checkcaller','isexecutorclosure','iscclosure','islclosure','isluauclosure',
    'loadfile','readfile','writefile','appendfile','isfile','isfolder','makefolder','listfiles',
    'delfile','delfolder','deletefile','setfpscap','setfflag','getfflag','getnamecallmethod',
    'getidentity','getobjectname','get_namecall_method','nccompile','setnamecallmethod',
    'getspecialinfo','getthreadidentity','setthreadidentity','getactors','getcallback',
    'scrape','rawequal','getsyncing','syn','fluxus','krnl','oxygen','solara','xeno','wave',
    'rconsoleprint','rconsoleinput','rconsoleclear','printidentity','getcurrentthread',
    'hookremote','fireserver','fireallclients','getremotes','getremoting','firetouchinterest',
    'gethiddenproperty','sethiddenproperty','gethidden','getproperties','getcustomproperty',
  }
  local function _pairs_g(t)
    local i = 0
    local done = false
    local iter = function(_, k)
      if not done then
        local nk, nv = _next(t, k)
        if nk ~= nil then return nk, nv end
        done = true
      end
      while true do
        i = i + 1
        local ph = phantomList[i]
        if ph == nil then return nil end
        if __rbx_getglobal(ph) == nil then return ph, newPermissiveNode(ph) end
      end
    end
    return iter, t, nil
  end
  if __rbx_getglobal('__rbx_compat_unknown_members') then
    __rbx_setglobal('pairs', function(t, ...)
      if rawequal(t, __rbx_global) then return _pairs_g(t) end
      local mt = getmetatable(t)
      if mt and type(mt) == 'table' and type(mt.__pairs) == 'function' then return mt.__pairs(t) end
      return _next, t, nil
    end)
  end
end

-- ============================================================ instruction limit
-- Prevents infinite loops from hanging the page. Installed right before user code
-- runs (not for the prelude itself, which is too big for the budget).
do
  local count
  local max_steps = 4000 -- 4000 * 2500 = 10,000,000 instructions
  local function hook()
    count = count + 1
    if count > max_steps then
      error('Script exceeded its instruction limit and was stopped (emulated environment).', 0)
    end
  end
  __rbx_setglobal('__rbx_install_limit', function()
    count = 0
    if debug.sethook then debug.sethook(hook, 'count', 2500) end
  end)
  __rbx_setglobal('__rbx_set_max_steps', function(n)
    if type(n) == 'number' and n >= 1 then max_steps = math.floor(n) end
  end)
  __rbx_setglobal('__rbx_reset_instruction_count', function() count = 0 end)
end

-- ============================================================ virtual clock + scheduler
local _vt = 0
local pending, pendingSeq = {}, 0
local function pump_pending()
  table.sort(pending, function(a, b) return a.t == b.t and a.seq < b.seq or a.t < b.t end)
  local i = 1
  while i <= #pending do
    local job = pending[i]
    if job.t <= _vt then
      table.remove(pending, i)
      local ok, err = pcall(job.fn, unpack(job.args, 1, job.args.n))
      if not ok then warnWithLine('(scheduled task) ' .. raw_tostring(err)) end
    else i = i + 1 end
  end
end
local function advance_time(dt)
  dt = math.max(0, tonumber(dt) or 0)
  _vt = _vt + dt
  pump_pending()
end

-- ============================================================ data types
local function formatNum(n)
  if n ~= n then return 'nan' end
  if n == math.huge then return 'inf' elseif n == -math.huge then return '-inf' end
  return string.format('%.14g', n)
end
local function robloxTypeName(v) return v end -- identity helper, keeps intent clear

local function makeROTable(name, methods, meta)
  -- datatype objects are tables; mutation blocked via metatable below
  local mt = {
    __rbx_type = name,
    __index = methods,
    __newindex = function(_, k)
      error('attempt to index a read-only property "' .. tostring(k) .. '" of ' .. name .. ' (emulated)', 2)
    end,
  }
  if meta then for k, v in pairs(meta) do mt[k] = v end end
  return mt
end

-- ---------- Vector2
local Vector2MT
local Vector2 = {}
local function Vec2(x, y)
  x, y = tonumber(x) or 0, tonumber(y) or 0
  return setmetatable({ x = x, y = y }, Vector2MT)
end
Vector2MT = makeROTable('Vector2', nil, {
  __add = function(a, b) return Vec2(a.x + b.x, a.y + b.y) end,
  __sub = function(a, b) return Vec2(a.x - b.x, a.y - b.y) end,
  __mul = function(a, b)
    if raw_type(a) == 'number' then return Vec2(a * b.x, a * b.y) end
    if raw_type(b) == 'number' then return Vec2(a.x * b, a.y * b) end
    return Vec2(a.x * b.x, a.y * b.y)
  end,
  __div = function(a, b) return Vec2(a.x / b, a.y / b) end,
  __unm = function(a) return Vec2(-a.x, -a.y) end,
  __eq = function(a, b) return a.x == b.x and a.y == b.y end,
  __tostring = function(v) return formatNum(v.x) .. ', ' .. formatNum(v.y) end,
})
local Vector2Methods = {
  Dot = function(a, b) return a.x * b.x + a.y * b.y end,
  Cross = function(a, b) return a.x * b.y - a.y * b.x end,
  FuzzyEq = function(a, b, eps) eps = eps or 0.001; return (a - b).Magnitude <= eps end,
  Lerp = function(a, b, t) t = math.clamp(tonumber(t) or 0, 0, 1); return a + (b - a) * t end,
}
Vector2MT.__index = function(obj, k)
  if k == 'Magnitude' then return math.sqrt(obj.x * obj.x + obj.y * obj.y)
  elseif k == 'Unit' then
    local m = math.sqrt(obj.x * obj.x + obj.y * obj.y)
    return m == 0 and Vec2(0, 0) or Vec2(obj.x / m, obj.y / m)
  elseif k == 'X' then return obj.x
  elseif k == 'Y' then return obj.y
  end
  return Vector2Methods[k]
end
function Vector2.new(x, y) if x == nil then x = 0 end if y == nil then y = x end return Vec2(x, y) end
Vector2.zero = Vec2(0, 0)
Vector2.one = Vec2(1, 1)
Vector2.xAxis = Vec2(1, 0)
Vector2.yAxis = Vec2(0, 1)

-- ---------- Vector3
local Vector3MT
local Vector3 = {}
local function Vec3(x, y, z)
  return setmetatable({ x = tonumber(x) or 0, y = tonumber(y) or 0, z = tonumber(z) or 0 }, Vector3MT)
end
Vector3MT = makeROTable('Vector3', nil, {
  __add = function(a, b) return Vec3(a.x + b.x, a.y + b.y, a.z + b.z) end,
  __sub = function(a, b) return Vec3(a.x - b.x, a.y - b.y, a.z - b.z) end,
  __mul = function(a, b)
    if raw_type(a) == 'number' then return Vec3(a * b.x, a * b.y, a * b.z) end
    if raw_type(b) == 'number' then return Vec3(a.x * b, a.y * b, a.z * b) end
    return Vec3(a.x * b.x, a.y * b.y, a.z * b.z)
  end,
  __div = function(a, b) return Vec3(a.x / b, a.y / b, a.z / b) end,
  __unm = function(a) return Vec3(-a.x, -a.y, -a.z) end,
  __eq = function(a, b) return a.x == b.x and a.y == b.y and a.z == b.z end,
  __tostring = function(v) return formatNum(v.x) .. ', ' .. formatNum(v.y) .. ', ' .. formatNum(v.z) end,
})
local Vector3Methods = {
  Dot = function(a, b) return a.x * b.x + a.y * b.y + a.z * b.z end,
  Cross = function(a, b) return Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) end,
  Angle = function(a, b)
    local m = a:Dot(b) / math.max(1e-12, a.Magnitude * b.Magnitude)
    return math.acos(math.clamp(m, -1, 1))
  end,
  FuzzyEq = function(a, b, eps) eps = eps or 0.001; return (a - b).Magnitude <= eps end,
  Lerp = function(a, b, t) t = math.clamp(tonumber(t) or 0, 0, 1); return a + (b - a) * t end,
  -- Roblox >= 0.87 API surface:
  Sign = function(a) return Vec3(math.sign(a.x), math.sign(a.y), math.sign(a.z)) end,
  Abs = function(a) return Vec3(math.abs(a.x), math.abs(a.y), math.abs(a.z)) end,
  Floor = function(a) return Vec3(math.floor(a.x), math.floor(a.y), math.floor(a.z)) end,
  Ceil = function(a) return Vec3(math.ceil(a.x), math.ceil(a.y), math.ceil(a.z)) end,
  Min = function(a, b) return Vec3(math.min(a.x, b.x), math.min(a.y, b.y), math.min(a.z, b.z)) end,
  Max = function(a, b) return Vec3(math.max(a.x, b.x), math.max(a.y, b.y), math.max(a.z, b.z)) end,
}
Vector3MT.__index = function(obj, k)
  if k == 'Magnitude' then return math.sqrt(obj.x ^ 2 + obj.y ^ 2 + obj.z ^ 2)
  elseif k == 'Unit' then
    local m = math.sqrt(obj.x ^ 2 + obj.y ^ 2 + obj.z ^ 2)
    if m == 0 then return Vec3(0, 0, 0) end
    return Vec3(obj.x / m, obj.y / m, obj.z / m)
  elseif k == 'X' then return obj.x
  elseif k == 'Y' then return obj.y
  elseif k == 'Z' then return obj.z
  end
  return Vector3Methods[k]
end
function Vector3.new(x, y, z)
  if x == nil then x, y, z = 0, 0, 0 end
  if y == nil and z == nil and raw_type(x) == 'table' then return Vec3(x.x, x.y, x.z) end
  return Vec3(x, y or x, z or x)
end
Vector3.zero = Vec3(0, 0, 0)
Vector3.one = Vec3(1, 1, 1)
Vector3.xAxis = Vec3(1, 0, 0)
Vector3.yAxis = Vec3(0, 1, 0)
Vector3.zAxis = Vec3(0, 0, 1)
function Vector3.FromNormalId(id)
  if typeof(id) == 'EnumItem' then id = id.Name end
  local map = { Top = Vec3(0, 1, 0), Bottom = Vec3(0, -1, 0), Left = Vec3(-1, 0, 0), Right = Vec3(1, 0, 0), Front = Vec3(0, 0, 1), Back = Vec3(0, 0, -1) }
  return map[id] or error('FromNormalId: unknown normal id ' .. raw_tostring(id), 2)
end
Vector3.FromAxis = function(axis)
  if typeof(axis) == 'EnumItem' then axis = axis.Name end
  local map = { X = Vec3(1, 0, 0), Y = Vec3(0, 1, 0), Z = Vec3(0, 0, 1) }
  return map[axis] or error('FromAxis: unknown axis ' .. raw_tostring(axis), 2)
end

-- ---------- CFrame
-- Row-major rotation stored as three Vector3 rows r1,r2,r3 + position (Vector3).
local CFrameMT
local function cfRowsMul(a, b) -- a.rows * b.rows
  local c1 = Vec3(b.r1.x, b.r2.x, b.r3.x)
  local c2 = Vec3(b.r1.y, b.r2.y, b.r3.y)
  local c3 = Vec3(b.r1.z, b.r2.z, b.r3.z)
  local function rowDot(rv) -- vector-row · each column of B
    return Vec3(rv.x * c1.x + rv.y * c1.y + rv.z * c1.z,
                rv.x * c2.x + rv.y * c2.y + rv.z * c2.z,
                rv.x * c3.x + rv.y * c3.y + rv.z * c3.z)
  end
  return { r1 = rowDot(a.r1), r2 = rowDot(a.r2), r3 = rowDot(a.r3) }
end
local function cfNew(r1, r2, r3, pos)
  return setmetatable({ r1 = r1, r2 = r2, r3 = r3, pos = pos or Vec3(0, 0, 0) }, CFrameMT)
end
local function rotX(a)
  local c, s = math.cos(a), math.sin(a)
  return { r1 = Vec3(1, 0, 0), r2 = Vec3(0, c, -s), r3 = Vec3(0, s, c) }
end
local function rotY(a)
  local c, s = math.cos(a), math.sin(a)
  return { r1 = Vec3(c, 0, s), r2 = Vec3(0, 1, 0), r3 = Vec3(-s, 0, c) }
end
local function rotZ(a)
  local c, s = math.cos(a), math.sin(a)
  return { r1 = Vec3(c, -s, 0), r2 = Vec3(s, c, 0), r3 = Vec3(0, 0, 1) }
end
local IDENTITY_ROWS = { r1 = Vec3(1, 0, 0), r2 = Vec3(0, 1, 0), r3 = Vec3(0, 0, 1) }
local function cfIdentity()
  return cfNew(IDENTITY_ROWS.r1, IDENTITY_ROWS.r2, IDENTITY_ROWS.r3, Vec3(0, 0, 0))
end
local function cfLookAt(at, target, up)
  local fwd = (target - at)
  local len = fwd.Magnitude
  if len < 1e-9 then fwd = Vec3(0, 0, -1) else fwd = fwd / len end
  local up0 = (typeof(up) == 'Vector3') and up or Vec3(0, 1, 0)
  local right = fwd:Cross(up0)
  local rlen = right.Magnitude
  if rlen < 1e-9 then right = Vec3(1, 0, 0) else right = right / rlen end
  local c3 = Vec3(0, 0, 0) - fwd
  local c2 = c3:Cross(right) -- = -fwd x right, completes right-handed basis
  if c2.Magnitude < 1e-9 then c2 = Vec3(0, 1, 0) else c2 = c2.Unit end
  local r1 = Vec3(right.x, c2.x, c3.x)
  local r2 = Vec3(right.y, c2.y, c3.y)
  local r3 = Vec3(right.z, c2.z, c3.z)
  return cfNew(r1, r2, r3, at)
end
CFrameMT = makeROTable('CFrame', nil, {
  __mul = function(a, b)
    local function cfOf(x)
      if typeof(x) == 'CFrame' then return x end
      return nil
    end
    local bcf = cfOf(b)
    if bcf then
      local rows = cfRowsMul(a, bcf)
      local p = a.pos + Vec3(a.r1:Dot(bcf.pos), a.r2:Dot(bcf.pos), a.r3:Dot(bcf.pos))
      return cfNew(rows.r1, rows.r2, rows.r3, p)
    end
    if typeof(b) == 'Vector3' then
      return Vec3(a.r1:Dot(b), a.r2:Dot(b), a.r3:Dot(b)) + a.pos
    end
    error('attempt to multiply CFrame by ' .. raw_type(b), 2)
  end,
  __add = function(a, b) if typeof(b) == 'Vector3' then return cfNew(a.r1, a.r2, a.r3, a.pos + b) end error('attempt to add CFrame and ' .. raw_type(b), 2) end,
  __sub = function(a, b) if typeof(b) == 'Vector3' then return cfNew(a.r1, a.r2, a.r3, a.pos - b) end error('attempt to subtract Vector3 from CFrame', 2) end,
  __eq = function(a, b)
    local d = 1e-9
    return (a.pos - b.pos).Magnitude < d and (a.r1 - b.r1).Magnitude < d and (a.r2 - b.r2).Magnitude < d and (a.r3 - b.r3).Magnitude < d
  end,
  __tostring = function(cf)
    local function n(v) return formatNum(v) end
    return string.format('%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s',
      n(cf.pos.x), n(cf.pos.y), n(cf.pos.z),
      n(cf.r1.x), n(cf.r1.y), n(cf.r1.z),
      n(cf.r2.x), n(cf.r2.y), n(cf.r2.z),
      n(cf.r3.x), n(cf.r3.y), n(cf.r3.z))
  end,
})
local CFrameMethods = {
  Inverse = function(self)
    local r1 = Vec3(self.r1.x, self.r2.x, self.r3.x)
    local r2 = Vec3(self.r1.y, self.r2.y, self.r3.y)
    local r3 = Vec3(self.r1.z, self.r2.z, self.r3.z)
    local p = Vec3(-r1:Dot(self.pos), -r2:Dot(self.pos), -r3:Dot(self.pos))
    return cfNew(r1, r2, r3, p)
  end,
  Lerp = function(self, goal, t)
    t = math.clamp(tonumber(t) or 0, 0, 1)
    local p = self.pos + (goal.pos - self.pos) * t
    local r1 = (self.r1 + (goal.r1 - self.r1) * t)
    local r2 = (self.r2 + (goal.r2 - self.r2) * t)
    local r3 = (self.r3 + (goal.r3 - self.r3) * t)
    -- re-orthonormalize (Gram-Schmidt)
    r1 = r1.Unit
    r2 = (r2 - r1 * r1:Dot(r2)).Unit
    r3 = r1:Cross(r2)
    return cfNew(r1, r2, r3, p)
  end,
  ToWorldSpace = function(self, cf) return self * cf end,
  ToObjectSpace = function(self, cf) return self:Inverse() * cf end,
  Components = function(self)
    return self.pos.x, self.pos.y, self.pos.z,
      self.r1.x, self.r1.y, self.r1.z,
      self.r2.x, self.r2.y, self.r2.z,
      self.r3.x, self.r3.y, self.r3.z
  end,
  ToEulerAnglesXYZ = function(self)
    local sy = self.r1.z
    local clamped = math.clamp(sy, -1, 1)
    local y = math.asin(clamped)
    local x, z
    if math.abs(clamped) < 0.9999999 then
      x = math.atan2(-self.r2.z, self.r3.z)
      z = math.atan2(-self.r1.y, self.r1.x)
    else
      x = math.atan2(self.r3.y, self.r2.y)
      z = 0
    end
    return x, y, z
  end,
  ToObjectSpace_named = nil,
}
CFrameMT.__index = function(obj, k)
  if k == 'Position' then return obj.pos end
  if k == 'X' then return obj.pos.x elseif k == 'Y' then return obj.pos.y elseif k == 'Z' then return obj.pos.z end
  -- LookVector: -third column
  if k == 'LookVector' then return -Vec3(obj.r1.z, obj.r2.z, obj.r3.z)
  elseif k == 'RightVector' then return Vec3(obj.r1.x, obj.r2.x, obj.r3.x)
  elseif k == 'UpVector' then return Vec3(obj.r1.y, obj.r2.y, obj.r3.y)
  elseif k == 'BackVector' then return Vec3(obj.r1.z, obj.r2.z, obj.r3.z)
  elseif k == 'LeftVector' then return -Vec3(obj.r1.x, obj.r2.x, obj.r3.x)
  elseif k == 'Rotation' then return cfNew(obj.r1, obj.r2, obj.r3, Vec3(0, 0, 0))
  end
  return CFrameMethods[k]
end
local CFrame = {}
local function cfFromAxisAngle(axis, angle)
  axis = typeof(axis) == 'Vector3' and axis.Unit or Vec3(0, 1, 0)
  local t = angle -- Rodrigues rotation formula
  local c, s = math.cos(t), math.sin(t)
  local x, y, z = axis.x, axis.y, axis.z
  local C = 1 - c
  local r1 = Vec3(c + x*x*C,     x*y*C - z*s, x*z*C + y*s)
  local r2 = Vec3(y*x*C + z*s,   c + y*y*C,   y*z*C - x*s)
  local r3 = Vec3(z*x*C - y*s,   z*y*C + x*s, c + z*z*C)
  return cfNew(r1, r2, r3, Vec3(0, 0, 0))
end
function CFrame.new(a, b, c, d2, e, f, g, h, i, j, k2, l)
  local at
  if a == nil then at = Vec3(0, 0, 0)
  elseif typeof(a) == 'Vector3' then at = a
  else at = Vec3(tonumber(a) or 0, tonumber(b) or 0, tonumber(c) or 0) end
  if b ~= nil and typeof(b) == 'Vector3' then
    return cfLookAt(at, b, c)
  end
  if j ~= nil then -- full 12-arg: CFrame.new(x,y,z, r11,r12,r13, r21,r22,r23, r31,r32,r33)
    local rx, ry, rz = j, k2, l
    return cfNew(Vec3(tonumber(d2) or 0, tonumber(e) or 0, tonumber(f) or 0),
                 Vec3(tonumber(g) or 0, tonumber(h) or 0, tonumber(i) or 0),
                 Vec3(tonumber(rx) or 0, tonumber(ry) or 0, tonumber(rz) or 0),
                 at)
  end
  return cfNew(IDENTITY_ROWS.r1, IDENTITY_ROWS.r2, IDENTITY_ROWS.r3, at)
end
function CFrame.Angles(rx, ry, rz)
  rx, ry, rz = tonumber(rx) or 0, tonumber(ry) or 0, tonumber(rz) or 0
  local rows = cfRowsMul(cfRowsMul(rotX(rx), rotY(ry)), rotZ(rz))
  return cfNew(rows.r1, rows.r2, rows.r3, Vec3(0, 0, 0))
end
CFrame.fromEulerAnglesXYZ = CFrame.Angles
CFrame.fromOrientation = CFrame.Angles
function CFrame.fromAxisAngle(axis, angle) return cfFromAxisAngle(axis, tonumber(angle) or 0) end
function CFrame.fromRotationBetweenVectors(a, b)
  a, b = a.Unit, b.Unit
  local axis = a:Cross(b)
  local s = axis.Magnitude
  if s < 1e-9 then
    if a:Dot(b) > 0 then return cfIdentity() end
    return cfFromAxisAngle(math.abs(a.y) < 0.9 and Vec3(0, 1, 0) or Vec3(1, 0, 0), math.pi)
  end
  return cfFromAxisAngle(axis, math.atan2(s, a:Dot(b)))
end
function CFrame.fromMatrix(at, right, up, back)
  right = right.Unit
  up = up and up.Unit or right:Cross(Vec3(0, 1, 0)).Unit
  back = back and back.Unit or right:Cross(up)
  return cfNew(Vec3(right.x, up.x, back.x), Vec3(right.y, up.y, back.y), Vec3(right.z, up.z, back.z), at)
end
CFrame.identity = cfIdentity()

-- ---------- Color3
local Color3MT
local Color3 = {}
local function Col3(r, g, b)
  return setmetatable({ r = math.clamp(r, 0, 1), g = math.clamp(g, 0, 1), b = math.clamp(b, 0, 1), R = 0, G = 0, B = 0 }, Color3MT)
end
local function col3_fresh(r, g, b)
  local c = Col3(r, g, b)
  c.R, c.G, c.B = c.r, c.g, c.b
  return c
end
Color3MT = makeROTable('Color3', nil, {
  __eq = function(a, b) return a.r == b.r and a.g == b.g and a.b == b.b end,
  __tostring = function(c) return string.format('%s, %s, %s', formatNum(c.r), formatNum(c.g), formatNum(c.b)) end,
})
Color3MT.__index = function(obj, k)
  if k == 'R' then return obj.r elseif k == 'G' then return obj.g elseif k == 'B' then return obj.b end
  local methods = {
    Lerp = function(a, b, t) t = math.clamp(tonumber(t) or 0, 0, 1); return col3_fresh(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t) end,
    ToHSV = function(c)
      local r, g, b = c.r, c.g, c.b
      local max, min = math.max(r, g, b), math.min(r, g, b)
      local v = max
      local d = max - min
      local s = max == 0 and 0 or d / max
      local h = 0
      if d ~= 0 then
        if max == r then h = ((g - b) / d) % 6 elseif max == g then h = (b - r) / d + 2 else h = (r - g) / d + 4 end
        h = h / 6
      end
      return h, s, v
    end,
  }
  return methods[k]
end
function Color3.new(r, g, b)
  if r == nil then return col3_fresh(0, 0, 0) end -- Roblox: Color3.new() is black
  if g == nil and b == nil and raw_type(r) == 'table' then return col3_fresh(r.r or 0, r.g or 0, r.b or 0) end
  return col3_fresh(tonumber(r) or 0, g == nil and r or tonumber(g) or 0, b == nil and (g == nil and r or tonumber(g)) or tonumber(b) or 0)
end
function Color3.fromRGB(r, g, b)
  return col3_fresh((tonumber(r) or 0) / 255, (tonumber(g) or 0) / 255, (tonumber(b) or 0) / 255)
end
function Color3.fromHSV(h, s, v)
  h = (h or 0) % 1; s = math.clamp(s or 0, 0, 1); v = math.clamp(v or 0, 0, 1)
  local i = math.floor(h * 6)
  local f = h * 6 - i
  local p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
  local r, g, b
  local m = i % 6
  if m == 0 then r, g, b = v, t, p elseif m == 1 then r, g, b = q, v, p
  elseif m == 2 then r, g, b = p, v, t elseif m == 3 then r, g, b = p, q, v
  elseif m == 4 then r, g, b = t, p, v else r, g, b = v, p, q end
  return col3_fresh(r, g, b)
end
Color3.fromHex = function(hex)
  hex = tostring(hex):gsub('^#', '')
  local r, g, b = hex:match('^(%x%x)(%x%x)(%x%x)$')
  if not r then error('Color3.fromHex: expected "#RRGGBB", got "' .. tostring(hex) .. '"', 2) end
  return Color3.fromRGB(tonumber(r, 16), tonumber(g, 16), tonumber(b, 16))
end
Color3.White = col3_fresh(1, 1, 1)
Color3.Black = col3_fresh(0, 0, 0)
Color3.Red = col3_fresh(1, 0, 0)
Color3.Green = col3_fresh(0, 1, 0)
Color3.Blue = col3_fresh(0, 0, 1)

-- ---------- BrickColor
local BrickColor_MT
local BrickColor = {}
local BRICK_COLORS = {
  [194] = { 'Medium stone grey', 136, 136, 136 }, [208] = { 'Institutional white', 242, 243, 245 },
  [1001] = { 'White', 244, 244, 244 }, [1002] = { 'Grey', 163, 162, 165 },
  [1003] = { 'Light red', 217, 133, 108 }, [1004] = { 'Bright red', 196, 40, 28 },
  [1005] = { 'Brick yellow', 215, 197, 154 }, [1006] = { 'Earth green', 106, 127, 63 },
  [1007] = { 'Bright green', 75, 151, 75 }, [1008] = { 'Sand blue', 74, 86, 130 },
  [1009] = { 'Dark green', 59, 93, 74 }, [1010] = { 'Silver', 156, 143, 127 },
  [1011] = { 'Sand violet', 163, 132, 152 }, [1012] = { 'Maroon', 89, 34, 40 },
  [1013] = { 'Dark grey', 109, 110, 108 }, [1014] = { 'Reddish brown', 235, 156, 128 },
  [1015] = { 'Reddish orange', 202, 75, 25 }, [1016] = { 'Cream', 238, 199, 123 },
  [1017] = { 'Rust', 187, 67, 0 }, [1018] = { 'Olive', 124, 143, 14 },
  [1019] = { 'New Yeller', 248, 217, 43 }, [1020] = { 'Bright blue', 4, 175, 236 },
  [1021] = { 'Teal', 0, 143, 180 }, [1022] = { 'Light navy', 16, 93, 139 },
  [1023] = { 'Deep orange', 255, 119, 0 }, [1024] = { 'Orange', 255, 166, 0 },
  [1025] = { 'Tan', 152, 194, 177 }, [1026] = { 'Mustard', 230, 133, 0 },
  [1027] = { 'Gold', 221, 226, 0 }, [1028] = { 'Dark orange', 234, 184, 146 },
  [1030] = { 'Black', 29, 29, 29 }, [1031] = { 'Sky blue', 150, 244, 255 },
  [1062] = { 'Bright yellow', 243, 215, 128 },
}
local BRICK_BY_NAME = {}
for num, entry in pairs(BRICK_COLORS) do BRICK_BY_NAME[entry[1]] = { num, entry[2], entry[3], entry[4] } end
local function BrickCol(num, r, g, b, name)
  local c = col3_fresh((r or 163) / 255, (g or 162) / 255, (b or 165) / 255)
  return setmetatable({ Number = num or 194, Name = name or 'Medium stone grey', Color = c }, BrickColor_MT)
end
BrickColor_MT = makeROTable('BrickColor', nil, {
  __tostring = function(bc) return bc.Name end,
  __eq = function(a, b) return a.Number == b.Number end,
})
BrickColor_MT.__index = { Red = nil } -- replaced below
function BrickColor.new(arg)
  if arg == nil then return BrickCol(194, 136, 136, 136, 'Medium stone grey') end
  if raw_type(arg) == 'number' then
    local e = BRICK_COLORS[arg]
    if not e then return BrickCol(arg, 163, 162, 165, 'Medium stone grey') end
    return BrickCol(arg, e[2], e[3], e[4], e[1])
  else
    local e = BRICK_BY_NAME[tostring(arg)]
    if not e then error('BrickColor.new: no BrickColor named "' .. tostring(arg) .. '" (emulated list is partial)', 2) end
    return BrickCol(e[1], e[2], e[3], e[4], arg)
  end
end
function BrickColor.Random() return BrickColor.new(math.random(1001, 1031)) end
function BrickColor.White() return BrickColor.new(1001) end
function BrickColor.Black() return BrickColor.new(1030) end
BrickColor_MT.__index = { colorProperty = nil } -- keep table as method holder below
BrickColor_MT.__index = {} -- any member falls to __newindex readonly error anyway

-- ---------- UDim / UDim2
local UDimMT, UDim2MT
local UDim = {}
local function udim(scale, offset) return setmetatable({ Scale = tonumber(scale) or 0, Offset = math.floor(tonumber(offset) or 0) }, UDimMT) end
UDimMT = makeROTable('UDim', nil, {
  __add = function(a, b) return udim(a.Scale + b.Scale, a.Offset + b.Offset) end,
  __sub = function(a, b) return udim(a.Scale - b.Scale, a.Offset - b.Offset) end,
  __mul = function(a, b) local s = raw_type(a) == 'number' and a or b; return udim(a.Scale * s, a.Offset * s) end,
  __eq = function(a, b) return a.Scale == b.Scale and a.Offset == b.Offset end,
  __tostring = function(u) return formatNum(u.Scale) .. ', ' .. formatNum(u.Offset) end,
})
UDimMT.__index = {}
local UDim2 = {}
local function udim2(xs, xo, ys, yo) return setmetatable({ X = udim(xs, xo), Y = udim(ys, yo) }, UDim2MT) end
UDim2MT = makeROTable('UDim2', nil, {
  __add = function(a, b) return udim2(a.X.Scale + b.X.Scale, a.X.Offset + b.X.Offset, a.Y.Scale + b.Y.Scale, a.Y.Offset + b.Y.Offset) end,
  __sub = function(a, b) return udim2(a.X.Scale - b.X.Scale, a.X.Offset - b.X.Offset, a.Y.Scale - b.Y.Scale, a.Y.Offset - b.Y.Offset) end,
  __mul = function(a, b) local s = raw_type(a) == 'number' and a or b; return udim2(a.X.Scale * s, a.X.Offset * s, a.Y.Scale * s, a.Y.Offset * s) end,
  __eq = function(a, b) return a.X == b.X and a.Y == b.Y end,
  __tostring = function(u) return string.format('%s, %s, %s, %s', formatNum(u.X.Scale), formatNum(u.X.Offset), formatNum(u.Y.Scale), formatNum(u.Y.Offset)) end,
})
UDim2MT.__index = {}
function UDim.new(scale, offset) return udim(scale, offset) end
function UDim2.new(xs, xo, ys, yo)
  if xs == nil then return udim2(0, 0, 0, 0) end
  if typeof(xs) == 'UDim' and typeof(xo) == 'UDim' then return udim2(xs.Scale, xs.Offset, xo.Scale, xo.Offset) end
  return udim2(tonumber(xs) or 0, tonumber(xo) or 0, tonumber(ys) or 0, tonumber(yo) or 0)
end
function UDim2.fromScale(x, y) return udim2(x, 0, y, 0) end
function UDim2.fromOffset(x, y) return udim2(0, x, 0, y) end
UDim2.zero = udim2(0, 0, 0, 0)

-- ---------- NumberRange
local NumberRange = {}
local NumberRangeMT = makeROTable('NumberRange', nil, { __tostring = function(r) return formatNum(r.Min) .. ' ' .. formatNum(r.Max) end, __eq = function(a, b) return a.Min == b.Min and a.Max == b.Max end })
NumberRangeMT.__index = {}
function NumberRange.new(min, max)
  min = tonumber(min) or 0; max = max == nil and min or (tonumber(max) or 0)
  return setmetatable({ Min = math.min(min, max), Max = math.max(min, max) }, NumberRangeMT)
end

-- ---------- NumberSequence / ColorSequence
local function keypointTable(x) local mt = makeROTable('NumberSequenceKeypoint', nil, { __tostring = function(k) return formatNum(k.Time) .. ', ' .. formatNum(k.Value) .. ', ' .. formatNum(k.Envelope) end }); mt.__index = {}; return setmetatable({ Time = x[1], Value = x[2], Envelope = x[3] or 0 }, mt) end
local NumberSequence = {}
local NumberSequenceMT = makeROTable('NumberSequence', nil, { __tostring = function(s) local parts = {}; for _, k in ipairs(s.Keypoints) do parts[#parts + 1] = tostring(k) end return table.concat(parts, ' | ') end })
NumberSequenceMT.__index = {}
function NumberSequence.new(a, b)
  if raw_type(a) == 'table' and a[1] and raw_type(a[1]) == 'table' then
    local pts = {}; for _, p in ipairs(a) do pts[#pts + 1] = keypointTable(p) end
    return setmetatable({ Keypoints = pts }, NumberSequenceMT)
  end
  a = tonumber(a) or 0
  if b == nil then
    return setmetatable({ Keypoints = { keypointTable{0, a, 0}, keypointTable{1, a, 0} } }, NumberSequenceMT)
  end
  return setmetatable({ Keypoints = { keypointTable{0, a, 0}, keypointTable{1, tonumber(b) or 0, 0} } }, NumberSequenceMT)
end
local NumberSequenceKeypoint = {}
function NumberSequenceKeypoint.new(time, value, envelope) return keypointTable{ tonumber(time) or 0, tonumber(value) or 0, tonumber(envelope) or 0 } end

local ColorSequenceKeypoint = {}
local function colorKeypoint(t, c, env)
  local mt = makeROTable('ColorSequenceKeypoint', nil, { __tostring = function(k) return formatNum(k.Time) .. ', ' .. tostring(k.Color) .. ', ' .. formatNum(k.Envelope) end })
  mt.__index = {}
  return setmetatable({ Time = t, Color = c, Envelope = env or 0 }, mt)
end
function ColorSequenceKeypoint.new(time, color, envelope)
  if typeof(color) ~= 'Color3' then error('ColorSequenceKeypoint.new: expected Color3, got ' .. raw_type(color), 2) end
  return colorKeypoint(tonumber(time) or 0, color, tonumber(envelope) or 0)
end
local ColorSequence = {}
local ColorSequenceMT = makeROTable('ColorSequence', nil, { __tostring = function(s) local parts = {}; for _, k in ipairs(s.Keypoints) do parts[#parts + 1] = tostring(k) end return table.concat(parts, ' | ') end })
ColorSequenceMT.__index = {}
function ColorSequence.new(a, b)
  if typeof(a) == 'Color3' then
    if b == nil then return setmetatable({ Keypoints = { colorKeypoint(0, a, 0), colorKeypoint(1, a, 0) } }, ColorSequenceMT) end
    return setmetatable({ Keypoints = { colorKeypoint(0, a, 0), colorKeypoint(1, b, 0) } }, ColorSequenceMT)
  end
  if raw_type(a) == 'table' then
    local pts = {}
    for _, p in ipairs(a) do
      if getmetatable(p) and getmetatable(p).__rbx_type == 'ColorSequenceKeypoint' then pts[#pts + 1] = p else pts[#pts + 1] = colorKeypoint(p.Time or p[1], p.Color or p[2], p.Envelope or p[3]) end
    end
    return setmetatable({ Keypoints = pts }, ColorSequenceMT)
  end
  error('ColorSequence.new: invalid arguments', 2)
end

-- ---------- Ray
local RayMT
local Ray = {}
local function ray(origin, direction)
  return setmetatable({ Origin = origin, Direction = direction }, RayMT)
end
RayMT = makeROTable('Ray', nil, {
  __tostring = function(r) return tostring(r.Origin) .. ', ' .. tostring(r.Direction) end,
  __eq = function(a, b) return a.Origin == b.Origin and a.Direction == b.Direction end,
})
RayMT.__index = function(obj, k)
  if k == 'Unit' then
    local m = obj.Direction.Magnitude
    return ray(obj.Origin, m == 0 and Vec3(0, 0, 0) or obj.Direction / m)
  end
  local methods = {
    ClosestPoint = function(r, point)
      local d = r.Direction
      local lenSq = d:Dot(d)
      if lenSq == 0 then return r.Origin end
      local t = (point - r.Origin):Dot(d) / lenSq
      return r.Origin + d * math.max(0, t)
    end,
    Distance = function(r, point)
      return (point - r:ClosestPoint(point)).Magnitude
    end,
    Intersect = function(r, part)
      return nil -- physics not emulated; raycast never hits
    end,
  }
  return methods[k]
end
function Ray.new(origin, direction)
  if typeof(origin) ~= 'Vector3' then error('Ray.new: expected Vector3 origin, got ' .. raw_type(origin), 2) end
  if direction ~= nil and typeof(direction) ~= 'Vector3' then error('Ray.new: expected Vector3 direction', 2) end
  return ray(origin, direction or Vec3(0, 0, 0))
end

-- ---------- Region3
local Region3 = {}
local Region3MT = makeROTable('Region3', nil, {
  __tostring = function(r) return tostring(r.CFrame.Position) .. ', ' .. tostring(r.Size) end,
})
Region3MT.__index = function(obj, k)
  if k == 'CFrame' then
    local c = (obj.Min + obj.Max) / 2
    local identity = cfIdentity()
    return cfNew(identity.r1, identity.r2, identity.r3, c)
  elseif k == 'Size' then
    return obj.Max - obj.Min
  end
  local methods = {
    ExpandToGrid = function(r, resolution)
      resolution = math.max(1e-6, tonumber(resolution) or 4)
      local min, max = r.Min, r.Max
      local function expand(p, dir) return Vec3(math.floor(p.x / resolution + (dir > 0 and 0 or 1)) * resolution, math.floor(p.y / resolution + (dir > 0 and 0 or 1)) * resolution, math.floor(p.z / resolution + (dir > 0 and 0 or 1)) * resolution) end
      return Region3.new(expand(min, -1), expand(max, 1))
    end,
  }
  return methods[k]
end
function Region3.new(min, max, axisAligned)
  min = typeof(min) == 'Vector3' and min or Vec3(0, 0, 0)
  max = typeof(max) == 'Vector3' and max or Vec3(0, 0, 0)
  return setmetatable({ Min = Vec3(math.min(min.x, max.x), math.min(min.y, max.y), math.min(min.z, max.z)), Max = Vec3(math.max(min.x, max.x), math.max(min.y, max.y), math.max(min.z, max.z)) }, Region3MT)
end

-- ---------- TweenInfo
local TweenInfo = {}
local TweenInfoMT = makeROTable('TweenInfo', nil, { __tostring = function(t) return string.format('(Time: %g, EasingStyle: %s, EasingDirection: %s)', t.Time, tostring(t.EasingStyle), tostring(t.EasingDirection)) end })
TweenInfoMT.__index = {}
function TweenInfo.new(time, easingStyle, easingDirection, repeatCount, reverses, delayTime)
  local defaultQuad = __rbx_getglobal('Enum') and Enum.EasingStyle and Enum.EasingStyle.Quad
  local defaultOut = __rbx_getglobal('Enum') and Enum.EasingDirection and Enum.EasingDirection.Out
  return setmetatable({
    Time = tonumber(time) or 1,
    EasingStyle = easingStyle or defaultQuad,
    EasingDirection = easingDirection or defaultOut,
    RepeatCount = math.floor(tonumber(repeatCount) or 0),
    Reverses = reverses and true or false,
    DelayTime = tonumber(delayTime) or 0,
  }, TweenInfoMT)
end

-- ---------- DateTime
local DateTime = {}
local DateTimeMT = makeROTable('DateTime', nil, {
  __tostring = function(dt) return os.date('!%Y-%m-%dT%H:%M:%SZ', dt.UnixTimestamp) end,
})
DateTimeMT.__index = {
  FormatLocalTime = function(self, fmt, locale)
    return os.date(fmt, self.UnixTimestamp)
  end,
}
function DateTime.now() return setmetatable({ UnixTimestamp = os.time(), UnixTimestampMillis = os.time() * 1000 }, DateTimeMT) end
function DateTime.fromUnixTimestamp(sec) sec = tonumber(sec) or 0; return setmetatable({ UnixTimestamp = math.floor(sec), UnixTimestampMillis = math.floor(sec * 1000) }, DateTimeMT) end
function DateTime.fromUnixTimestampMillis(ms) ms = tonumber(ms) or 0; return setmetatable({ UnixTimestamp = math.floor(ms / 1000), UnixTimestampMillis = math.floor(ms) }, DateTimeMT) end

-- ---------- Random
local Random = {}
local RandomMT = makeROTable('Random', nil, { __tostring = function() return 'Random' end })
RandomMT.__index = {
  NextNumber = function(self, min, max)
    if min == nil then return self._next() end
    if max == nil then max = min; min = 0 end
    return min + (max - min) * self._next()
  end,
  NextInteger = function(self, min, max)
    min, max = math.floor(tonumber(min) or 0), math.floor(tonumber(max) or 0)
    if max < min then min, max = max, min end
    return math.floor(self.NextNumber(self, min, max + 1))
  end,
  Clone = function(self)
    return Random.new(self._seed)
  end,
}
function Random.new(seed)
  seed = seed or os.time() + math.random(1, 1000000)
  -- xorshift32-ish PRNG, deterministic per seed
  local state = (math.floor(seed) % 2147483646) + 1
  local function next_u32()
    state = bit32.bxor(state, bit32.lshift(state, 13))
    state = bit32.bxor(state, bit32.rshift(state, 17))
    state = bit32.bxor(state, bit32.lshift(state, 5))
    state = bit32.band(state, 0xFFFFFFFF)
    return state
  end
  local self = setmetatable({}, RandomMT)
  rawset(self, '_seed', seed)
  rawset(self, '_next', function() return next_u32() / 4294967295 end)
  return self
end

-- ---------- Signals (RBXScriptSignal / RBXScriptConnection)
local SignalMT, ConnectionMT
local function newSignal()
  return setmetatable({ __rbx_type = 'RBXScriptSignal', __conns = {}, __waiting = {} }, SignalMT)
end
local function fireSignal(self, ...)
  local conns = {}
  for _, c in ipairs(self.__conns) do conns[#conns + 1] = c end
  for _, conn in ipairs(conns) do
    if conn.Connected then
      local ok, err = pcall(conn.__fn, ...)
      if not ok then warnWithLine('event handler error: ' .. raw_tostring(err)) end
    end
  end
  -- wake Signal:Wait waiters
  local waiting = self.__waiting
  self.__waiting = {}
  for _, w in ipairs(waiting) do
    local co = w.co
    if coroutine.status(co) == 'suspended' then coroutine.resume(co, ...) end
  end
end
SignalMT = {
  __rbx_type = 'RBXScriptSignal',
  __tostring = function() return 'RBXScriptSignal' end,
}
SignalMT.__index = {
  Connect = function(self, fn)
    assert(raw_type(fn) == 'function', 'attempt to connect a ' .. raw_type(fn) .. ' value, expected function')
    local conn = setmetatable({ __rbx_type = 'RBXScriptConnection', Connected = true, __signal = self, __fn = fn }, ConnectionMT)
    self.__conns[#self.__conns + 1] = conn
    return conn
  end,
  Once = function(self, fn)
    assert(raw_type(fn) == 'function', 'Once expects a function')
    local conn
    conn = setmetatable({}, ConnectionMT)
    conn.__rbx_type = 'RBXScriptConnection'
    conn.Connected = true
    conn.__signal = self
    conn.__fn = function(...)
      conn.Connected = false
      return fn(...)
    end
    self.__conns[#self.__conns + 1] = conn
    return conn
  end,
  Wait = function(self)
    local co = coroutine.running()
    assert(co, 'RBXScriptSignal:Wait() called without a running coroutine')
    self.__waiting[#self.__waiting + 1] = { co = co }
    return coroutine.yield()
  end,
  Fire = function(self, ...) fireSignal(self, ...) end,
  DisconnectAll = function(self)
    for _, c in ipairs(self.__conns) do c.Connected = false end
    self.__conns = {}
  end,
}
ConnectionMT = {
  __rbx_type = 'RBXScriptConnection',
  __tostring = function() return 'RBXScriptConnection' end,
}
ConnectionMT.__index = {
  Disconnect = function(self) self.Connected = false end,
  disconnect = function(self) self.Connected = false end,
}

-- ============================================================ Enum
local Enum = {}
local enumCache = {}      -- "KeyCode" -> enum table
local ENUM_ZERO = {}      -- enum name -> default (value 0) item
local function buildEnumType(enumName, items)
  local enumTable = {}
  for _, item in ipairs(items) do
    local itemName, itemValue = item[1], item[2]
    local ei = setmetatable({
      __rbx_type = 'EnumItem',
      Name = itemName,
      Value = itemValue,
      EnumType = enumTable,
    }, {
      __rbx_type = 'EnumItem',
      __tostring = function(self) return 'Enum.' .. self.EnumType.__enumName .. '.' .. self.Name end,
    })
    enumTable[itemName] = ei
    if itemValue == 0 and not ENUM_ZERO[enumName] then ENUM_ZERO[enumName] = ei end
  end
  if not ENUM_ZERO[enumName] then for _, item in ipairs(items) do ENUM_ZERO[enumName] = enumTable[item[1]] break end end
  enumTable.__enumName = enumName
  setmetatable(enumTable, {
    __rbx_type = 'Enum',
    __tostring = function() return 'Enum.' .. enumName end,
    __index = {
      GetEnumItems = function()
        local out = {}
        for _, item in ipairs(items) do out[#out + 1] = enumTable[item[1]] end
        return out
      end,
      GetEnumName = function() return enumName end,
    },
    __newindex = function(_, k) error('attempt to set a read-only member "' .. tostring(k) .. '" on Enum.' .. enumName, 2) end,
  })
  return enumTable
end
for _, enumDef in ipairs(API.enums) do
  local name, items = enumDef[1], enumDef[2]
  Enum[name] = buildEnumType(name, items)
  enumCache[name] = Enum[name]
end
setmetatable(Enum, {
  __rbx_type = 'Enums',
  __tostring = function() return 'Enums' end,
  __index = function(_, k)
    local t = enumCache[k]
    if not t then error('Enum.' .. tostring(k) .. ' is not a valid enum (this mock only knows the enums in the API dump)', 2) end
    return t
  end,
  __newindex = function(_, k) error('attempt to set a read-only member "' .. tostring(k) .. '" on Enum', 2) end,
})

-- ============================================================ Instance system
local CLASS = {}
for name, info in pairs(API.classes) do
  local chain, cur, guard = {}, name, {}
  while cur and not guard[cur] do
    guard[cur] = true
    local c = API.classes[cur]
    if not c then break end
    table.insert(chain, 1, { name = cur, info = c })
    cur = c.s
  end
  local props, funcs, events = {}, {}, {}
  local chainNames = {}
  for _, link in ipairs(chain) do
    chainNames[#chainNames + 1] = link.name
    for _, p in ipairs(link.info.p) do props[p[1]] = { t = p[2], cat = p[3], ro = p[4] == 1, dep = p[5] == 1 } end
    for nm in pairs(link.info.f) do funcs[nm] = true end
    for _, e in ipairs(link.info.e) do events[e] = true end
  end
  CLASS[name] = { props = props, funcs = funcs, events = events, chain = chainNames }
end
local CLASS_LC = {}
for n in pairs(CLASS) do CLASS_LC[n:lower()] = n end

-- legacy member referenced by pre-2020 scripts (removed from the public API dump).
-- FilteringEnabled existed on Workspace until 2022 (bool); emulated here for old scripts.
for _, cls in ipairs({ 'Workspace' }) do
  if CLASS[cls] then
    CLASS[cls].props['FilteringEnabled'] = { t = 'bool', cat = 'Primitive', ro = false, dep = true }
  end
end

local ALL_INSTANCES = setmetatable({}, { __mode = 'k' })
local TAG_SIGNALS = {} -- tag -> { added = signal, removed = signal }

-- signals already defined above; expose helper
local function sig(o, key)
  local s = o.__signals[key]
  if not s then
    -- replicate newSignal here (defined earlier in file)
    s = setmetatable({ __rbx_type = 'RBXScriptSignal', __conns = {}, __waiting = {} }, SignalMT)
    o.__signals[key] = s
  end
  return s
end
local function maybeFire(o, key, ...)
  local s = o.__signals[key]
  if s then fireSignal(s, ...) end
end
local function firePropChanged(o, name)
  maybeFire(o, 'Changed', name)
  maybeFire(o, '__pc:' .. name, name)
end

-- deep copy for data stores / attributes / clone
local function deepcopy(v, seen)
  local t = raw_type(v)
  if t ~= 'table' then
    if t == 'userdata' and getmetatable(v) and getmetatable(v).__rbx_type then
      return v -- datatypes are value objects; share
    end
    return v
  end
  seen = seen or {}
  if seen[v] then return seen[v] end
  if v == json_null then return json_null end
  local out = {}
  seen[v] = out
  for k2, v2 in pairs(v) do out[deepcopy(k2, seen)] = deepcopy(v2, seen) end
  return out
end

-- ============================================================ instance internals
local Instance = {} -- global table
local mtCache = {}

local SPECIAL_PROP = {
  Players = {
    LocalPlayer = function(self)
      for _, c in ipairs(self.__children) do if c.__class == 'Player' then return c end end
      return nil
    end,
  },
}

local SPECIAL = {}

local function findSpecial(chainNames, method)
  -- subclass wins: walk chain from most-derived to most-base
  for i = #chainNames, 1, -1 do
    local cls = chainNames[i]
    local set = SPECIAL[cls]
    if set and set[method] then return set[method] end
  end
  return nil
end

local function newInstanceRaw(canon, parent)
  local info = CLASS[canon]
  assert(info, 'internal: unknown class ' .. tostring(canon))
  local obj = {
    __class = canon,
    __props = { Name = canon },
    __signals = {},
    __children = {},
    __parent = false, -- false = detached (raw key must exist so __index isn't hit)
    __tags = {},
    __attrs = {},
    __methodCache = {},
    __destroyed = false,
  }
  setmetatable(obj, getMT(canon))
  ALL_INSTANCES[obj] = true
  if parent ~= nil then
    if typeof(parent) ~= 'Instance' then error('attempt to parent an Instance to a ' .. raw_type(parent), 3) end
    setParent(obj, parent)
  end
  return obj
end

local function childrenOf(o) return o.__children end
local function isDescendantOf(o, ancestor)
  local cur = o.__parent
  while cur do
    if rawequal(cur, ancestor) then return true end
    cur = cur.__parent
  end
  return false
end

local function fireDescendantEvents(root, eventName, desc)
  local cur = root
  while cur do
    maybeFire(cur, eventName, desc)
    cur = cur.__parent == false and nil or cur.__parent
  end
end

local function removeFromParent(o)
  local old = o.__parent
  if not old or old == false then return end
  local idx = nil
  for i, c in ipairs(old.__children) do if rawequal(c, o) then idx = i break end end
  if idx then table.remove(old.__children, idx) end
  o.__parent = false
  maybeFire(old, 'ChildRemoved', o)
  fireDescendantEvents(old, 'DescendantRemoving', o)
end

local function fireAncestryChanged(o, newParent)
  maybeFire(o, 'AncestryChanged', o, newParent)
  for _, child in ipairs(o.__children) do fireAncestryChanged(child, newParent) end
end

function setParent(o, newParent)
  if newParent ~= nil and typeof(newParent) ~= 'Instance' then
    error('Parent must be an Instance or nil, got ' .. raw_type(newParent), 3)
  end
  if (o.__parent == false and newParent == nil) or rawequal(o.__parent, newParent) then return end
  removeFromParent(o)
  o.__parent = newParent or false
  if newParent then table.insert(newParent.__children, o) end
  if newParent then
    maybeFire(newParent, 'ChildAdded', o)
    fireDescendantEvents(newParent, 'DescendantAdded', o)
  end
  firePropChanged(o, 'Parent')
  fireAncestryChanged(o, newParent)
end

local function defaultFor(prop)
  local cat, t = prop.cat, prop.t
  if cat == 'Primitive' then
    if t == 'bool' or t == 'boolean' then return false end
    if t == 'string' or t == 'ProtectedString' or t == 'Content' or t == 'BinaryString' then return '' end
    if t == 'number' or t == 'float' or t == 'double' or t == 'int' or t == 'int64' or t == 'uint' or t == 'token' then return 0 end
    return nil
  elseif cat == 'DataType' then
    if t == 'Vector2' then return Vec2(0, 0)
    elseif t == 'Vector3' then return Vec3(0, 0, 0)
    elseif t == 'CFrame' then return cfIdentity()
    elseif t == 'Color3' then return Color3.fromRGB(163, 162, 165)
    elseif t == 'BrickColor' then return BrickColor.new(194)
    elseif t == 'UDim' then return UDim.new(0, 0)
    elseif t == 'UDim2' then return UDim2.new(0, 0, 0, 0)
    elseif t == 'NumberRange' then return NumberRange.new(0)
    elseif t == 'NumberSequence' then return NumberSequence.new(0)
    elseif t == 'ColorSequence' then return ColorSequence.new(Color3.White)
    elseif t == 'Ray' then return Ray.new(Vec3(0, 0, 0), Vec3(0, -1, 0))
    elseif t == 'Region3' then return Region3.new(Vec3(0, 0, 0), Vec3(0, 0, 0))
    elseif t == 'TweenInfo' then return TweenInfo.new(1)
    end
    return nil
  elseif cat == 'Enum' then
    return ENUM_ZERO[t]
  end
  return nil
end

local function checkWrite(prop, value, name, className)
  local cat, t = prop.cat, prop.t
  if cat == 'Primitive' then
    if t == 'bool' or t == 'boolean' then
      if raw_type(value) ~= 'boolean' then error(string.format("Unable to cast %s to property of '%s' type.", raw_type(value), name), 3) end
    elseif t == 'number' or t == 'float' or t == 'double' or t == 'int' or t == 'int64' or t == 'uint' or t == 'token' then
      if raw_type(value) ~= 'number' then error(string.format("Unable to cast %s to property of '%s' type.", raw_type(value), name), 3) end
    elseif t == 'string' or t == 'ProtectedString' or t == 'Content' or t == 'BinaryString' then
      if raw_type(value) ~= 'string' then error(string.format("Unable to cast %s to property of '%s' type.", raw_type(value), name), 3) end
    end
    return
  elseif cat == 'DataType' then
    local enforced = { Vector2 = true, Vector3 = true, CFrame = true, Color3 = true, BrickColor = true, UDim = true, UDim2 = true, NumberRange = true, NumberSequence = true, ColorSequence = true, Ray = true, Region3 = true, TweenInfo = true, DateTime = true, Random = true }
    if enforced[t] then
      if typeof(value) ~= t then error(string.format("Unable to cast %s to property of '%s' type.", typeof(value), name), 3) end
    end
    return
  elseif cat == 'Enum' then
    if typeof(value) ~= 'EnumItem' then error(string.format("Unable to cast %s to property of '%s' type.", typeof(value), name), 3) end
    local enumName = value.EnumType and value.EnumType.__enumName
    if enumName ~= t then error(string.format("Unable to cast Enum.%s to property of '%s' type.", tostring(enumName), name), 3) end
    return
  elseif cat == 'Class' then
    if value ~= nil and typeof(value) ~= 'Instance' then error(string.format("Unable to cast %s to property of '%s' type.", typeof(value), name), 3) end
    return
  end
end

-- ============================================================ SPECIAL methods
local warnedOnce = {}
local function warnOnce(key, msg)
  if warnedOnce[key] then return end
  warnedOnce[key] = true
  warnWithLine(msg)
end

local function fullNameOf(o)
  if rawequal(o, __rbx_getglobal('game')) then return 'game' end
  local parts, cur = {}, o
  while cur do
    if cur.__class == 'DataModel' then table.insert(parts, 1, 'game') break
    else table.insert(parts, 1, cur.__props and cur.__props.Name or cur.__class) end
    cur = cur.__parent
  end
  return table.concat(parts, '.')
end

local function destroyInstance(o)
  if o.__destroyed then return end
  maybeFire(o, 'Destroying')
  for _, child in ipairs({ unpack(o.__children) }) do destroyInstance(child) end
  removeFromParent(o)
  ALL_INSTANCES[o] = nil
  o.__destroyed = true
end

local function findChild(o, name, recursive)
  name = tostring(name):lower()
  for _, c in ipairs(o.__children) do
    if (c.__props.Name or ''):lower() == name then return c end
  end
  if recursive then
    for _, c in ipairs(o.__children) do
      local found = findChild(c, name, true)
      if found then return found end
    end
  end
  return nil
end

SPECIAL.Instance = {
  FindFirstChild = function(self, name, recursive)
    return findChild(self, name, recursive and true or false)
  end,
  FindFirstChildOfClass = function(self, className)
    local want = tostring(className):lower()
    for _, c in ipairs(self.__children) do if c.__class:lower() == want then return c end end
    return nil
  end,
  FindFirstChildWhichIsA = function(self, className)
    className = tostring(className):lower()
    for _, c in ipairs(self.__children) do
      local cur = c
      local chain = {}
      local cn = CLASS[cur.__class]; if cn then for _, n in ipairs(cn.chain) do chain[n:lower()] = true end end
      if chain[className] then return c end
    end
    return nil
  end,
  WaitForChild = function(self, name, timeout)
    local found = findChild(self, name, false)
    if found then return found end
    if timeout == nil then
      warnOnce('waitfor:' .. tostring(name), string.format('Infinite yield possible on %s:WaitForChild("%s") (emulated — returning nil after virtual 5s)', fullNameOf(self), tostring(name)))
      advance_time(5)
    else
      advance_time(tonumber(timeout) or 0)
    end
    return findChild(self, name, false)
  end,
  GetChildren = function(self)
    local out = {}
    for i, c in ipairs(self.__children) do out[i] = c end
    return out
  end,
  GetDescendants = function(self)
    local out = {}
    local function walk(o) for _, c in ipairs(o.__children) do out[#out + 1] = c; walk(c) end end
    walk(self)
    return out
  end,
  IsA = function(self, className)
    local want = tostring(className):lower()
    local info = CLASS[self.__class]
    if not info then return false end
    for _, n in ipairs(info.chain) do if n:lower() == want then return true end end
    return false
  end,
  IsDescendantOf = function(self, ancestor)
    if typeof(ancestor) ~= 'Instance' then error('IsDescendantOf: expected Instance', 2) end
    return isDescendantOf(self, ancestor)
  end,
  IsAncestorOf = function(self, descendant)
    if typeof(descendant) ~= 'Instance' then error('IsAncestorOf: expected Instance', 2) end
    return isDescendantOf(descendant, self)
  end,
  FindFirstAncestor = function(self, name)
    local want = tostring(name):lower()
    local cur = self.__parent
    while cur do if (cur.__props.Name or ''):lower() == want then return cur end cur = cur.__parent end
    return nil
  end,
  FindFirstAncestorOfClass = function(self, className)
    local want = tostring(className):lower()
    local cur = self.__parent
    while cur do if cur.__class:lower() == want then return cur end cur = cur.__parent end
    return nil
  end,
  FindFirstAncestorWhichIsA = function(self, className)
    local want = tostring(className):lower()
    local cur = self.__parent
    while cur do
      local info = CLASS[cur.__class]
      if info then for _, n in ipairs(info.chain) do if n:lower() == want then return cur end end end
      cur = cur.__parent
    end
    return nil
  end,
  GetFullName = function(self) return fullNameOf(self) end,
  Destroy = function(self) destroyInstance(self) end,
  ClearAllChildren = function(self)
    for _, c in ipairs({ unpack(self.__children) }) do destroyInstance(c) end
  end,
  Clone = function(self)
    local function cloneRec(src, parent)
      local dst = newInstanceRaw(src.__class)
      for k, v in pairs(src.__props) do dst.__props[k] = deepcopy(v) end
      for k, v in pairs(src.__attrs) do dst.__attrs[k] = deepcopy(v) end
      for tag in pairs(src.__tags) do dst.__tags[tag] = true end
      for _, child in ipairs(src.__children) do cloneRec(child, dst) end
      if parent then setParent(dst, parent) end
      return dst
    end
    return cloneRec(self, nil)
  end,
  GetPropertyChangedSignal = function(self, prop)
    return sig(self, '__pc:' .. tostring(prop))
  end,
  GetAttribute = function(self, name)
    return self.__attrs[tostring(name)]
  end,
  GetAttributes = function(self)
    local out = {}
    for k, v in pairs(self.__attrs) do out[k] = v end
    return out
  end,
  SetAttribute = function(self, name, value)
    name = tostring(name)
    if value ~= nil and raw_type(value) == 'table' then value = deepcopy(value) end
    self.__attrs[name] = value
    maybeFire(self, 'AttributeChanged', name)
    maybeFire(self, '__attr:' .. name, name)
  end,
  GetAttributeChangedSignal = function(self, name)
    return sig(self, '__attr:' .. tostring(name))
  end,
}

local SERVICE_WHITELIST = {
  Players = true, Lighting = true, Teams = true, StarterGui = true, StarterPlayer = true,
  ReplicatedFirst = true, ReplicatedStorage = true, ServerStorage = true, ServerScriptService = true,
  Debris = true, Chat = true, TestService = true, PolicyService = true, LocalizationService = true,
  ContentProvider = true, TextService = true, ContextActionService = true, UserInputService = true,
  TweenService = true, RunService = true, PathfindingService = true, CollectionService = true,
  HttpService = true, BadgeService = true, TeleportService = true, MarketplaceService = true,
  DataStoreService = true, MessagingService = true, SoundService = true, InsertService = true,
  AssetService = true, SocialService = true, VoiceChatService = true, ProximityPromptService = true,
  KeyframeSequenceProvider = true, ControllerService = true, VRService = true,
}
local function isServiceName(canon)
  return canon ~= nil and (canon:match('Service$') ~= nil or SERVICE_WHITELIST[canon] == true)
end
local function getServiceInstance(self, name)
  name = tostring(name)
  if name == 'Workspace' then return __rbx_getglobal('workspace') end
  local canon = CLASS_LC[name:lower()]
  if not canon or not isServiceName(canon) then
    error('GetService: "' .. name .. '" is not a valid service in the emulated environment', 2)
  end
  local cache = __rbx_getglobal('__service_cache') or {}
  if cache[canon] then return cache[canon] end
  -- adopt services already parented to the DataModel (created at setup)
  for _, c in ipairs(self.__children) do
    if c.__class == canon then cache[canon] = c; __rbx_setglobal('__service_cache', cache); return c end
  end
  local svc = newInstanceRaw(canon, self)
  svc.Name = canon
  cache[canon] = svc
  __rbx_setglobal('__service_cache', cache)
  return svc
end
SPECIAL.DataModel = {
  GetService = function(self, name) return getServiceInstance(self, name) end,
  IsLoaded = function() return true end,
  BindToClose = function() end,
  UnbindFromClose = function() end,
}

SPECIAL.Players = {
  GetPlayers = function(self)
    local out = {}
    for _, c in ipairs(self.__children) do if c.__class == 'Player' then out[#out + 1] = c end end
    return out
  end,
}

SPECIAL.TweenService = {
  Create = function(self, instance, tweenInfo, propertyTable)
    if typeof(instance) ~= 'Instance' then error('TweenService:Create expects an Instance', 2) end
    if typeof(tweenInfo) ~= 'TweenInfo' then error('TweenService:Create expects a TweenInfo', 2) end
    if raw_type(propertyTable) ~= 'table' then error('TweenService:Create expects a property table', 2) end
    local tween = {
      __rbx_type = 'Tween',
      Instance = instance,
      TweenInfo = tweenInfo,
      PlaybackState = Enum.PlaybackState.Begin,
      __conns = {},
    }
    local completed = setmetatable({ __rbx_type = 'RBXScriptSignal', __conns = {}, __waiting = {} }, SignalMT)
    tween.Completed = completed
    function tween.Play()
      for prop, value in pairs(propertyTable) do
        local ok, err = pcall(function() instance[prop] = value end)
        if not ok then warnWithLine('Tween: unable to set property "' .. tostring(prop) .. '": ' .. tostring(err)) end
      end
      tween.PlaybackState = Enum.PlaybackState.Completed
      fireSignal(completed, Enum.PlaybackState.Completed)
    end
    function tween.Cancel() tween.PlaybackState = Enum.PlaybackState.Cancelled; fireSignal(completed, Enum.PlaybackState.Cancelled) end
    function tween.Pause() tween.PlaybackState = Enum.PlaybackState.Paused end
    tween.CancelMethod = tween.Cancel
    return setmetatable(tween, { __rbx_type = 'Tween', __tostring = function() return 'Tween' end })
  end,
}

SPECIAL.DataStoreService = {}
local function makeDataStore(name, scope, ordered)
  local storeKey = (ordered and 'ordered:' or 'ds:') .. tostring(scope or 'global') .. '/' .. tostring(name)
  local mem = __rbx_getglobal('__ds_memory') or {}
  if not mem[storeKey] then mem[storeKey] = {} end
  __rbx_setglobal('__ds_memory', mem)
  local store = mem[storeKey]
  local ds = { __rbx_type = ordered and 'OrderedDataStore' or 'DataStore', __name = tostring(name) }
  function ds:GetAsync(key) return deepcopy(store[tostring(key)]) end
  function ds:SetAsync(key, value) store[tostring(key)] = deepcopy(value) return key end
  function ds:UpdateAsync(key, transform)
    local current = deepcopy(store[tostring(key)])
    local newVal = transform(current)
    if newVal ~= nil then store[tostring(key)] = deepcopy(newVal) return newVal end
    return current
  end
  function ds:IncrementAsync(key, delta)
    delta = delta or 1
    local cur = tonumber(store[tostring(key)]) or 0
    store[tostring(key)] = cur + delta
    return cur + delta
  end
  function ds:RemoveAsync(key) local old = store[tostring(key)]; store[tostring(key)] = nil; return deepcopy(old) end
  function ds:ListKeysAsync(prefix)
    prefix = prefix or ''
    local keys = {}
    for k in pairs(store) do if k:sub(1, #prefix) == prefix then keys[#keys + 1] = k end end
    table.sort(keys)
    return { GetCurrentPage = function() return keys end }
  end
  return setmetatable(ds, { __rbx_type = ds.__rbx_type, __tostring = function() return 'DataStore' end })
end
SPECIAL.DataStoreService.GetDataStore = function(self, name, scope) return makeDataStore(name, scope, false) end
SPECIAL.DataStoreService.GetOrderedDataStore = function(self, name, scope) return makeDataStore(name, scope, true) end

-- ============================================================ virtual network (stub)
-- No real HTTP requests are EVER sent by this environment.
-- __rbx_network_mode = 'off' (default): HttpEnabled = false — calls fail like a locked-down game.
-- __rbx_network_mode = 'stub': every request is logged ([network] METHOD url ...) and a canned
-- 200 response is returned instead, so scripts that need HTTP to proceed can keep running — offline.
-- __rbx_network_mode = 'real': OPT-IN real HTTP(S): the JS host performs the request synchronously
-- (browser: sync XHR — subject to CORS; Node: curl). Nothing else about the environment changes.
-- Inject a payload with __rbx_set_network_stub('...') to emulate a server response body.
local function __rbx_net_mode() return __rbx_getglobal('__rbx_network_mode') or 'off' end
local function __rbx_net_body() return __rbx_getglobal('__rbx_network_stub_body') or '' end
local function __rbx_net_request(method, url, body, headers)
  local mode = __rbx_net_mode()
  if mode == 'real' then
    -- real network (opt-in): delegate to the JS host. Fails soft: returns nil + message on error.
    local headerJson = '{}'
    if raw_type(headers) == 'table' then
      local okEnc, enc = pcall(json.encode, headers)
      if okEnc then headerJson = enc end
    end
    -- __js_http_request returns multiple values (no JSON in the hot path):
    -- success: true, statusCode, statusText, bodyBytes (binary-safe); failure: false, error
    local okCall, okFlag, a, b, c = pcall(function() local bodyArg = (body == nil) and nil or tostring(body) return __js_http_request(tostring(method), tostring(url), bodyArg, headerJson) end)
    if not okCall then
      warnWithLine(string.format('[network-real] %s %s FAILED: %s', tostring(method), tostring(url), tostring(okFlag)))
      return nil, 'HTTP request failed: ' .. tostring(okFlag)
    end
    if okFlag ~= true then
      warnWithLine(string.format('[network-real] %s %s FAILED: %s', tostring(method), tostring(url), tostring(a or 'unknown')))
      return nil, 'HTTP request failed: ' .. tostring(a or 'unknown error')
    end
    local status = tonumber(a) or 0
    warnWithLine(string.format('[network-real] %s %s -> %d', tostring(method), tostring(url), status))
    local bodyBytes = type(c) == 'string' and c or ''
    -- JS hosts that cannot pass binary Lua strings (luau-web, wasmoon) return the body
    -- base64-encoded and set __rbx_http_body_b64; decode here so consumers see bytes.
    if __rbx_getglobal('__rbx_http_body_b64') and bodyBytes ~= '' then
      local dec = __rbx_getglobal('base64decode')
      if type(dec) == 'function' then
        local okD, out = pcall(dec, bodyBytes)
        if okD and type(out) == 'string' then bodyBytes = out end
      end
    end
    return {
      Success = status >= 200 and status < 400,
      StatusCode = status,
      StatusMessage = tostring(b or ''),
      Body = bodyBytes,
      Headers = {},
    }
  end
  if mode ~= 'stub' then
    return nil, 'HttpService is disabled in this emulated environment (HttpEnabled = false)'
  end
  local headerText = ''
  if raw_type(headers) == 'table' then
    local parts = {}
    for k, v in pairs(headers) do parts[#parts + 1] = tostring(k) .. ': ' .. tostring(v) end
    if #parts > 0 then headerText = ' | headers: ' .. table.concat(parts, ', ') end
  end
  warnWithLine(string.format('[network] %s %s%s%s', method, tostring(url), headerText, body ~= nil and (' | body: ' .. tostring(body)) or ''))
  return {
    Success = true,
    StatusCode = 200,
    StatusMessage = 'OK (virtual network)',
    Body = __rbx_net_body(),
    Headers = {},
  }
end
__rbx_setglobal('__rbx_set_network_mode', function(mode)
  mode = tostring(mode)
  if mode ~= 'off' and mode ~= 'stub' and mode ~= 'real' then error("network mode must be 'off', 'stub' or 'real'", 2) end
  __rbx_setglobal('__rbx_network_mode', mode)
  if mode == 'stub' then warnWithLine('Virtual network ON — requests are logged and answered locally (no data leaves this tab)')
  elseif mode == 'real' then warnWithLine('REAL network ON — HTTP(S) requests are sent to remote servers. Only enable for scripts you trust.')
  else warnWithLine('Virtual network OFF — HTTP requests are disabled') end
  return mode
end)
__rbx_setglobal('__rbx_set_network_stub', function(body)
  if body == nil then __rbx_setglobal('__rbx_network_stub_body', nil) else __rbx_setglobal('__rbx_network_stub_body', tostring(body)) end
  warnWithLine('Virtual network stub body set (' .. tostring(body and #tostring(body) or 0) .. ' bytes)')
end)

SPECIAL.HttpService = {
  JSONEncode = function(self, value) return json.encode(value) end,
  JSONDecode = function(self, str) return json.decode(str) end,
  GenerateGUID = function(self, braces)
    local template = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
    local s = template:gsub('[xy]', function(c)
      local v = c == 'x' and math.random(0, 15) or math.random(8, 11)
      return string.format('%x', v)
    end)
    return braces and ('{' .. s .. '}') or s
  end,
  UrlEncode = function(self, str)
    return (tostring(str):gsub('([^%w%-_%.~])', function(c) return string.format('%%%02X', c:byte()) end))
  end,
  RequestAsync = function(_, opts)
    local mode = __rbx_net_mode()
    if mode ~= 'stub' and mode ~= 'real' then error('HttpService is disabled in this emulated environment (HttpEnabled = false)', 2) end
    opts = raw_type(opts) == 'table' and opts or {}
    local res, err = __rbx_net_request(tostring(opts.Method or 'GET'):upper(), opts.Url, opts.Body, opts.Headers)
    if not res then error(err or 'HTTP request failed', 2) end
    return res
  end,
  GetAsync = function(_, url)
    local res, err = __rbx_net_request('GET', url)
    if not res then error(err, 2) end
    if not res.Success then error(string.format('HTTP request failed: status %d', tonumber(res.StatusCode) or 0), 2) end
    return res.Body
  end,
  PostAsync = function(_, url, data, contentType)
    local res, err = __rbx_net_request('POST', url, data)
    if not res then error(err, 2) end
    if not res.Success then error(string.format('HTTP request failed: status %d', tonumber(res.StatusCode) or 0), 2) end
    return res.Body
  end,
  PutAsync = function(_, url, data)
    local res, err = __rbx_net_request('PUT', url, data)
    if not res then error(err, 2) end
    if not res.Success then error(string.format('HTTP request failed: status %d', tonumber(res.StatusCode) or 0), 2) end
    return res.Body
  end,
  PatchAsync = function(_, url, data)
    local res, err = __rbx_net_request('PATCH', url, data)
    if not res then error(err, 2) end
    if not res.Success then error(string.format('HTTP request failed: status %d', tonumber(res.StatusCode) or 0), 2) end
    return res.Body
  end,
  DeleteAsync = function(_, url)
    local res, err = __rbx_net_request('DELETE', url)
    if not res then error(err, 2) end
    if not res.Success then error(string.format('HTTP request failed: status %d', tonumber(res.StatusCode) or 0), 2) end
    return res.Body
  end,
}

SPECIAL.CollectionService = {}
local function tagSignals(tag)
  tag = tostring(tag)
  TAG_SIGNALS[tag] = TAG_SIGNALS[tag] or { added = nil, removed = nil }
  return TAG_SIGNALS[tag]
end
SPECIAL.CollectionService.AddTag = function(self, inst, tag)
  if typeof(inst) ~= 'Instance' then error('CollectionService:AddTag expects an Instance', 2) end
  tag = tostring(tag)
  if inst.__tags[tag] then return end
  inst.__tags[tag] = true
  local ts = tagSignals(tag)
  if ts.added then fireSignal(ts.added, inst) end
end
SPECIAL.CollectionService.RemoveTag = function(self, inst, tag)
  if typeof(inst) ~= 'Instance' then error('CollectionService:RemoveTag expects an Instance', 2) end
  tag = tostring(tag)
  if not inst.__tags[tag] then return end
  inst.__tags[tag] = nil
  local ts = tagSignals(tag)
  if ts.removed then fireSignal(ts.removed, inst) end
end
SPECIAL.CollectionService.HasTag = function(self, inst, tag)
  if typeof(inst) ~= 'Instance' then return false end
  return inst.__tags[tostring(tag)] == true
end
SPECIAL.CollectionService.GetTags = function(self, inst)
  if typeof(inst) ~= 'Instance' then return {} end
  local out = {}
  for tag in pairs(inst.__tags) do out[#out + 1] = tag end
  return out
end
SPECIAL.CollectionService.GetTagged = function(self, tag)
  tag = tostring(tag)
  local out = {}
  for inst in pairs(ALL_INSTANCES) do
    if not inst.__destroyed and inst.__tags[tag] then out[#out + 1] = inst end
  end
  return out
end
SPECIAL.CollectionService.GetInstanceAddedSignal = function(self, tag)
  local ts = tagSignals(tag)
  if not ts.added then ts.added = newSignal() end
  return ts.added
end
SPECIAL.CollectionService.GetInstanceRemovedSignal = function(self, tag)
  local ts = tagSignals(tag)
  if not ts.removed then ts.removed = newSignal() end
  return ts.removed
end

SPECIAL.Debris = {
  AddItem = function(self, inst, lifetime)
    if typeof(inst) ~= 'Instance' then error('Debris:AddItem expects an Instance', 2) end
    lifetime = tonumber(lifetime) or 10
    pending[#pending + 1] = { t = _vt + lifetime, seq = (function() pendingSeq = pendingSeq + 1 return pendingSeq end)(), fn = function() if not inst.__destroyed then destroyInstance(inst) end end, args = { n = 0 } }
  end,
}

SPECIAL.BadgeService = {
  AwardBadge = function() return true end,
  GetBadgeInfoAsync = function(self, badgeId) return { Name = 'Emulated Badge', Description = 'Awarded in the emulated environment', IsEnabled = true, IconImageId = 0 } end,
}

SPECIAL.TeleportService = {
  Teleport = function(self, placeId, players, spawnName) warnWithLine('TeleportService: Teleport is a no-op in the emulated environment') end,
  TeleportToPlaceInstance = function(self, placeId, instanceId, players) warnWithLine('TeleportService: no-op in the emulated environment') end,
  SetTeleportGui = function() end,
}

SPECIAL.MarketplaceService = {
  PromptGamePassPurchase = function() end,
  PromptProductPurchase = function() end,
  GetProductInfo = function() return { TargetId = 0, Name = 'Emulated Product', Description = '', PriceInRobux = 0, IsForSale = true, Creator = { Name = 'Emulated', Id = 1 } } end,
  UserOwnsGamePassAsync = function() return true end,
}

SPECIAL.Humanoid = {
  TakeDamage = function(self, amount)
    amount = tonumber(amount) or 0
    local cur = self.Health or 100
    self.Health = math.max(0, cur - amount)
    if self.Health == 0 and not self.__diedFired then
      self.__diedFired = true
      maybeFire(self, 'Died')
    end
  end,
}

SPECIAL.Sound = {
  Play = function() end, -- no audio device in the emulator; intentional no-op
  Stop = function() end,
  Pause = function() end,
  Resume = function() end,
}
SPECIAL.ParticleEmitter = { Emit = function() end, Clear = function() end }

SPECIAL.RunService = {
  IsServer = function() return true end,
  IsClient = function() return false end,
  IsStudio = function() return true end,
  IsRunning = function() return true end,
}

SPECIAL.PathfindingService = {
  CreatePath = function(self, settings)
    local path = {}
    local blocked = newSignal()
    path.Blocked = blocked
    function path:ComputeAsync(start, finish)
      self.__waypoints = { { Position = start }, { Position = finish } }
      return true
    end
    function path:GetWaypoints() return self.__waypoints or {} end
    return path
  end,
}

SPECIAL.TextService = {
  FilterStringAsync = function(self, text, fromUserId)
    return {
      GetNonChatStringForBroadcastAsync = function() return tostring(text) end,
      GetChatForUserAsync = function() return tostring(text) end,
    }
  end,
}

SPECIAL.ContentProvider = {
  PreloadAsync = function(self, assetList, callback)
    for _, asset in ipairs(assetList or {}) do
      if typeof(callback) == 'function' then pcall(callback, asset, 'Success') end
    end
  end,
}

SPECIAL.InsertService = {
  LoadAsset = function() error('InsertService: LoadAsset is not available in the emulated environment', 2) end,
}

-- Callable permissive decoy nodes: old Luraph / anti-tamper hierarchy walkers probe
-- deep fake object trees (workspace.FE.RemoteEvents...) and *call* what they find
-- (decoy remotes such as FireServer). Yielding plain table children here meant those
-- calls died with 'attempt to call a table value'. These nodes are tables that behave
-- like endless Roblox objects: every member read yields another callable node, so any
-- probe/chain/call succeeds and produces a truthy, side-effect-free result.
local permissiveMT
local function newPermissiveNode(name, parent)
  local node = { __permissive = true, __name = tostring(name or 'Node'), __parent = parent or false }
  return setmetatable(node, permissiveMT)
end
permissiveMT = {
  __rbx_type = 'Instance',
  __index = function(o, k)
    local v = rawget(o, k)
    if v ~= nil then return v end
    if k == 'Name' then return rawget(o, '__name') end
    if k == 'ClassName' then return 'Folder' end
    if k == 'Parent' then local p = rawget(o, '__parent'); if p == false then return nil end return p end
    local ch = rawget(o, '__permissive_children')
    if not ch then ch = {} rawset(o, '__permissive_children', ch) end
    if ch[k] == nil then ch[k] = newPermissiveNode(tostring(k), o) end
    return ch[k]
  end,
  __newindex = function(o, k, v) rawset(o, k, v) end,
  __call = function(o, ...) return newPermissiveNode('result') end,
  __tostring = function(o) return rawget(o, '__name') or 'Node' end,
  __len = function() return 0 end,
}

-- ============================================================ method resolution + namecall emulation
local function dbgAccess(kind, o, k)
  if __rbx_getglobal('__rbx_debug_access') then
    __js_warn(string.format('ACCESS %s %s.%s', kind, o.__class, tostring(k)))
  end
end
local function resolveMember(o, k)
  o = unwrapRef(o)
  dbgAccess('read', o, k)
  if k == 'Name' then return o.__props.Name end
  if k == 'ClassName' or k == 'className' then return o.__class end
  if k == 'Parent' then local p = o.__parent; if p == false then return nil end return p end
  local info = CLASS[o.__class]
  local pinfo = info.props[k]
  if pinfo then
    local sp = SPECIAL_PROP[o.__class] and SPECIAL_PROP[o.__class][k]
    if sp then return sp(o) end
    if o.__props[k] == nil then o.__props[k] = defaultFor(pinfo) end
    return o.__props[k]
  end
  if info.events[k] then return sig(o, k) end
  if info.funcs[k] then
    local cached = o.__methodCache[k]
    if cached then return cached end
    local spec = findSpecial(info.chain, k)
    local fn
    if spec then
      -- bound method: handle both part:Method(...) and local m = part.Method; m(...)
      fn = function(a, ...)
        if a == o then return spec(o, ...) end
        return spec(o, a, ...)
      end
    else
      fn = function()
        warnOnce('stub:' .. o.__class .. '.' .. k, string.format('%s:%s() is not emulated — the call did nothing', o.__class, k))
        return nil
      end
    end
    o.__methodCache[k] = fn
    return fn
  end
  if rawget(o, '__permissive') and type(k) == 'string' then
    -- anti-tamper hierarchy walkers (old Luraph): any member read on a permissive
    -- node yields another callable permissive child instead of nil.
    local ch = rawget(o, '__permissive_children')
    if not ch then ch = {} rawset(o, '__permissive_children', ch) end
    if ch[k] == nil then
      ch[k] = newPermissiveNode(k, o)
    end
    return ch[k]
  end
  if o.__class == 'DataModel' then
    -- game.Players style service access
    local canon = CLASS_LC[tostring(k):lower()]
    if canon and isServiceName(canon) then return getServiceInstance(o, canon) end
    -- legacy removed methods: clearer error than nil-call in compat mode / virtual network
    if __rbx_getglobal('__rbx_compat_unknown_members') or __rbx_net_mode() ~= 'off' then
      if k == 'HttpGet' or k == 'HttpPost' or k == 'HttpGetAsync' or k == 'HttpPostAsync' then
        local nmode = __rbx_net_mode()
        warnOnce('compat:datamodel:' .. tostring(k), string.format('game:%s is a removed Roblox API — requests are answered by the network layer (%s)', tostring(k), nmode))
        if nmode ~= 'off' then
          local method = (k == 'HttpGet' or k == 'HttpGetAsync') and 'GET' or 'POST'
          return function(_, url, body)
            local res, err = __rbx_net_request(method, url, body)
            if not res then error(err, 2) end
            return res.Body
          end
        end
        return function() error('game:' .. tostring(k) .. ' is not available (removed from Roblox; network disabled in the emulated environment)', 2) end
      end
    end
  end
  if __rbx_getglobal('__rbx_compat_unknown_members') then
    warnOnce('compat:read:' .. o.__class .. '.' .. tostring(k), string.format('%s.%s is not a valid member of %s — returning nil (compat mode)', o.__class, tostring(k), o.__class))
    return nil
  end
  error(string.format('"%s" is not a valid member of %s', tostring(k), o.__class), 2)
end

-- Default __namecall handler (executor slot). The active name lives in _namecallCurrent.
local function __rbx_default_namecall(o, ...)
  o = unwrapRef(o)
  local name = _namecallCurrent
  local member = resolveMember(o, name)
  return member(...)
end

-- ============================================================ metatable factory + Instance global
getMT = function(canon)
  if mtCache[canon] then return mtCache[canon] end
  local classInfo = CLASS[canon]
  local mt = {
    __rbx_type = 'Instance',
    __tostring = function(o) o = unwrapRef(o) return o.__class end,
    __namecall = __rbx_default_namecall,
    __index = function(o, k)
      o = unwrapRef(o)
      local nc = rawget(__rbx_debug_getmetatable(o) or {}, '__namecall')
      if nc and not rawequal(nc, __rbx_default_namecall) then
        -- a namecall hook is installed on this object's metatable: route every
        -- method call through it (Roblox __namecall semantics)
        return function(...)
          local prev = _namecallCurrent
          _namecallCurrent = k
          local r = pack(pcall(nc, o, ...))
          _namecallCurrent = prev
          if not r[1] then error(r[2], 2) end
          return unpack(r, 2, r.n)
        end
      end
      return resolveMember(o, k)
    end,
    __newindex = function(o, k, v)
      o = unwrapRef(o)
      dbgAccess('write', o, k)
      if o.__destroyed then error('attempt to set a property of a destroyed Instance', 2) end
      if k == 'ClassName' or k == 'className' then error('property "ClassName" is read-only', 2) end
      if k == 'Name' then
        if raw_type(v) ~= 'string' then error('Unable to cast ' .. raw_type(v) .. ' to property of "Name" type.', 2) end
        o.__props.Name = v
        firePropChanged(o, 'Name')
        return
      end
      if k == 'Parent' then setParent(o, v) return end
      local info = CLASS[o.__class]
      local pinfo = info.props[k]
      if pinfo then
        if pinfo.ro then error('property "' .. k .. '" is read-only', 2) end
        checkWrite(pinfo, v, k, o.__class)
        o.__props[k] = v
        firePropChanged(o, k)
        return
      end
      if info.funcs[k] then error('attempt to assign to a function property "' .. k .. '"', 2) end
      if info.events[k] then error('attempt to assign to an event "' .. k .. '"', 2) end
      if __rbx_getglobal('__rbx_compat_unknown_members') then
        warnOnce('compat:write:' .. o.__class .. '.' .. tostring(k), string.format('%s.%s is not a valid member of %s — write ignored (compat mode)', o.__class, tostring(k), o.__class))
        return
      end
      error(string.format('"%s" is not a valid member of %s', tostring(k), o.__class), 2)
    end,
  }
  mtCache[canon] = mt
  return mt
end

Instance.new = function(className, parent)
  className = tostring(className)
  local canon = CLASS_LC[className:lower()]
  if not canon then
    error("Unable to create an Instance of type '" .. className .. "'.", 2)
  end
  if canon == 'DataModel' then
    error("Unable to create an Instance of type 'DataModel'.", 2)
  end
  return newInstanceRaw(canon, parent)
end
__rbx_setglobal('Instance', Instance)

-- ============================================================ build the virtual world
local gameObj = newInstanceRaw('DataModel')
gameObj.Name = 'Emulated'
local workspaceObj = newInstanceRaw('Workspace', gameObj)
workspaceObj.Name = 'Workspace'
workspaceObj.__props['FilteringEnabled'] = true

-- Luraph v1 / older anti-tamper reads workspace.FE.RemoteEvents (pre-2020 replication
-- internals). Emulate a plausible shape: FE folder with an empty RemoteEvents folder.
if CLASS['Folder'] then
  CLASS['Workspace'].props['FE'] = { t = 'Instance', cat = 'Data', ro = true, dep = true }
  CLASS['Folder'].props['RemoteEvents'] = { t = 'Instance', cat = 'Data', ro = true, dep = true }
end
do
  local feObj = newInstanceRaw('Folder', workspaceObj)
  feObj.Name = 'FE'
  local reObj = newInstanceRaw('Folder', feObj)
  reObj.Name = 'RemoteEvents'
  workspaceObj.__props['FE'] = feObj
  feObj.__props['RemoteEvents'] = reObj
  rawset(feObj, '__permissive', true)
  rawset(reObj, '__permissive', true)
end

do
  local baseplate = newInstanceRaw('Part', workspaceObj)
  baseplate.Name = 'Baseplate'
  baseplate.Anchored = true
  baseplate.Size = Vec3(512, 20, 512)
  baseplate.Position = Vec3(0, -10, 0)
  baseplate.BrickColor = BrickColor.new(1002)
  baseplate.Material = Enum.Material.Grass

  local spawn = newInstanceRaw('SpawnLocation', workspaceObj)
  spawn.Name = 'SpawnLocation'
  spawn.Anchored = true
  spawn.Size = Vec3(6, 1, 6)
  spawn.Position = Vec3(0, 0.5, 0)
  spawn.Neutral = true
end

newInstanceRaw('ServerScriptService', gameObj)
newInstanceRaw('ServerStorage', gameObj)
newInstanceRaw('ReplicatedStorage', gameObj)
newInstanceRaw('StarterGui', gameObj)
newInstanceRaw('Lighting', gameObj)
local playersSvc = newInstanceRaw('Players', gameObj)
local lp = newInstanceRaw('Player', playersSvc)
lp.Name = 'Player1'
lp.UserId = 1337
lp.DisplayName = 'Player1'
do
  local char = newInstanceRaw('Model', workspaceObj)
  char.Name = 'Player1'
  local hrpClass = CLASS['HumanoidRootPart'] and 'HumanoidRootPart' or 'Part'
  local hrp = newInstanceRaw(hrpClass, char)
  hrp.Name = 'HumanoidRootPart'
  hrp.Anchored = true
  hrp.Size = Vec3(2, 2, 1)
  hrp.Position = Vec3(0, 3, 0)
  local head = newInstanceRaw('Part', char)
  head.Name = 'Head'
  head.Size = Vec3(2, 1, 1)
  head.Position = Vec3(0, 4.5, 0)
  head.Anchored = true
  local humanoid = newInstanceRaw('Humanoid', char)
  humanoid.Name = 'Humanoid'
  humanoid.MaxHealth = 100
  humanoid.Health = 100
  humanoid.WalkSpeed = 16
  humanoid.DisplayName = 'Player1'
  lp.Character = char
end

local sss = gameObj:FindFirstChildOfClass('ServerScriptService')
local scriptObj = Instance.new('Script', sss)
scriptObj.Name = 'Script'

__rbx_setglobal('game', gameObj)
__rbx_setglobal('workspace', workspaceObj)
__rbx_setglobal('script', scriptObj)
__rbx_setglobal('shared', {})

-- game.Loaded fires after the user's top-level script finishes loading
__rbx_setglobal('__fire_game_loaded', function()
  maybeFire(gameObj, 'Loaded')
  local plrs = playersSvc
  for _, p in ipairs(plrs.__children) do
    if p.__class == 'Player' then maybeFire(plrs, 'PlayerAdded', p) end
  end
  for _, p in ipairs(plrs.__children) do
    if p.__class == 'Player' and p.Character then maybeFire(p, 'CharacterAdded', p.Character) end
  end
end)

-- ============================================================ task + legacy time globals
local task = {}
-- advances with virtual wait() jumps AND real elapsed seconds (Roblox time()/elapsedTime() keep flowing on their own)
local _vt_wall = os.clock()
local function vtime_now() return _vt + (os.clock() - _vt_wall) end
task.wait = function(n)
  n = tonumber(n); if n == nil then n = 0.03 end
  if n < 0 then n = 0 end
  local before = _vt
  _vt = _vt + n
  pump_pending()
  return _vt - before
end
task.delay = function(t, fn, ...)
  assert(raw_type(fn) == 'function', 'task.delay: expected a function')
  local args = pack(...)
  pendingSeq = pendingSeq + 1
  pending[#pending + 1] = { t = _vt + math.max(0, tonumber(t) or 0), seq = pendingSeq, fn = fn, args = args }
  return true
end
task.defer = function(fn, ...) return task.delay(0, fn, ...) end
task.spawn = function(fn, ...)
  if raw_type(fn) == 'thread' then
    local ok, err = coroutine.resume(fn, ...)
    if not ok then warnWithLine('task.spawn: ' .. tostring(err)) end
    return fn
  end
  assert(raw_type(fn) == 'function', 'task.spawn: expected a function or thread')
  local co = coroutine.create(fn)
  local ok, err = coroutine.resume(co, ...)
  if not ok then warnWithLine('task.spawn: ' .. tostring(err)) end
  return co
end
task.cancel = function(thread)
  for i = #pending, 1, -1 do
    if pending[i].co == thread or pending[i].thread == thread then table.remove(pending, i) return true end
  end
  return false
end
task.step = function() end
task.synchronize = function() end
task.desynchronize = function() end
__rbx_setglobal('task', task)

__rbx_setglobal('wait', function(n)
  n = tonumber(n); if n == nil then n = 0.03 end
  if n < 0 then n = 0 end
  local before = _vt
  _vt = _vt + n
  pump_pending()
  return _vt - before
end)
__rbx_setglobal('spawn', function(fn) return task.spawn(fn) end)
__rbx_setglobal('delay', function(t, fn) return task.delay(t, fn) end)
__rbx_setglobal('elapsedTime', vtime_now)
__rbx_setglobal('time', vtime_now)
__rbx_setglobal('tick', function() return os.time() + (os.clock() % 1) end)

-- ============================================================ print / warn
__rbx_setglobal('print', function(...)
  local n = select('#', ...)
  local parts = {}
  for i = 1, n do parts[#parts + 1] = tostring(select(i, ...)) end
  __js_print(table.concat(parts, '\t'))
end)
__rbx_setglobal('warn', function(...)
  local n = select('#', ...)
  local parts = {}
  for i = 1, n do parts[#parts + 1] = tostring(select(i, ...)) end
  warnWithLine(table.concat(parts, ' '))
end)

-- ============================================================ printTable (debugging helper, like rodux/cmdr tooling)
__rbx_setglobal('printTable', function(t, indent)
  indent = indent or 0
  local pad = string.rep('  ', indent)
  local seen = {}
  local function dump(v, depth)
    local padi = string.rep('  ', depth)
    local t2 = raw_type(v)
    if t2 ~= 'table' then
      if typeof(v) == 'Instance' then return v:GetFullName() end
      return tostring(v)
    end
    if seen[v] then return '<cycle>' end
    seen[v] = true
    if depth >= 5 then return '{...}' end
    local parts = {}
    for k, v2 in pairs(v) do
      parts[#parts + 1] = string.format('%s  %s = %s', padi, tostring(k), dump(v2, depth + 1))
    end
    if #parts == 0 then return '{}' end
    return '{\n' .. table.concat(parts, ',\n') .. '\n' .. padi .. '}'
  end
  __js_print('printTable: ' .. dump(t, 0))
end)

__rbx_setglobal('__rbx_pump', pump_pending)

-- ============================================================ Executor compatibility API
-- Behaves like common Roblox executor environments (getgenv/hookfunction/...).
-- Semantics are emulated; anything that cannot be emulated faithfully is a
-- documented no-op. See the About panel.
__rbx_setglobal('getgenv', function() return __rbx_global end)
__rbx_setglobal('getrenv', function() return __rbx_global end)
-- Luau compatibility globals (Lua 5.3 moved these to table.*)
__rbx_setglobal('unpack', unpack)
-- Luau generic-for over a plain table iterates it raw (like pairs). The
-- preprocessor rewrites `for k, v in <expr> do` as `for k, v in __luau_iter(<expr>) do`;
-- this wrapper implements the runtime side of that extension.
__rbx_setglobal('__luau_iter', function(a, b, c, ...)
  if __rbx_getglobal('__rbx_debug_iter') and __rbx_iter_n and __rbx_iter_n < 40 then
    __rbx_iter_n = __rbx_iter_n + 1
    __js_warn('[iter] type(a)=' .. raw_type(a) .. ' has-b=' .. tostring(b ~= nil) .. ' has-c=' .. tostring(c ~= nil) .. ' nargs=' .. tostring(select('#', ...)))
  end
  if raw_type(a) == 'table' then return next, a, b end
  return a, b, c
end)

__rbx_setglobal('getfenv', function(_) return __rbx_global end)
__rbx_setglobal('getsenv', function(_) return __rbx_global end)
-- debug: log the first sightings of errors caught by pcall/xpcall inside the
-- emulated environment (reveals environment probes that fail under emulation).
do
  local __pcall, __xpcall, __metatable = pcall, xpcall, {}
  local function logErr(kind, err)
    if not __rbx_getglobal('__rbx_debug_pcall') then return end
    local key = tostring(err)
    local seen = __metatable[key] or 0
    if seen < 2 then
      __metatable[key] = seen + 1
      __js_warn('[' .. kind .. 'fail] ' .. key)
    end
  end
  __rbx_setglobal('pcall', function(f, ...)
    -- must relay ok + ALL return values (not just the first): obfuscated VMs
    -- (Luraph etc.) rely on pcall preserving the payload's return protocol.
    local results = { __pcall(f, ...) }
    if not results[1] then logErr('pcall', results[2]) end
    return unpack(results)
  end)
  __rbx_setglobal('xpcall', function(f, handler, ...)
    local results = { __xpcall(f, handler, ...) }
    if not results[1] then logErr('xpcall', results[2]) end
    return unpack(results)
  end)
end
__rbx_setglobal('setfenv', function(f, env)
  if __rbx_getglobal('__rbx_debug_setfenv') then
    pcall(function()
      local keys, n = {}, 0
      for k, v in pairs(env) do
        n = n + 1
        if #keys < 48 then keys[#keys + 1] = tostring(k) .. ':' .. raw_type(v) end
      end
      __js_warn('[setfenv] target=' .. tostring(f) .. ' keys=' .. tostring(n) .. ' {' .. table.concat(keys, ', ') .. '}')
    end)
  end
  return f
end) -- Luau setfenv; flat env in the emulator
__rbx_setglobal('getexecutorname', function() return 'Luau Workbench' end)
__rbx_setglobal('getexecutorversion', function() return '1.0' end)
__rbx_setglobal('identifyexecutor', function() return 'Luau Workbench', '1.0' end)
__rbx_setglobal('getversion', function() return 'Luau Workbench 1.0' end)
__rbx_setglobal('checkcaller', function() return true end)
__rbx_setglobal('iscclosure', function(f) return raw_type(f) == 'function' end)
__rbx_setglobal('islclosure', function(f) return raw_type(f) == 'function' end)
__rbx_setglobal('isourclosure', function(f) return raw_type(f) == 'function' end)
__rbx_setglobal('cloneref', function(o)
  -- reference proxy: behaves identically (shared state) but is a distinct object.
  -- Only identity-relevant raw keys are copied; all member access unwraps __rbx_ref.
  if raw_type(o) ~= 'table' or not rawget(o, '__class') then return o end
  local mt = __rbx_debug_getmetatable(o)
  if type(mt) ~= 'table' then return o end
  local proxy = { __class = rawget(o, '__class'), __rbx_ref = o }
  setmetatable(proxy, mt)
  return proxy
end)
__rbx_setglobal('compareinstances', function(a, b)
  if raw_type(a) == 'table' and raw_type(b) == 'table' then
    return rawequal(unwrapRef(a), unwrapRef(b))
  end
  return a == b
end)

-- executor-created closures (flagged by newcclosure)
local execClosures = setmetatable({}, { __mode = 'k' })
__rbx_setglobal('newcclosure', function(f)
  assert(raw_type(f) == 'function', 'newcclosure expects a function')
  execClosures[f] = true
  return f
end)
__rbx_setglobal('isexecutorclosure', function(f) return execClosures[f] == true end)
__rbx_setglobal('comparefunction', function(a, b) return rawequal(a, b) end)

-- environment tables are plain Lua tables in the emulator; readonly is a logical flag
local readonlyFlags = setmetatable({}, { __mode = 'k' })
__rbx_setglobal('isreadonly', function(t) return readonlyFlags[t] == true end)
__rbx_setglobal('setreadonly', function(t, v)
  assert(raw_type(t) == 'table', 'setreadonly expects a table')
  readonlyFlags[t] = v and true or nil
  return t
end)
__rbx_setglobal('make_readonly', function(t) return setreadonly(t, true) end)
__rbx_setglobal('make_writeable', function(t) return setreadonly(t, false) end)

-- raw metatable access (debug.getmetatable/setmetatable bypass __metatable)
__rbx_setglobal('getrawmetatable', function(obj) return __rbx_debug_getmetatable(obj) end)
__rbx_setglobal('setrawmetatable', function(obj, mt)
  __rbx_debug_setmetatable(obj, mt)
  return obj
end)
-- hookmetamethod(obj, event, hook) -> original metamethod (or nil)
__rbx_setglobal('hookmetamethod', function(obj, event, hook)
  assert(raw_type(event) == 'string', 'hookmetamethod expects an event name')
  assert(raw_type(hook) == 'function', 'hookmetamethod expects a function')
  local mt = __rbx_debug_getmetatable(obj)
  if not mt then return nil end
  local original = rawget(mt, event)
  rawset(mt, event, hook)
  return original
end)
-- hookfunction(original, hook) -> original. Registries the pair; calls to the
-- original cannot be transparently re-bound in the emulator (documented).
local hookedFunctions = setmetatable({}, { __mode = 'k' })
__rbx_setglobal('getnamecallmethod', function() return _namecallCurrent end)
__rbx_setglobal('hookfunction', function(original, hook)
  assert(raw_type(original) == 'function' and raw_type(hook) == 'function', 'hookfunction expects functions')
  hookedFunctions[original] = hook
  return original
end)
__rbx_setglobal('iscclosurehook', function(f) return hookedFunctions[f] ~= nil end)
__rbx_setglobal('getcallingscript', function()
  for inst in pairs(ALL_INSTANCES) do
    if inst.__class == 'Script' or inst.__class == 'LocalScript' then return inst end
  end
  return nil
end)

-- debug: log failures of the raw load() path too (obfuscators sometimes call it directly)
do
  __rbx_setglobal('load', function(src, chunkname, mode, env)
    if __rbx_version:find('5.1', 1, true) and __rbx_native_loadstring then
      -- Lua 5.1: loadstring(source, chunkname); extra 5.3-style args are discarded by the language
      return __rbx_native_loadstring(src, chunkname)
    elseif __rbx_native_load then
      -- 5.3/5.4/fengari: load(source, chunkname [, mode [, env]])
      -- fengari quirk: an explicit nil `env` as 4th arg compiles the chunk with a NIL
      -- _ENV upvalue (should be the global table). Only pass env when actually provided.
      local args = { src, chunkname }
      if mode ~= nil or env ~= nil then args[3] = mode end
      if env ~= nil then args[4] = env end
      local fn, err = __rbx_native_load(unpack(args))
      if not fn and __rbx_getglobal('__rbx_debug_load') then __js_warn('load failed: ' .. tostring(err)) end
      return fn, err
    elseif __rbx_native_loadstring then
      return __rbx_native_loadstring(src, chunkname)
    else
      -- Luau: no native load(); route through the engine-provided loadstring bridge.
      local bridge = __rbx_getglobal('__js_loadstring')
      if type(bridge) == 'function' then return bridge(src, chunkname) end
      return nil, 'load is not available in the Luau engine'
    end
  end)
end

-- loadstring (Luau) -> load
__rbx_setglobal('loadstring', function(code, chunkname)
  local src = tostring(code)
  if __js_preprocess_luau then
    local ok, out = pcall(__js_preprocess_luau, src)
    if ok and out then src = out end
  end
  local fn, err = load(src, chunkname or 'loadstring')
  local cnt = (__rbx_getglobal('__rbx_load_count') or 0) + 1
  __rbx_setglobal('__rbx_load_count', cnt)
  if fn then __rbx_setglobal('__rbx_load_ok', (__rbx_getglobal('__rbx_load_ok') or 0) + 1) else __rbx_setglobal('__rbx_load_fail', (__rbx_getglobal('__rbx_load_fail') or 0) + 1) end
  if not fn and __rbx_getglobal('__rbx_debug_load') then __js_warn('loadstring failed: ' .. tostring(err)) end
  if fn then
    if not execClosures then execClosures = setmetatable({}, { __mode = 'k' }) end
    execClosures[fn] = true
  end
  return fn, err
end)

-- instance inspection (executor staples), backed by the ALL_INSTANCES registry
__rbx_setglobal('getinstances', function()
  local out = {}
  for inst in pairs(ALL_INSTANCES) do out[#out + 1] = inst end
  return out
end)
__rbx_setglobal('getnilinstances', function()
  local out = {}
  for inst in pairs(ALL_INSTANCES) do
    if inst.__parent == false or inst.__parent == nil then out[#out + 1] = inst end
  end
  return out
end)
-- fire* family: trigger emulated signals directly
__rbx_setglobal('firesignal', function(signal, ...)
  if raw_type(signal) == 'table' and signal.__rbx_type == 'RBXScriptSignal' then
    fireSignal(signal, ...)
    return
  end
  error('firesignal expects an RBXScriptSignal', 2)
end)
local function firstPlayer()
  for inst in pairs(ALL_INSTANCES) do if inst.__class == 'Player' then return inst end end
  return nil
end
__rbx_setglobal('fireclickdetector', function(detector, distance, player)
  if raw_type(detector) ~= 'table' or not detector.__signals then error('fireclickdetector expects a ClickDetector', 2) end
  maybeFire(detector, 'MouseClick', player or firstPlayer())
end)
__rbx_setglobal('firetouchinterest', function(part, otherPart, toggle)
  if raw_type(part) ~= 'table' then error('firetouchinterest expects an Instance', 2) end
  if tostring(toggle):lower() == 'touch' then maybeFire(part, 'Touched', otherPart) else maybeFire(part, 'TouchEnded', otherPart) end
end)
__rbx_setglobal('fireserver', function(remote, ...)
  -- RemoteEvent:FireServer is already emulated; forward if possible
  if raw_type(remote) == 'table' and remote.FireServer then
    return remote:FireServer(...)
  end
  error('fireserver expects a RemoteEvent', 2)
end)

__rbx_setglobal('replicatesignal', function(signal, ...)
  -- emulated: no server exists; replicating locally is the closest honest behavior
  if raw_type(signal) == 'table' and signal.__rbx_type == 'RBXScriptSignal' then
    fireSignal(signal, ...)
    return
  end
  error('replicatesignal expects an RBXScriptSignal', 2)
end)

-- console aliases used by executor scripts
__rbx_setglobal('rconsolewarn', function(...) return warn(table.concat({ ... }, ' ')) end)
__rbx_setglobal('rconsoleerr', function(...) error(table.concat({ ... }, ' '), 2) end)

-- no-ops that must exist so scripts do not crash
__rbx_setglobal('protectgui', function() end)
__rbx_setglobal('protect_gui', function() end)
__rbx_setglobal('queue_on_teleport', function() end)
__rbx_setglobal('newtable', function() return {} end)
__rbx_setglobal('module', function() end)
__rbx_setglobal('dump', function() return '' end)
__rbx_setglobal('make_random_string', function(n) n = tonumber(n) or 16 local s = {} for _ = 1, n do s[#s + 1] = string.char(math.random(97, 122)) end return table.concat(s) end)
__rbx_setglobal('fireproxy', function() end)
__rbx_setglobal('fireclick', function() end)
__rbx_setglobal('saveinstance', function() return false end)
__rbx_setglobal('getactiverecords', function() return {} end)
__rbx_setglobal('plugin', __rbx_getglobal('plugin') or {})
__rbx_setglobal('syn', setmetatable({ protect_gui = function() end }, { __index = function() return function() end end }))

-- ============================================================ UNC / sUNC executor standard library
-- Covers the full public Unified Naming Convention (unified-naming-convention/NamingStandard,
-- archived 2024) and senS's sUNC (79 functions). Runs fully in the emulator: virtual in-memory
-- virtual filesystem, JS-backed md5/sha256/sha384/sha512, namecall-aware dispatch. No network, no real files.

-- ---------- shared helpers
math.randomseed((os.time() + math.floor(os.clock() * 1000)) % 100000)
local function randomBytes(n)
  n = math.floor(tonumber(n) or 16)
  if n <= 0 then return '' end
  local hex = __js_random_bytes_hex(n) -- 2 hex chars per byte (crypto-backed)
  local t = {}
  for i = 1, n * 2, 2 do t[#t + 1] = string.char(tonumber(hex:sub(i, i + 1), 16)) end
  return table.concat(t)
end

-- ---------- base64
local B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
local function b64encode(data)
  data = tostring(data)
  local out, pad = {}, (3 - #data % 3) % 3
  data = data .. string.rep('\0', pad)
  for i = 1, #data, 3 do
    local a, b, c = data:byte(i, i + 2)
    local n = a * 65536 + b * 256 + c
    local i1 = math.floor(n / 262144) % 64 + 1
    local i2 = math.floor(n / 4096) % 64 + 1
    local i3 = math.floor(n / 64) % 64 + 1
    local i4 = n % 64 + 1
    out[#out + 1] = B64:sub(i1, i1) .. B64:sub(i2, i2) .. B64:sub(i3, i3) .. B64:sub(i4, i4)
  end
  local s = table.concat(out)
  if pad == 1 then s = s:sub(1, #s - 1) .. '=' elseif pad == 2 then s = s:sub(1, #s - 2) .. '==' end
  return s
end
local B64DEC
local function b64decode(data)
  if not B64DEC then
    B64DEC = {}
    for i = 1, #B64 do B64DEC[B64:sub(i, i)] = i - 1 end
  end
  data = tostring(data):gsub('[^A-Za-z0-9+/=]', '')
  local trail = #data - #data:gsub('=+$', '')
  local out = {}
  for i = 1, #data, 4 do
    local c1 = B64DEC[data:sub(i, i)] or 0
    local c2 = B64DEC[data:sub(i + 1, i + 1)] or 0
    local c3 = B64DEC[data:sub(i + 2, i + 2)] or 0
    local c4 = B64DEC[data:sub(i + 3, i + 3)] or 0
    local n = c1 * 262144 + c2 * 4096 + c3 * 64 + c4 -- 24-bit payload (3 bytes)
    out[#out + 1] = string.char(math.floor(n / 65536), math.floor(n / 256) % 256, n % 256)
  end
  local s = table.concat(out)
  if trail > 0 then s = s:sub(1, #s - trail) end
  return s
end

-- ---------- virtual filesystem
local VFS = { files = {}, folders = { ['.'] = true }, display = {}, assets = {} }
local function vfsKey(path)
  local p = tostring(path or ''):gsub('\\', '/'):gsub('//+', '/'):gsub('^%./', ''):gsub('^/', ''):gsub('/$', '')
  if p == '' then return '.' end
  return p:lower()
end
local function vfsDisplay(path)
  local p = tostring(path or ''):gsub('\\', '/'):gsub('//+', '/'):gsub('^%./', ''):gsub('^/', ''):gsub('/$', '')
  if p == '' then return '.' end
  return p
end
local function parentOf(p)
  local i = p:match('^.*()/')
  if i then local par = p:sub(1, i - 1); return par ~= '' and par or '.' end
  return '.'
end
local function ensureFolder(p)
  if p == '.' or VFS.folders[p] then return end
  ensureFolder(parentOf(p))
  VFS.folders[p] = true
  VFS.display[p] = VFS.display[p] or p
end
local function isfileP(p) return VFS.files[p] ~= nil end
local function isfolderP(p)
  if p == '.' or VFS.folders[p] then return true end
  for key in pairs(VFS.files) do if key:sub(1, #p + 1) == p .. '/' then return true end end
  for key in pairs(VFS.folders) do if key ~= '.' and key:sub(1, #p + 1) == p .. '/' then return true end end
  return false
end
__rbx_setglobal('readfile', function(path)
  local key = vfsKey(path)
  local data = VFS.files[key]
  if data == nil then error('readfile: could not open file (' .. vfsDisplay(path) .. '): No such file or directory', 2) end
  return data
end)
__rbx_setglobal('writefile', function(path, data)
  local key = vfsKey(path)
  assert(key ~= '.', 'writefile: cannot write to the workspace root')
  ensureFolder(parentOf(key))
  VFS.files[key] = tostring(data)
  VFS.display[key] = vfsDisplay(path)
end)
__rbx_setglobal('appendfile', function(path, data)
  local key = vfsKey(path)
  ensureFolder(parentOf(key))
  VFS.files[key] = (VFS.files[key] or '') .. tostring(data)
  VFS.display[key] = vfsDisplay(path)
end)
__rbx_setglobal('delfile', function(path)
  local key = vfsKey(path)
  VFS.files[key] = nil
  VFS.display[key] = nil
end)
__rbx_setglobal('delfolder', function(path)
  local key = vfsKey(path)
  for k in pairs(VFS.files) do if key == '.' or k == key or k:sub(1, #key + 1) == key .. '/' then VFS.files[k] = nil VFS.display[k] = nil end end
  for k in pairs(VFS.folders) do if k ~= '.' and (k == key or k:sub(1, #key + 1) == key .. '/') then VFS.folders[k] = nil VFS.display[k] = nil end end
end)
__rbx_setglobal('makefolder', function(path) ensureFolder(vfsKey(path)) end)
__rbx_setglobal('isfile', function(path) return isfileP(vfsKey(path)) end)
__rbx_setglobal('isfolder', function(path) return isfolderP(vfsKey(path)) end)
__rbx_setglobal('listfiles', function(path)
  local key = vfsKey(path)
  if not isfolderP(key) then error('listfiles: could not find folder (' .. vfsDisplay(path) .. '): No such file or directory', 2) end
  local out = {}
  for k in pairs(VFS.files) do if parentOf(k) == key then out[#out + 1] = VFS.display[k] or k end end
  for k in pairs(VFS.folders) do if k ~= '.' and parentOf(k) == key then out[#out + 1] = VFS.display[k] or k end end
  table.sort(out)
  return out
end)
__rbx_setglobal('loadfile', function(path, chunkname)
  local key = vfsKey(path)
  local data = VFS.files[key]
  if data == nil then return nil, 'loadfile: could not open file (' .. vfsDisplay(path) .. ')' end
  return load(data, chunkname or vfsDisplay(path))
end)
__rbx_setglobal('dofile', function(path)
  local fn, err = loadfile(path)
  if not fn then error(err, 2) end
  return fn()
end)
__rbx_setglobal('getcustomasset', function(path, noCache)
  local key = vfsKey(path)
  if not isfileP(key) then error('getcustomasset: could not find file (' .. vfsDisplay(path) .. ')', 2) end
  if not noCache and VFS.assets[key] then return VFS.assets[key] end
  local id = b64encode(__js_sha256_hex(key)):gsub('[^A-Za-z0-9]', ''):sub(1, 16)
  local name = vfsDisplay(path):match('([^/]+)$') or 'file'
  local asset = 'rbxasset://' .. id .. '/' .. name
  if not noCache then VFS.assets[key] = asset end
  return asset
end)

-- Hosts without a JS bridge (omnilua WASM) cannot provide real crypto hashes or
-- synchronous HTTP. Fall back to deterministic non-cryptographic fingerprints so the
-- executor hash helpers stay functional, and fail REAL-network calls with a clear
-- message instead of 'attempt to call a nil value'.
local function __rbx_fingerprint_hex(data, nbytes)
  -- NOT MD5/SHA: a deterministic arithmetic fingerprint. Emulated environment only.
  data = tostring(data)
  local out = {}
  local counter = 0
  while #out * 4 < nbytes do
    counter = counter + 1
    local h = (2166136261 + (counter * 2654435761) % 4294967296) % 4294967296
    for i = 1, #data do
      h = (h * (16777619 + counter) + data:byte(i) * (counter + 7)) % 4294967296
    end
    h = (h * 2246822519) % 4294967296
    h = (h * 2654435761) % 4294967296
    h = (h * 16777619) % 4294967296
    out[#out + 1] = string.format('%08x', h)
  end
  return table.concat(out):sub(1, nbytes * 2)
end
if not __js_md5_hex then __js_md5_hex = function(s) return __rbx_fingerprint_hex(s, 16) end end
if not __js_sha256_hex then __js_sha256_hex = function(s) return __rbx_fingerprint_hex(s, 32) end end
if not __js_sha384_hex then __js_sha384_hex = function(s) return __rbx_fingerprint_hex(s, 48) end end
if not __js_sha512_hex then __js_sha512_hex = function(s) return __rbx_fingerprint_hex(s, 64) end end
if not __js_http_request then
  __js_http_request = function()
    return false, 'real network is unavailable on this engine (no host bridge); run plain .lua on Lua 5.1/5.3/5.4, or Luau/Roblox files, for REAL network mode'
  end
end

-- ---------- crypt
local function xorCipher(data, key, decode)
  key = tostring(key)
  if #key == 0 then key = 'luau-workbench' end
  local out = {}
  for i = 1, #data do
    local kb = key:byte(((i - 1) % #key) + 1)
    out[i] = string.char(bit32.bxor(data:byte(i), kb))
  end
  return table.concat(out)
end
local CRYPT_MARK = 'LWB1:'
local crypt = {
  base64encode = b64encode,
  base64decode = b64decode,
  base64 = { encode = b64encode, decode = b64decode },
  base64_encode = b64encode,
  base64_decode = b64decode,
}
crypt.hash = function(data, algorithm)
  local algo = tostring(algorithm or 'sha256'):lower():gsub('%-', '')
  if algo == 'md5' then return __js_md5_hex(tostring(data)):upper() end
  if algo == 'sha256' then return __js_sha256_hex(tostring(data)):upper() end
  if algo == 'sha384' then return __js_sha384_hex(tostring(data)):upper() end
  if algo == 'sha512' then return __js_sha512_hex(tostring(data)):upper() end
  error('crypt.hash: algorithm "' .. algo .. '" is not available in the emulated environment (md5, sha256, sha384, sha512)', 2)
end
crypt.encrypt = function(data, key, iv, mode)
  -- emulated authenticated-looking token (NOT AES) — clearly marked, reversible with the same key
  local body = b64encode(xorCipher(tostring(data), key))
  return CRYPT_MARK .. body, b64encode(tostring(iv or randomBytes(16)))
end
crypt.decrypt = function(data, key, iv, mode)
  local s = tostring(data)
  if s:sub(1, #CRYPT_MARK) == CRYPT_MARK then
    return xorCipher(b64decode(s:sub(#CRYPT_MARK + 1)), key)
  end
  return xorCipher(b64decode(s), key)
end
crypt.generatebytes = function(size)
  return b64encode(randomBytes(math.floor(tonumber(size) or 16)))
end
crypt.generatekey = function()
  return b64encode(randomBytes(32))
end
__rbx_setglobal('crypt', crypt)
__rbx_setglobal('base64encode', b64encode)
__rbx_setglobal('base64decode', b64decode)
local base64 = { encode = b64encode, decode = b64decode }
__rbx_setglobal('base64', base64)
__rbx_setglobal('base64_encode', b64encode)
__rbx_setglobal('base64_decode', b64decode)
-- lz4: marker-based emulation (documented; not the real LZ4 frame format)
__rbx_setglobal('lz4compress', function(data) return 'lz4:' .. b64encode(tostring(data)) end)
__rbx_setglobal('lz4decompress', function(data, size)
  local body = tostring(data):match('^lz4:(.*)$')
  if body then return b64decode(body) end
  return b64decode(tostring(data))
end)
__rbx_setglobal('restorefunction', function(f)
  hookedFunctions[f] = nil -- logical restore (same VM limits as hookfunction)
  return f
end)
__rbx_setglobal('clonefunction', function(f)
  assert(raw_type(f) == 'function', 'clonefunction expects a function')
  return function(...) return f(...) end
end)
__rbx_setglobal('comparefunction', function(a, b) return rawequal(a, b) end)
__rbx_setglobal('getfunctionhash', function(f)
  -- SHA-384 per sUNC; emulated input (function tostring, not bytecode — no bytecode access in fengari)
  return __js_sha384_hex(tostring(f))
end)

-- ---------- debug library extensions (sUNC debug.*)
-- Luau's debug table is readonly and ships only info/traceback — under Luau these
-- extensions are absent (feature-detectable) instead of crashing the prelude.
local __rbx_debug_readonly = (function()
  local ok = pcall(function()
    function debug.__rbx_mut_probe__(a) return a end
    debug.__rbx_mut_probe__ = nil
  end)
  return not ok
end)()
if not __rbx_debug_readonly then
do
  local dbg = debug
  -- UNC wants the value only; stock Lua returns (name, value)
  local stockGetupvalue = dbg.getupvalue
  dbg.getupvalue = function(f, index)
    local name, value = stockGetupvalue(f, index)
    return value
  end
  dbg.getupvalues = function(f)
    local out, i = {}, 1
    while true do
      local name, value = stockGetupvalue(f, i)
      if not name then break end
      out[i] = value
      i = i + 1
    end
    return out
  end
  dbg.setupvalue = function(f, index, value)
    local name = select(1, stockGetupvalue(f, index))
    if not name then return nil end
    return debug.setupvalue(f, index, value)
  end
  dbg.getstack = function(level, index)
    level = math.floor(tonumber(level) or 1) + 1 -- executor level 1 == current function's caller window
    if index ~= nil then
      local name, value = debug.getlocal(level, math.floor(tonumber(index)))
      return value
    end
    local out, i = {}, 1
    while true do
      local name, value = debug.getlocal(level, i)
      if not name then break end
      out[#out + 1] = value
      i = i + 1
    end
    return out
  end
  dbg.setstack = function(level, index, value)
    level = math.floor(tonumber(level) or 1) + 1
    local ok = pcall(debug.setlocal, level, math.floor(tonumber(index)), value)
    return ok
  end
  -- constants live in the VM's bytecode — not reachable from fengari; present but emulated
  dbg.getconstant = function(f, index) return nil end
  dbg.getconstants = function(f) return {} end
  dbg.setconstant = function(f, index, value) return nil end
  dbg.getprotos = function(f) return {} end
  dbg.getproto = function(f, index, active) return nil end
end
end

-- ---------- scripts (sUNC)
local _threadIdentity = 2
__rbx_setglobal('getthreadidentity', function() return _threadIdentity end)
__rbx_setglobal('getidentity', function() return _threadIdentity end)
__rbx_setglobal('getthreadcontext', function() return _threadIdentity end)
__rbx_setglobal('setthreadidentity', function(id) _threadIdentity = tonumber(id) or 2 end)
__rbx_setglobal('setidentity', function(id) _threadIdentity = tonumber(id) or 2 end)
__rbx_setglobal('setthreadcontext', function(id) _threadIdentity = tonumber(id) or 2 end)
local function instancesOfClasses(wanted)
  local out = {}
  for inst in pairs(ALL_INSTANCES) do if wanted[inst.__class] then out[#out + 1] = inst end end
  table.sort(out, function(a, b) return tostring(a) < tostring(b) end)
  return out
end
__rbx_setglobal('getscripts', instancesOfClasses or nil) -- replaced below (needs executor instance helper)
__rbx_setglobal('getrunningscripts', instancesOfClasses or nil)
__rbx_setglobal('getloadedmodules', instancesOfClasses or nil)
__rbx_setglobal('getscripts', function()
  return instancesOfClasses({ Script = true, LocalScript = true, ModuleScript = true })
end)
__rbx_setglobal('getrunningscripts', function()
  -- emulated superset: every emulated Script/LocalScript "runs"
  return instancesOfClasses({ Script = true, LocalScript = true })
end)
__rbx_setglobal('getloadedmodules', function(excludeCore)
  -- emulated superset: every ModuleScript in the emulated world counts as loaded
  return instancesOfClasses({ ModuleScript = true })
end)
__rbx_setglobal('getscriptclosure', function(script)
  -- emulated: scripts are not compilable in the emulator (no bytecode) — returns a no-op closure
  assert(raw_type(script) == 'table' and (script.__class == 'LocalScript' or script.__class == 'ModuleScript' or script.__class == 'Script'),
         'getscriptclosure expects a Script, LocalScript or ModuleScript')
  local fn = function(...) return nil end
  execClosures[fn] = true
  return fn
end)
__rbx_setglobal('getscriptfunction', __rbx_getglobal('getscriptclosure'))
__rbx_setglobal('getscriptbytecode', function(script)
  -- emulated: raw bytecode is not available in the emulated environment
  return nil
end)
__rbx_setglobal('dumpstring', __rbx_getglobal('getscriptbytecode'))
__rbx_setglobal('getscripthash', function(script)
  -- SHA-384 per sUNC; emulated input — scripts are not compilable in the emulator (no bytecode)
  local name = (raw_type(script) == 'table' and script.__props and tostring(script.__props.Name)) or tostring(script)
  return __js_sha384_hex('emulated-script:' .. tostring(script and script.__class) .. ':' .. name)
end)
__rbx_setglobal('getscriptfromthread', function(thread)
  return nil
end)
__rbx_setglobal('getreg', function()
  return debug.getregistry and debug.getregistry() or {}
end)
local function gcValues(includeTables)
  local out = {}
  for k, v in pairs(__rbx_global) do
    local t = raw_type(v)
    if t == 'function' or t == 'userdata' or (includeTables and t == 'table') then
      out[#out + 1] = v
    end
  end
  return out
end
__rbx_setglobal('getgc', function(includeTables)
  -- emulated: shallow scan of the global environment (not the VM heap)
  return gcValues(includeTables == true)
end)
__rbx_setglobal('filtergc', function(filterType, options, returnOne)
  local wanted = tostring(filterType or 'function'):lower()
  local out = {}
  for _, v in ipairs(gcValues(true)) do
    if raw_type(v) == wanted then
      local keep = true
      if raw_type(options) == 'table' then
        if options.ClassName ~= nil and (typeof(v) ~= 'Instance' or v.__class ~= options.ClassName) then keep = false end
        if options.Name ~= nil and (typeof(v) ~= 'Instance' or (v.__props and v.__props.Name) ~= options.Name) then keep = false end
        if options.Superclass ~= nil and (typeof(v) ~= 'Instance' or not v:IsA(options.Superclass)) then keep = false end
      end
      if keep then out[#out + 1] = v end
    end
  end
  local one = returnOne == true or (raw_type(options) == 'table' and options.returnOne == true)
  if one then return out[1] end
  return out
end)

-- ---------- cache library
local cacheSeen = setmetatable({}, { __mode = 'k' })
__rbx_setglobal('cache', {
  invalidate = function(object) cacheSeen[object] = nil end,
  iscached = function(object) return cacheSeen[object] == true end,
  replace = function(object, newObject) cacheSeen[object] = nil; if raw_type(newObject) == 'table' then cacheSeen[newObject] = true end end,
})

-- ---------- reflection (hidden/non-scriptable properties)
local scriptableOverrides = setmetatable({}, { __mode = 'k' })
__rbx_setglobal('gethiddenproperty', function(object, property)
  property = tostring(property)
  if raw_type(object) ~= 'table' then error('gethiddenproperty expects an Instance', 2) end
  return object.__props and object.__props[property], false -- no hidden properties in the emulated schema
end)
__rbx_setglobal('sethiddenproperty', function(object, property, value)
  property = tostring(property)
  if raw_type(object) ~= 'table' then error('sethiddenproperty expects an Instance', 2) end
  if object.__props then object.__props[property] = value end
  return false
end)
__rbx_setglobal('isscriptable', function(object, property)
  property = tostring(property)
  if raw_type(object) ~= 'table' or not object.__class then return nil end
  local info = CLASS[object.__class]
  if not info then return nil end
  if info.props[property] or info.funcs[property] or info.events[property] or property == 'Name' or property == 'Parent' then return true end
  return nil
end)
__rbx_setglobal('setscriptable', function(object, property, value)
  property = tostring(property)
  if raw_type(object) ~= 'table' then return false end
  local per = scriptableOverrides[object]
  if not per then per = {}; scriptableOverrides[object] = per end
  local prior = per[property] == nil and true or per[property]
  per[property] = not not value
  return prior
end)
__rbx_setglobal('getcallbackvalue', function(object, property)
  property = tostring(property)
  if raw_type(object) ~= 'table' or not object.__props then return nil end
  local v = object.__props[property]
  if raw_type(v) == 'function' then return v end
  return nil
end)

-- ---------- getconnections with real Connection proxies (sUNC)
__rbx_setglobal('getconnections', function(signal)
  if raw_type(signal) ~= 'table' or signal.__rbx_type ~= 'RBXScriptSignal' then
    error('getconnections expects an RBXScriptSignal', 2)
  end
  local out = {}
  for i, conn in ipairs(signal.__conns) do
    local proxy = {
      Enabled = conn.Connected,
      ForeignState = false,
      LuaConnection = true,
      Function = conn.__fn,
      Thread = nil,
    }
    function proxy:Fire(...)
      if conn.Connected then conn.__fn(...) end
    end
    function proxy:Defer(...)
      local args = pack(...)
      task.defer(function()
        if conn.Connected then conn.__fn(unpack(args, 1, args.n)) end
      end)
    end
    function proxy:Disconnect() conn.Connected = false proxy.Enabled = false end
    function proxy:Disable() conn.Connected = false proxy.Enabled = false end
    function proxy:Enable() conn.Connected = true proxy.Enabled = true end
    out[i] = proxy
  end
  return out
end)

-- ---------- instance extras (UNC instances)
__rbx_setglobal('fireproximityprompt', function(prompt, player)
  if raw_type(prompt) ~= 'table' then error('fireproximityprompt expects a ProximityPrompt', 2) end
  maybeFire(prompt, 'Triggered', player or firstPlayer())
end)
local hiddenUISingleton
__rbx_setglobal('gethui', function()
  if not hiddenUISingleton then
    hiddenUISingleton = newInstanceRaw('Folder')
    hiddenUISingleton.Name = 'HiddenUI'
  end
  return hiddenUISingleton
end)
__rbx_setglobal('setrbxclipboard', function(data)
  __rbx_setglobal('__rbx_clipboard', tostring(data))
  return true
end)

-- ---------- identity / misc
__rbx_setglobal('setfpscap', function(fps) return true end)
__rbx_setglobal('queueonteleport', function(code) end)
__rbx_setglobal('request', function(options)
  if __rbx_net_mode() ~= 'stub' and __rbx_net_mode() ~= 'real' then
    -- consistent with HttpService: requests are disallowed (HttpEnabled = false)
    return {
      Success = false,
      StatusCode = 403,
      StatusMessage = 'Forbidden',
      Body = 'Http requests are not allowed (HttpEnabled = false)',
      Headers = {},
    }
  end
  options = raw_type(options) == 'table' and options or {}
  return __rbx_net_request(tostring(options.Method or options.method or 'GET'):upper(), options.Url or options.url, options.Body or options.body, options.Headers or options.headers)
end)
__rbx_setglobal('http_request', __rbx_getglobal('request'))
__rbx_setglobal('http', { request = __rbx_getglobal('request') })
__rbx_setglobal('messagebox', function(text, caption, flags)
  warnWithLine('[MessageBox] ' .. tostring(caption) .. ': ' .. tostring(text))
  return 1 -- IDOK
end)
__rbx_setglobal('setclipboard', function(text)
  __rbx_setglobal('__rbx_clipboard', tostring(text)) -- virtual clipboard; the OS clipboard is never touched
end)
__rbx_setglobal('toclipboard', __rbx_getglobal('setclipboard'))

-- ---------- console (rconsole*)
__rbx_setglobal('rconsoleprint', function(text) __js_print(tostring(text)) end)
__rbx_setglobal('rconsoleclear', function() end)
__rbx_setglobal('rconsolecreate', function() return true end)
__rbx_setglobal('rconsoledestroy', function() return true end)
__rbx_setglobal('rconsolesettitle', function(title) end)
__rbx_setglobal('rconsolename', __rbx_getglobal('rconsolesettitle'))
__rbx_setglobal('rconsoleinput', function()
  warnWithLine('rconsoleinput: interactive input is not supported — returning ""')
  return ''
end)
__rbx_setglobal('consoleclear', __rbx_getglobal('rconsoleclear'))
__rbx_setglobal('consolecreate', __rbx_getglobal('rconsolecreate'))
__rbx_setglobal('consoledestroy', __rbx_getglobal('rconsoledestroy'))
__rbx_setglobal('consoleprint', __rbx_getglobal('rconsoleprint'))
__rbx_setglobal('consoleinput', __rbx_getglobal('rconsoleinput'))
__rbx_setglobal('consolesettitle', __rbx_getglobal('rconsolesettitle'))

-- ---------- input (mouse*, isrbxactive)
local inputWarned = false
local function inputNoop()
  if not inputWarned then
    inputWarned = true
    warnWithLine('mouse input cannot be dispatched in the emulated environment')
  end
end
__rbx_setglobal('isrbxactive', function() return true end)
__rbx_setglobal('isgameactive', __rbx_getglobal('isrbxactive'))
for _, name in ipairs({ 'mouse1click', 'mouse1press', 'mouse1release', 'mouse2click', 'mouse2press', 'mouse2release' }) do
  __rbx_setglobal(name, inputNoop)
end
__rbx_setglobal('mousemoveabs', function(x, y) inputNoop() end)
__rbx_setglobal('mousemoverel', function(x, y) inputNoop() end)
__rbx_setglobal('mousescroll', function(pixels) inputNoop() end)

-- ---------- Drawing (data-only drawing objects; nothing renders)
do
  local cache = {}
  local DrawingMT = { __rbx_type = 'Drawing', __tostring = function(o) return 'Drawing(' .. tostring(o.Type) .. ')' end }
  local function newDrawing(kind)
    local valid = { Line = true, Text = true, Image = true, Circle = true, Square = true, Quad = true, Triangle = true }
    local t = tostring(kind)
    if not valid[t] then error('Drawing.new: unknown drawing type "' .. t .. '"', 2) end
    local o = {
      Type = t,
      Visible = true,
      ZIndex = 0,
      Transparency = 1,
      Color = Color3.new(1, 1, 1),
      Thickness = 1,
      Filled = false,
      __isDrawing = true,
    }
    if t == 'Text' then o.Text = '' o.Font = 0 o.Size = 14 o.Position = Vector2.new(0, 0) o.Center = false o.Outline = false o.OutlineColor = Color3.new(0, 0, 0) o.TextBounds = Vector2.new(0, 0) end
    if t == 'Line' then o.From = Vector2.new(0, 0) o.To = Vector2.new(0, 0) end
    if t == 'Circle' then o.NumSides = 32 o.Radius = 10 o.Position = Vector2.new(0, 0) end
    if t == 'Square' then o.Size = Vector2.new(10, 10) o.Position = Vector2.new(0, 0) end
    if t == 'Image' then o.Data = '' o.Size = Vector2.new(10, 10) o.Position = Vector2.new(0, 0) o.Rounding = 0 end
    if t == 'Quad' then o.PointA = Vector2.new(0, 0) o.PointB = Vector2.new(0, 0) o.PointC = Vector2.new(0, 0) o.PointD = Vector2.new(0, 0) end
    if t == 'Triangle' then o.PointA = Vector2.new(0, 0) o.PointB = Vector2.new(0, 0) o.PointC = Vector2.new(0, 0) end
    o.Destroy = function()
      o.__destroyed = true
      for i = #cache, 1, -1 do if cache[i] == o then table.remove(cache, i) break end end
    end
    setmetatable(o, DrawingMT)
    cache[#cache + 1] = o
    return o
  end
  local Drawing = { new = newDrawing, Fonts = { UI = 0, System = 1, Plex = 2, Monospace = 3 } }
  __rbx_setglobal('Drawing', Drawing)
  __rbx_setglobal('isrenderobj', function(obj) return raw_type(obj) == 'table' and obj.__isDrawing == true end)
  __rbx_setglobal('getrenderproperty', function(obj, property)
    assert(isrenderobj(obj), 'getrenderproperty expects a Drawing object')
    return obj[tostring(property)]
  end)
  __rbx_setglobal('setrenderproperty', function(obj, property, value)
    assert(isrenderobj(obj), 'setrenderproperty expects a Drawing object')
    obj[tostring(property)] = value
  end)
  __rbx_setglobal('cleardrawcache', function()
    for i = 1, #cache do cache[i].__destroyed = true end
    for i = #cache, 1, -1 do table.remove(cache, i) end
  end)
end

-- ---------- WebSocket (documented emulated; never connects)
do
  local WSM = { __rbx_type = 'WebSocket', __tostring = function() return 'WebSocket' end }
  local WebSocket = {}
  WebSocket.__index = nil
  function WebSocket.connect(url)
    local ws = {
      Url = tostring(url),
      __isWS = true,
    }
    ws.OnMessage = newSignal()
    ws.OnClose = newSignal()
    function ws:Send(message)
      warnWithLine('WebSocket:Send is a no-op in the emulated environment (no network)')
    end
    function ws:Close()
      if not self.__closed then
        self.__closed = true
        fireSignal(self.OnClose)
      end
    end
    setmetatable(ws, WSM)
    return ws
  end
  __rbx_setglobal('WebSocket', WebSocket)
end

-- ---------- unc base aliases
__rbx_setglobal('replaceclosure', __rbx_getglobal('hookfunction'))
__rbx_setglobal('checkclosure', __rbx_getglobal('isexecutorclosure'))
__rbx_setglobal('isourclosure', __rbx_getglobal('isexecutorclosure'))
-- ============================================================ export datatypes as globals
__rbx_setglobal('Vector2', Vector2)
__rbx_setglobal('Vector3', Vector3)
__rbx_setglobal('CFrame', CFrame)
__rbx_setglobal('Color3', Color3)
__rbx_setglobal('BrickColor', BrickColor)
__rbx_setglobal('UDim', UDim)
__rbx_setglobal('UDim2', UDim2)
__rbx_setglobal('NumberRange', NumberRange)
__rbx_setglobal('NumberSequence', NumberSequence)
__rbx_setglobal('NumberSequenceKeypoint', NumberSequenceKeypoint)
__rbx_setglobal('ColorSequence', ColorSequence)
__rbx_setglobal('ColorSequenceKeypoint', ColorSequenceKeypoint)
__rbx_setglobal('Ray', Ray)
__rbx_setglobal('Region3', Region3)
__rbx_setglobal('TweenInfo', TweenInfo)
__rbx_setglobal('DateTime', DateTime)
__rbx_setglobal('Random', Random)
__rbx_setglobal('Enum', Enum)
__rbx_setglobal('__rbx_env_ready', true)
