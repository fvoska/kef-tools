// esbuild --inject needs ES exports; this re-exports the CommonJS shim so RxJS's
// bare setTimeout/setInterval calls hit the same host as core code.
import timers from "../core/timers.js"
export const setTimeout = timers.setTimeout
export const setInterval = timers.setInterval
export const clearTimeout = timers.clearTimeout
export const clearInterval = timers.clearInterval
