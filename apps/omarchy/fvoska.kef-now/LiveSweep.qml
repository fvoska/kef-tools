// The room while it is measured: the curve grows as the mic hears the sweep,
// with a glowing head at the note that plays now. Every EQ that is done stays
// as a faint line behind it. All numbers come from the core (live view); this
// draws them and moves smoothly between them.
import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property var live: ({ on: false })
  property var freqs: []
  // Turns a view text into a string (EqWindow's tr).
  property var tr: function (x) { return "" }
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family

  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property bool dark: Commons.Color.background.hslLightness < 0.5
  // The same colours as the finished chart: measured, neutral, predicted.
  readonly property color measured: dark ? "#338ced" : "#257de0"
  readonly property color neutral: dark ? "#e76624" : "#f47230"
  readonly property color told: dark ? "#00a888" : "#00b894"

  readonly property bool on: live.on === true
  readonly property var line: on ? live.line : []
  readonly property var ghosts: on ? live.ghosts : []
  readonly property var reference: on ? live.reference : null
  readonly property var predicted: on ? live.predicted : null
  readonly property var targetDb: on ? live.target.db : []
  readonly property var parts: on ? live.parts : []
  readonly property var yAxis: on ? live.y : ({ from: -30, to: 20, step: 10 })

  readonly property real lowest: Math.log(20)
  readonly property real highest: Math.log(20000)
  function xOf(f) { return (Math.log(f) - lowest) / (highest - lowest) * plot.width }
  function yOf(v) { return (yAxis.to - v) / (yAxis.to - yAxis.from) * plot.height }
  function hz(f) { return f >= 1000 ? (Math.round(f / 100) / 10).toFixed(1) + " kHz" : Math.round(f) + " Hz" }
  function clamped(v) { return Math.max(yAxis.from, Math.min(yAxis.to, v)) }

  component Label: Text {
    textFormat: Text.PlainText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
  }

  function trace(c, db, count) {
    c.beginPath()
    for (var i = 0; i < count; i++) {
      var px = xOf(freqs[i])
      var py = yOf(db[i])
      if (i === 0) c.moveTo(px, py)
      else c.lineTo(px, py)
    }
    c.stroke()
  }

  Item {
    id: plot
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.bottom: legend.top
    anchors.leftMargin: Style.space(34)
    anchors.rightMargin: Style.space(8)
    anchors.topMargin: Style.space(6)
    anchors.bottomMargin: Style.space(24)

    Repeater {
      model: Math.floor((root.yAxis.to - root.yAxis.from) / root.yAxis.step) + 1
      Item {
        required property int index
        readonly property real value: root.yAxis.from + index * root.yAxis.step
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
      model: [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
      Item {
        required property var modelData
        x: root.xOf(modelData)
        height: plot.height
        Rectangle { width: 1; height: parent.height; color: root.foreground; opacity: 0.08 }
        Label {
          anchors.top: parent.bottom
          anchors.topMargin: Style.space(3)
          x: Math.min(-width / 2, plot.width + Style.space(8) - parent.x - width)
          text: parent.modelData >= 1000 ? (parent.modelData / 1000) + "k" : String(parent.modelData)
        }
      }
    }

    // What stays between two sweeps: drawn only when one is done.
    Canvas {
      id: still
      anchors.fill: parent
      readonly property var ghosts: root.ghosts
      readonly property var reference: root.reference
      readonly property var predicted: root.predicted
      readonly property var target: root.targetDb
      onGhostsChanged: requestPaint()
      onReferenceChanged: requestPaint()
      onPredictedChanged: requestPaint()
      onTargetChanged: requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      onPaint: {
        var c = getContext("2d")
        c.reset()
        if (root.freqs.length === 0) return
        c.beginPath()
        c.rect(0, 0, width, height)
        c.clip()
        c.lineJoin = "round"
        c.lineCap = "round"
        c.strokeStyle = root.foreground
        c.lineWidth = 1
        for (var i = 0; i < ghosts.length; i++) {
          // The newest are the clearest.
          c.globalAlpha = 0.1 + 0.22 * (i + 1) / ghosts.length
          root.trace(c, ghosts[i], ghosts[i].length)
        }
        c.globalAlpha = 1
        if (target.length > 0) {
          c.strokeStyle = root.dim
          c.lineWidth = 1.5
          c.setLineDash([4, 2.7])
          root.trace(c, target, target.length)
          c.setLineDash([])
        }
        c.lineWidth = 2
        if (reference) {
          c.strokeStyle = root.neutral
          c.globalAlpha = 0.75
          root.trace(c, reference.db, reference.db.length)
        }
        if (predicted) {
          c.strokeStyle = root.told
          c.globalAlpha = 1
          root.trace(c, predicted.db, predicted.db.length)
        }
      }
    }

    // What was played up to now, under the head: a soft wash.
    Rectangle {
      x: 0
      width: head.x
      height: parent.height
      visible: head.visible
      gradient: Gradient {
        orientation: Gradient.Horizontal
        GradientStop { position: 0.6; color: "transparent" }
        GradientStop { position: 1; color: Qt.rgba(root.measured.r, root.measured.g, root.measured.b, 0.16) }
      }
    }

    // The sweep that plays. It follows the head, so it never runs ahead of it.
    Canvas {
      id: moving
      anchors.fill: parent
      readonly property var line: root.line
      readonly property real upTo: head.x
      onLineChanged: requestPaint()
      onUpToChanged: requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      onPaint: {
        var c = getContext("2d")
        c.reset()
        var n = Math.min(line.length, root.freqs.length)
        if (n < 2) return
        c.beginPath()
        c.rect(0, 0, upTo + 1, height)
        c.clip()
        c.lineJoin = "round"
        c.lineCap = "round"
        c.strokeStyle = root.measured
        c.globalAlpha = 0.18
        c.lineWidth = 9
        root.trace(c, line, n)
        c.globalAlpha = 1
        c.lineWidth = 2.5
        root.trace(c, line, n)
      }
    }

    // The head: the note that plays now.
    Item {
      id: head
      readonly property int count: Math.min(root.line.length, root.freqs.length)
      property int before: 0
      visible: count > 1 && count < root.freqs.length
      onCountChanged: {
        // A new sweep starts at the left at once; within one it glides.
        glide.enabled = count > before
        x = count > 0 ? root.xOf(root.freqs[count - 1]) : 0
        y = count > 0 ? root.yOf(root.clamped(root.line[count - 1])) : plot.height / 2
        before = count
      }
      Behavior on x { id: glide; NumberAnimation { duration: 90 } }
      Behavior on y { enabled: glide.enabled; NumberAnimation { duration: 90 } }

      Rectangle { x: -0.5; y: -head.y; width: 1; height: plot.height; color: root.measured; opacity: 0.7 }
      Rectangle {
        id: ring
        width: Style.space(12)
        height: width
        radius: width / 2
        x: -width / 2
        y: -height / 2
        color: "transparent"
        border.width: 2
        border.color: root.measured
        SequentialAnimation on scale {
          running: head.visible
          loops: Animation.Infinite
          NumberAnimation { from: 1; to: 3.2; duration: 700; easing.type: Easing.OutQuad }
        }
        SequentialAnimation on opacity {
          running: head.visible
          loops: Animation.Infinite
          NumberAnimation { from: 0.8; to: 0; duration: 700; easing.type: Easing.OutQuad }
        }
      }
      Rectangle {
        width: Style.space(9)
        height: width
        radius: width / 2
        x: -width / 2
        y: -height / 2
        color: root.measured
        border.width: 2
        border.color: Commons.Color.background
      }
      Label {
        x: head.x + width + Style.space(12) < plot.width ? Style.space(8) : -width - Style.space(8)
        y: Style.space(4) - head.y
        text: head.count > 0 ? root.hz(root.freqs[head.count - 1]) : ""
        color: root.foreground
        font.bold: true
      }
    }
  }

  // ---------------- legend

  Row {
    id: legend
    anchors.left: parent.left
    anchors.bottom: chips.top
    anchors.bottomMargin: Style.space(12)
    spacing: Style.space(14)
    component Entry: Row {
      property alias text: name.text
      property color stroke: root.dim
      property real thick: 2
      spacing: Style.space(5)
      property bool dashes: false
      Row {
        anchors.verticalCenter: parent.verticalCenter
        spacing: Style.space(2)
        Repeater {
          model: dashes ? 3 : 1
          Rectangle { width: dashes ? Style.space(4) : Style.space(16); height: thick; color: stroke }
        }
      }
      Label { id: name; anchors.verticalCenter: parent.verticalCenter }
    }
    Entry { text: strings.t("live.now"); stroke: root.measured }
    Entry { visible: root.reference !== null; text: root.reference ? root.tr(root.reference.label) : ""; stroke: root.neutral }
    Entry { visible: root.predicted !== null; text: root.predicted ? root.tr(root.predicted.label) : ""; stroke: root.told }
    Entry { visible: root.ghosts.length > 0; text: strings.t("live.done"); stroke: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.35); thick: 1 }
    Entry { text: root.on ? root.tr(root.live.target.label) : ""; thick: 1.5; dashes: true }
  }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // ---------------- what is done, what is on, what is to come

  Flow {
    id: chips
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    spacing: Style.space(6)

    Repeater {
      model: root.parts.length
      Rectangle {
        id: chip
        required property int index
        readonly property var part: root.parts[index] || ({ label: null, done: false, on: false, rms: "" })
        width: chipRow.width + Style.space(16)
        height: chipRow.height + Style.space(8)
        radius: height / 2
        color: part.on ? Style.selectedFillFor(root.foreground, Commons.Color.accent) : "transparent"
        border.width: 1
        border.color: part.on ? root.measured : Style.selectedFillFor(root.foreground, Commons.Color.accent)
        opacity: part.done || part.on ? 1 : 0.45
        Behavior on opacity { NumberAnimation { duration: 300 } }
        SequentialAnimation on scale {
          running: chip.part.on
          loops: Animation.Infinite
          alwaysRunToEnd: true
          NumberAnimation { to: 1.04; duration: 500; easing.type: Easing.InOutSine }
          NumberAnimation { to: 1; duration: 500; easing.type: Easing.InOutSine }
        }
        Row {
          id: chipRow
          anchors.centerIn: parent
          spacing: Style.space(6)
          Label { text: root.tr(chip.part.label); color: chip.part.on ? root.foreground : root.dim }
          Label { visible: chip.part.rms !== ""; text: chip.part.rms + " dB"; color: root.foreground; font.bold: true }
          Label { visible: chip.part.done && chip.part.rms === ""; text: "✓"; color: root.foreground }
        }
      }
    }
  }
}
