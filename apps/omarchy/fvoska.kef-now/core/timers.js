// Timer shim. The shell's JS has no setTimeout/setInterval, and RxJS calls
// them as globals. esbuild injects these in their place (tools/bundle.mjs);
// the QML host starts the real timers (Service.qml, tests/rx-shell.qml).
// host: { start(fn, ms, repeat) -> handle, stop(handle) }
var host = null

function installTimers(h) { host = h }

function need() {
  if (!host) throw new Error("KefCore timers: installTimers() not called")
  return host
}

// QML's Timer never fires with interval 0 and repeat on (Qt 6.12), and RxJS
// starts every timer as a repeating one, timer(0) too: so at least 1 ms.
function start(repeat) {
  return function (fn, ms) {
    var args = Array.prototype.slice.call(arguments, 2)
    return need().start(function () { return fn.apply(null, args) }, Math.max(repeat ? 1 : 0, ms || 0), repeat)
  }
}

function clear(handle) { if (handle !== undefined && handle !== null && host) host.stop(handle) }

module.exports = {
  setTimeout: start(false),
  setInterval: start(true),
  clearTimeout: clear,
  clearInterval: clear,
  installTimers: installTimers
}
