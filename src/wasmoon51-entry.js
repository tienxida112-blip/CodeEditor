/* Bundles wasmoon-lua5.1 into a classic-script global for the Pages build.
 * The .wasm binary is shipped next to this file as liblua5.1.wasm. */
import { Lua, LuaMultiReturn } from 'wasmoon-lua5.1';
var g = typeof window !== 'undefined' ? window : globalThis;
g.Wasmoon51 = { Lua: Lua, LuaMultiReturn: LuaMultiReturn };
