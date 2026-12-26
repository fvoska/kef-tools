// A frequency response chart: up to three curves and a dashed target, with a
// legend that becomes the readout while the pointer is over the plot. All
// numbers come from the core (core/tune/view.js); this only draws them.
import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  // [{ id, name, db: [240 values] }]; id picks the colour.
  property var series: []
  // { name, db } or null.
  property var target: null
  // More dashed lines: [[240 values]], all of one kind, named dashedName.
  property var dashed: []
  property string dashedName: ""
  property var freqs: []
  property var scaleY: ({ from: -10, to: 10, step: 5 })
  // The part that is matched to the target, as indices; the rest is shaded.
  property var fit: ({ from: 0, to: 239 })
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property bool compact: false

  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property bool dark: Commons.Color.background.hslLightness < 0.5
  // Blue, orange and aqua: told apart by colour-blind readers in any pair, on
  // light and on dark. A curve keeps its colour whatever else is shown.
  readonly property var hues: dark ? ({ blue: "#338ced", orange: "#e76624", aqua: "#00a888" })
    : ({ blue: "#257de0", orange: "#f47230", aqua: "#00b894" })
  function colorOf(id) {
    switch (id) {
    case "before": case "level2": return hues.orange
    case "predicted": case "level3": return hues.aqua
    }
    return hues.blue
  }

  // The hovered frequency's index, or -1.
  property int hovered: -1
  readonly property var xTicks: compact ? [50, 500, 5000] : [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
  function hz(f) { return f >= 1000 ? (Math.round(f / 100) / 10) + " kHz" : Math.round(f) + " Hz" }
  function tick(f) { return f >= 1000 ? (f / 1000) + "k" : String(f) }
  function signed(v) { return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) }
  readonly property real lowest: Math.log(20)
  readonly property real highest: Math.log(20000)
  function xOf(f) { return (Math.log(f) - lowest) / (highest - lowest) * plot.width }
  function yOf(v) { return (scaleY.to - v) / (scaleY.to - scaleY.from) * plot.height }

  component Label: Text {
    textFormat: Text.PlainText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
  }

  // ---------------- legend and readout

  Flow {
    id: legend
    anchors.left: parent.left
    anchors.right: parent.right
    spacing: Style.space(10)

    Repeater {
      model: root.series.concat(root.target ? [Object.assign({ id: "target" }, root.target)] : [])
        .concat(root.dashed.length > 0 ? [{ id: "target", name: root.dashedName, db: null }] : [])
      Row {
        id: entry
        required property var modelData
        spacing: Style.space(5)
        Canvas {
          id: key
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(16)
          height: Style.space(6)
          readonly property color stroke: entry.modelData.id === "target" ? root.dim : root.colorOf(entry.modelData.id)
          onStrokeChanged: requestPaint()
          onPaint: {
            var c = getContext("2d")
            c.reset()
            c.strokeStyle = stroke
            c.lineWidth = 2
            if (entry.modelData.id === "target") c.setLineDash([3, 2])
            c.beginPath()
            c.moveTo(0, height / 2)
            c.lineTo(width, height / 2)
            c.stroke()
          }
        }
        Label { anchors.verticalCenter: parent.verticalCenter; text: entry.modelData.name }
        // Keeps its place while empty, so the chart does not jump.
        Label {
          anchors.verticalCenter: parent.verticalCenter
          visible: !root.compact && entry.modelData.db !== null
          width: widest.width
          text: root.hovered >= 0 && entry.modelData.db ? root.signed(entry.modelData.db[root.hovered]) + " dB" : ""
          color: root.foreground
          font.bold: true
        }
      }
    }
  }
  TextMetrics { id: widest; text: "−00.0 dB"; font.family: root.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }

  // ---------------- the plot

  Item {
    id: plot
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: legend.bottom
    anchors.bottom: parent.bottom
    anchors.leftMargin: Style.space(root.compact ? 26 : 34)
    anchors.rightMargin: Style.space(8)
    anchors.topMargin: Style.space(10)
    anchors.bottomMargin: Style.space(18)

    Repeater {
      model: Math.max(0, Math.floor((root.scaleY.to - root.scaleY.from) / root.scaleY.step) + 1)
      Item {
        required property int index
        readonly property real value: root.scaleY.from + index * root.scaleY.step
        y: root.yOf(value)
        width: plot.width
        Rectangle { width: parent.width; height: 1; color: root.foreground; opacity: 0.12 }
        Label {
          anchors.right: parent.left
          anchors.rightMargin: Style.space(5)
          anchors.verticalCenter: parent.top
          text: parent.value > 0 ? "+" + parent.value : parent.value < 0 ? "−" + -parent.value : "0"
        }
      }
    }
    Repeater {
      model: root.xTicks
      Item {
        required property var modelData
        x: root.xOf(modelData)
        height: plot.height
        Rectangle { width: 1; height: parent.height; color: root.foreground; opacity: 0.08 }
        Label {
          anchors.top: parent.bottom
          anchors.topMargin: Style.space(3)
          x: Math.min(-width / 2, plot.width + Style.space(8) - parent.x - width)
          text: root.tick(parent.modelData)
        }
      }
    }
    // Not part of the match.
    Rectangle { height: parent.height; width: root.freqs.length > 0 ? root.xOf(root.freqs[root.fit.from]) : 0; color: root.foreground; opacity: 0.05 }
    Rectangle {
      x: root.freqs.length > 0 ? root.xOf(root.freqs[root.fit.to]) : parent.width
      height: parent.height; width: parent.width - x; color: root.foreground; opacity: 0.05
    }

    Canvas {
      id: canvas
      anchors.fill: parent
      readonly property var inputs: [root.series, root.target, root.dashed, root.scaleY, root.dark, root.dim, root.freqs]
      onInputsChanged: requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      function trace(c, db) {
        c.beginPath()
        for (var i = 0; i < db.length; i++) {
          var px = root.xOf(root.freqs[i])
          var py = root.yOf(db[i])
          if (i === 0) c.moveTo(px, py)
          else c.lineTo(px, py)
        }
        c.stroke()
      }
      onPaint: {
        var c = getContext("2d")
        c.reset()
        if (root.freqs.length === 0) return
        c.beginPath()
        c.rect(0, 0, width, height)
        c.clip()
        c.lineJoin = "round"
        c.lineCap = "round"
        c.strokeStyle = root.dim
        c.lineWidth = 1.5
        c.setLineDash([4, 2.7])   // in line widths: 6 on, 4 off
        if (root.target) trace(c, root.target.db)
        for (var d = 0; d < root.dashed.length; d++) trace(c, root.dashed[d])
        c.setLineDash([])
        c.lineWidth = 2
        for (var i = 0; i < root.series.length; i++) {
          c.strokeStyle = root.colorOf(root.series[i].id)
          trace(c, root.series[i].db)
        }
      }
    }

    Rectangle {
      visible: root.hovered >= 0
      x: visible ? root.xOf(root.freqs[root.hovered]) : 0
      width: 1
      height: parent.height
      color: root.foreground
      opacity: 0.45
    }
    Label {
      visible: root.hovered >= 0
      readonly property real at: visible ? root.xOf(root.freqs[root.hovered]) : 0
      x: at + width + Style.space(6) < plot.width ? at + Style.space(5) : at - width - Style.space(5)
      y: Style.space(3)
      // In a small chart the values stand here: its legend has no room.
      text: !visible ? "" : root.hz(root.freqs[root.hovered])
        + (root.compact ? "\n" + root.series.map(function(s) { return root.signed(s.db[root.hovered]) + " dB" }).join("\n") : "")
      color: root.foreground
    }

    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      acceptedButtons: Qt.NoButton
      onPositionChanged: function(mouse) {
        var f = root.lowest + mouse.x / width * (root.highest - root.lowest)
        root.hovered = Math.max(0, Math.min(root.freqs.length - 1, Math.round((f - root.lowest) / Math.LN2 * 24)))
      }
      onExited: root.hovered = -1
    }
  }
}
