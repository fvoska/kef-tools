// Draws EqWindow.qml (and SettingsWindow.qml, for scenes with settings) with the real core, scene by scene, and quits.
// render.sh writes config.js: the folder for the pictures and the theme.
import QtQuick
import qs.Commons
import "plugin"
import "config.js" as Config
import "kef-core.js" as K
import "scenes.js" as S

Item {
  id: root
  property int at: -1

  QtObject {
    id: kef
    readonly property var core: K.KefCore
    readonly property var ev: K.KefCore.E
    property var eqView: ({ open: false })
    property var liveView: ({ on: false })
    property var settingsView: null
    property var store: null
    function dispatch(e) { if (store) store.dispatch(e) }
  }
  EqWindow { id: win; kef: kef }
  SettingsWindow { id: settingsWin; kef: kef }

  function chartIn(item) {
    if (item.scaleY !== undefined && item.visible) return item
    for (var i = 0; i < item.children.length; i++) { var c = chartIn(item.children[i]); if (c) return c }
    return null
  }
  function next() {
    at++
    if (at >= S.scenes.length) { console.log("DONE " + at); Qt.quit(); return }
    var scene = S.scenes[at]
    var t = Date.now()
    kef.store = K.KefCore.createStore({ paths: {}, warn: function (x) { console.warn(x) } }, { effects: [] })
    scene.events.forEach(function (e) { kef.store.dispatch(e) })
    var views = K.KefCore.selectors.views(kef.store.getState(), {})
    kef.liveView = views.live
    kef.eqView = views.eq
    kef.settingsView = views.settings
    settingsWin.openSections = scene.settings || {}
    console.log("SCENE " + scene.name + " view in " + (Date.now() - t) + " ms")
    win.tab = scene.tab
    win.mode = scene.mode || "room"
    settle.restart()
  }
  Timer {
    id: settle
    interval: 250
    onTriggered: {
      var scene = S.scenes[root.at]
      var chart = root.chartIn(win.contentItem)
      if (chart) chart.hovered = scene.hover || -1
      shoot.restart()
    }
  }
  Timer {
    id: shoot
    interval: 100
    onTriggered: (S.scenes[root.at].settings ? settingsWin : win).contentItem.grabToImage(function (r) {
      if (!r.saveToFile(Config.out + "/" + S.scenes[root.at].name + "-" + Config.theme + ".png")) console.warn("NOT SAVED")
      root.next()
    })
  }
  Component.onCompleted: {
    Color.light = Config.theme === "light"
    next()
  }
}
