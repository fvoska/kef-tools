// Runs build/../b2.js inside the real shell JS engine (tests/rx-shell.sh).
// Prints PASS <name> or FAIL <name> per check, then quits.
import QtQuick
import Quickshell
import "kef-core.js" as K

ShellRoot {
  id: root

  Component { id: timerC; Timer { property var fn; onTriggered: { fn(); if (!repeat) destroy() } } }
  property var host: ({
    start: function (f, ms, rep) {
      var t = timerC.createObject(root, { interval: Math.max(0, ms | 0), repeat: rep, fn: f })
      t.start()
      return t
    },
    stop: function (t) { try { t.stop(); t.destroy() } catch (e) {} }
  })

  property double t0: Date.now()
  property var results: ({})

  function check(name, got, want) {
    var ok = JSON.stringify(got) === JSON.stringify(want)
    console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)))
  }

  Timer { interval: 600; running: true; onTriggered: { root.finish(); Qt.quit() } }

  property var late: ({})
  function finish() {
    check("debounceTime(30) of 7,8", late.debounce, [8])
    check("throttleTime(100) leading+trailing", late.throttle.map(function (e) { return e.v }), [9, 10])
    check("throttle trailing waits", late.throttle[1].ms >= 90, true)
    check("timer(20) unsubscribed never fires", late.cancelled, [])
    check("timer(0) fires", late.atOnce, [0])
    check("timer(0, 40) goes on", late.fromNow, [0, 1, 2])
    check("interval(40).take(3)", late.interval, [0, 1, 2])
    check("switchMap cancels", late.switched, ["b"])
  }

  Component.onCompleted: {
    K.KefCore.installTimers(host)
    var rx = K.KefCore.Rx
    var op = rx.operators || rx

    var scanned = []
    rx.of(1, 2, 2, 3).pipe(rx.map(function (x) { return x * 2 }), rx.distinctUntilChanged(),
      rx.scan(function (a, x) { return a + x }, 0)).subscribe(function (v) { scanned.push(v) })
    // 1,2,2,3 -> 2,4,4,6 -> 2,4,6 -> running sum 2,6,12
    check("scan over map+distinctUntilChanged", scanned, [2, 6, 12])

    late.debounce = []
    var s = new rx.Subject()
    s.pipe(rx.debounceTime(30)).subscribe(function (v) { late.debounce.push(v) })
    s.next(7); s.next(8)

    late.throttle = []
    var t = new rx.Subject()
    t.pipe(rx.throttleTime(100, rx.asyncScheduler, { leading: true, trailing: true }))
      .subscribe(function (v) { late.throttle.push({ v: v, ms: Date.now() - t0 }) })
    var base = Date.now()
    t.next(9); t.next(10)
    late.throttleBase = base

    late.cancelled = []
    var c = rx.timer(20).subscribe(function () { late.cancelled.push(1) })
    c.unsubscribe()

    late.atOnce = []
    rx.timer(0).subscribe(function (v) { late.atOnce.push(v) })
    late.fromNow = []
    rx.timer(0, 40).pipe(rx.take(3)).subscribe(function (v) { late.fromNow.push(v) })

    late.interval = []
    rx.interval(40).pipe(rx.take(3)).subscribe(function (v) { late.interval.push(v) })

    late.switched = []
    var src = new rx.Subject()
    src.pipe(rx.switchMap(function (k) { return rx.timer(50).pipe(rx.map(function () { return k })) }))
      .subscribe(function (v) { late.switched.push(v) })
    src.next("a")
    src.next("b")
  }
}
