/* Bundles omnilua into an ES-module global for the Pages build.
 * Loaded as <script type="module"> — engine.js checks window.Omnilua (or dynamic
 * import() in Node) before booting the Lua 5.2 backend. The .wasm binary ships
 * next to the page as lua_wasm.wasm (relative path — project Pages subpath safe). */
import { loadLuaRs, LuaRsRuntime, luaRsWasmUrl } from 'omnilua';
var globalScope = typeof window !== 'undefined' ? window : globalThis;
globalScope.Omnilua = { loadLuaRs, LuaRsRuntime, luaRsWasmUrl };
