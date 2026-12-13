/* Bundles wasmoon (Lua 5.4 WASM) into a classic-script global for the Pages build.
 * The .wasm binary is shipped next to this file as glue.wasm. */
import { LuaFactory, LuaMultiReturn } from 'wasmoon';
var g = typeof window !== 'undefined' ? window : globalThis;
g.Wasmoon54 = { LuaFactory: LuaFactory, LuaMultiReturn: LuaMultiReturn };
