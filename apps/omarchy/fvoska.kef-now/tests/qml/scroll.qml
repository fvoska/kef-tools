// Real wheel and mouse events on the EQ window's controls: the wheel scrolls
// the pane also over a slider, and only a drag or a click moves the slider.
import QtQuick
import QtTest
import "plugin"
import "kef-core.js" as K
import "scenes.js" as S

Item {
  id: root
  property var changes: []
  QtObject {
    id: kef
    readonly property var core: K.KefCore
    readonly property var ev: K.KefCore.E
    property var eqView: ({ open: false })
    property var liveView: ({ on: false })
    property var store: null
    function dispatch(e) { if (e.type === ev.UI_EQ_SET) root.changes = root.changes.concat([e.values]) }
  }
  EqWindow { id: win; kef: kef }
  // A slider as the card has it: there the wheel is the volume.
  LimitSlider { id: volume; parent: win.contentItem; z: 9; width: 200; value: 0.5; property real got: -1; onMoved: function (v) { got = v } }
  TestEvent { id: input }

  function all(item, test, out) {
    if (test(item)) out.push(item)
    for (var i = 0; i < item.children.length; i++) all(item.children[i], test, out)
    return out
  }
  function check(name, ok, got) { console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : ": " + JSON.stringify(got))) }
  function wheel(item, delta) { input.mouseWheel(item, item.width / 2, item.height / 2, Qt.NoButton, Qt.NoModifier, 0, delta, 0) }

  Component.onCompleted: {
    var scene = S.scenes.filter(function (s) { return s.name === "controls" })[0]
    kef.store = K.KefCore.createStore({ paths: {}, warn: function (x) { console.warn(x) } }, { effects: [] })
    scene.events.forEach(function (e) { kef.store.dispatch(e) })
    kef.eqView = K.KefCore.selectors.views(kef.store.getState(), {}).eq
    win.tab = "controls"
    settle.start()
  }
  property var slider: null
  property var pane: null
  Timer {
    id: settle
    interval: 300
    onTriggered: {
      var sliders = root.all(win.contentItem, function (x) { return x !== volume && x.liveValue !== undefined && x.visible }, [])
      root.slider = sliders[1]
      root.pane = root.all(win.contentItem, function (x) { return x.contentY !== undefined && x.contentHeight > x.height && x.visible }, [])[0]
      root.wheel(root.slider, -120)
      root.wheel(volume, 120)
      after.start()
    }
  }
  Timer {
    id: after
    interval: 400
    onTriggered: {
      root.check("the wheel over a slider scrolls the pane", root.pane.contentY > 0, root.pane.contentY)
      root.check("and changes nothing", root.changes.length === 0, root.changes)
      root.check("the card's volume still follows the wheel", volume.got > 0.5, volume.got)
      // Back to where the slider is, and still.
      root.pane.cancelFlick()
      root.pane.contentY = 0
      click.start()
    }
  }
  Timer {
    id: click
    interval: 300
    onTriggered: {
      input.mouseClick(root.slider, root.slider.width - 10, root.slider.height / 2, Qt.LeftButton, Qt.NoModifier, 0)
      root.check("a click moves the slider", root.changes.length === 1, root.changes)
      console.log("DONE")
      Qt.quit()
    }
  }
}
