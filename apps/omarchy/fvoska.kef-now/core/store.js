// The store: events in, one state out. dispatch() runs the reducer at once,
// then gives the event to the effects; events the effects emit are
// dispatched back. Events emitted while a dispatch runs wait in a queue and
// run after it (never nested); dispatch() returns when the queue is empty.
//
// createStore(ports, { scheduler, effects, views }) →
//   { dispatch(event), state$, views$, getState(), dispose() }
// effects: (event$, state$, ports, scheduler) → Observable<Event>. To add
// one, add it to `defaultEffects`. Tests can pass their own list.
var Rx = require("rxjs")
var reducer = require("./reducer.js")

var defaultEffects = [
  require("./effects/settings.js").settingsEffect
]

function createStore(ports, options) {
  var opts = options || {}
  var scheduler = opts.scheduler || Rx.asyncScheduler
  var effects = opts.effects || defaultEffects
  // The selectors (a later task) give the views; until then there are none.
  var viewsOf = opts.views || function () { return {} }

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

  var subscription = Rx.merge.apply(null, effects.map(function (fx) {
    return fx(event$, state$, ports, scheduler)
  })).subscribe({
    next: dispatch,
    error: function (err) { if (ports && ports.warn) ports.warn("kef-now: effect failed: " + err) }
  })

  function dispose() {
    subscription.unsubscribe()
    events.complete()
    state.complete()
  }

  return {
    dispatch: dispatch,
    state$: state$,
    views$: state$.pipe(Rx.map(viewsOf)),
    getState: function () { return state.getValue() },
    dispose: dispose
  }
}

module.exports = { createStore: createStore, defaultEffects: defaultEffects }
