/* Bundles luau-web into an ES-module global for the GitHub Pages build.
 * Asyncify build only (JSPI is behind browser flags); both branches are inlined.
 * index.html loads this as <script type="module"> and gets notified through the
 * window.__luauWebReady promise (defined there before any other script runs). */
import { LuauState, CompileError } from 'luau-web';
var globalScope = typeof window !== 'undefined' ? window : globalThis;
globalScope.LuauWeb = { LuauState, CompileError };
if (typeof globalScope.__luauWebResolve === 'function') {
  globalScope.__luauWebResolve(globalScope.LuauWeb);
}
