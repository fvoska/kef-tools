// The store: events in, one state out. dispatch() runs the reducer at once,
// then gives the event to the effects; events the effects emit are
// dispatched back. Events emitted while a dispatch runs wait in a queue and
// run after it (never nested); dispatch() returns when the queue is empty.
//
// createStore(ports, { scheduler, effects }) →
//   { dispatch(event), state$, views$, getState(), dispose() }
// views$ gives { bar, card, settings, eq, live } (selectors.views). A view that is the
// same as before (JSON) keeps its old object, and views$ emits only when one
// changed: QML re-assigns only what changed.
// effects: (event$, state$, ports, scheduler) → Observable<Event>. To add
// one, add it to `defaultEffects`. Tests can pass their own list.
var Rx = require("rxjs")
var reducer = require("./reducer.js")
var selectors = require("./selectors.js")

var MAX_START_FAILURES = 3

var defaultEffects = [
  require("./effects/settings.js").settingsEffect,
  require("./effects/log.js").logEffect,
  require("./effects/speaker.js").speakerEffect,
  require("./effects/writes.js").writesEffect,
  require("./effects/cliamp.js").cliampEffect,
  require("./effects/mass.js").massEffect,
  require("./effects/roon.js").roonEffect,
  require("./effects/transport.js").transportEffect,
  require("./effects/cover.js").coverEffect,
  require("./effects/keys.js").keysEffect,
  require("./effects/media-service.js").mediaServiceEffect,
  require("./effects/eq.js").eqEffect,
  require("./effects/eq-inputs.js").eqInputsEffect,
  require("./effects/tune.js").tuneEffect,
  require("./effects/tune-files.js").tuneFilesEffect,
  require("./effects/fans.js").fansEffect,
  require("./effects/profiles.js").profilesEffect
]

// Each subscriber has its own last views.
function keepSameViews(views$) {
  return Rx.defer(function () {
    var last = null
    var json = {}
    return views$.pipe(
      Rx.map(function (views) {
        var out = {}
        var changed = last === null
        for (var k in views) {
          var text = JSON.stringify(views[k])
          if (last !== null && json[k] === text) {
            out[k] = last[k]
          } else {
            out[k] = views[k]
            json[k] = text
            changed = true
          }
        }
        if (!changed) return last
        last = out
        return out
      }),
      Rx.distinctUntilChanged()
    )
  })
}

function createStore(ports, options) {
  var opts = options || {}
  var scheduler = opts.scheduler || Rx.asyncScheduler
  var effects = opts.effects || defaultEffects
  var paths = (ports && ports.paths) || {}
  var env = { logPath: paths.logPath, roonHelper: paths.roonHelper }

  var state = new Rx.BehaviorSubject(reducer.initialState())
  var events = new Rx.Subject()
  var queue = []
  var draining = false

  function dispatch(event) {
    queue.push(event)
    if (draining) return
    draining = true
    try {
      while (queue.length > 0) {
        var e = queue.shift()
        var prev = state.getValue()
        var next = reducer.reduce(prev, e)
        if (next !== prev) state.next(next)
        events.next(e)
      }
    } catch (err) {
      queue.length = 0
      throw err
    } finally {
      draining = false
    }
  }

  var state$ = state.asObservable()
  var event$ = events.asObservable()

  function warn(text) { if (ports && ports.warn) ports.warn(text) }

  // Each effect runs on its own: when one fails, it is logged and started
  // again, and the others go on. An effect that fails while it starts (before
  // it can react to anything) is tried MAX_START_FAILURES times, then stopped.
  function isolated(fx, index) {
    var name = fx.name || "effect " + index
    return new Rx.Observable(function (out) {
      var inner = null
      var startFailures = 0
      var closed = false
      function start() {
        while (!closed) {
          var starting = true
          var failedWhileStarting = false
          inner = Rx.defer(function () { return fx(event$, state$, ports, scheduler) }).subscribe({
            next: function (ev) { out.next(ev) },
            error: function (err) {
              warn("kef-now: effect " + name + " failed: " + err)
              if (starting) { failedWhileStarting = true; return }
              startFailures = 0
              start()
            }
          })
          starting = false
          if (!failedWhileStarting) return
          startFailures++
          if (startFailures >= MAX_START_FAILURES) {
            warn("kef-now: effect " + name + " stopped: it fails when it starts")
            return
          }
        }
      }
      start()
      return function () {
        closed = true
        if (inner) inner.unsubscribe()
      }
    })
  }

  var subscription = Rx.merge.apply(null, effects.map(isolated)).subscribe(dispatch)

  function dispose() {
    subscription.unsubscribe()
    events.complete()
    state.complete()
  }

  return {
    dispatch: dispatch,
    state$: state$,
    views$: keepSameViews(state$.pipe(Rx.map(function (st) { return selectors.views(st, env) }))),
    getState: function () { return state.getValue() },
    dispose: dispose
  }
}

module.exports = { createStore: createStore, defaultEffects: defaultEffects }
