// The shell's PanelSlider (qs.Ui), plus limits: the parts of the track
// outside [limitLow, limitHigh] are dimmed and each limit gets a notch, drawn
// between the track and the knob (PanelSlider has no layer for that). Keep in
// step with (but for wheelMoves) /usr/share/omarchy/shell/Ui/PanelSlider.qml. The slider itself
// doesn't stop at the limits: the caller clamps, as it does now.
import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property QtObject bar: null
  property real value: 0
  property real minimum: 0
  property real maximum: 1
  property real step: 0.05
  property bool integer: false
  // false inside something that scrolls: the wheel is left to that.
  property bool wheelMoves: true
  property color trackColor: bar ? Style.selectedFillFor(bar.foreground, Commons.Color.accent) : "#333"
  property color fillColor: bar ? bar.foreground : Commons.Color.foreground
  property color knobColor: bar ? bar.foreground : Commons.Color.foreground
  property bool dragging: false
  property real trackHeight: Math.max(4, Math.round(Style.spacing.controlHeight * 0.11))
  property real knobSize: Math.max(14, Math.round(Style.spacing.controlHeight * 0.38))
  property real liveValue: value
  // In value units; NaN = no such limit.
  property real limitLow: NaN
  property real limitHigh: NaN
  property color limitShade: bar ? bar.background : Commons.Color.background
  readonly property bool hasLow: isFinite(limitLow) && limitLow > minimum
  readonly property bool hasHigh: isFinite(limitHigh) && limitHigh < maximum
  function fractionOf(v) { return Math.max(0, Math.min(1, (v - minimum) / range)) }

  // macOS-style notches. When > 1, that many evenly-spaced tick marks are cut
  // into the track (drawn in the panel background color, so only the part
  // crossing the track shows). Purely visual — snapping is the caller's job via
  // `integer`/`step` or an index-based value. Default 0 leaves the track plain.
  property int tickCount: 0
  property color tickColor: bar ? bar.background : Commons.Color.background

  onValueChanged: if (!dragging) liveValue = value

  signal moved(real value)
  signal released(real value)

  // Right-click is a secondary action on the whole track — audio uses it to
  // mute the channel the slider belongs to. Dragging stays left-button only.
  signal rightClicked()

  implicitWidth: Style.space(200)
  implicitHeight: Math.max(Style.space(22), knobSize + Style.spacing.md)

  readonly property real range: Math.max(0.0001, maximum - minimum)
  readonly property real progress: Math.max(0, Math.min(1, (liveValue - minimum) / range))
  readonly property bool _hot: mouseArea.containsMouse || root.dragging
  // In a mirrored (right-to-left) layout the anchored fill already starts at
  // the right; the knob, ticks, and pointer are placed by x, so they flip here.
  readonly property bool mirrored: LayoutMirroring.enabled
  function trackX(fraction) {
    return track.x + track.width * (root.mirrored ? 1 - fraction : fraction)
  }

  Rectangle {
    id: track
    anchors.verticalCenter: parent.verticalCenter
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: root.knobSize / 2
    anchors.rightMargin: root.knobSize / 2
    height: root.trackHeight
    radius: height / 2
    color: root.trackColor
  }

  Rectangle {
    id: fill
    anchors.verticalCenter: track.verticalCenter
    anchors.left: track.left
    height: track.height
    radius: track.radius
    color: root.fillColor
    width: track.width * root.progress

    Behavior on width {
      enabled: !root.dragging
      NumberAnimation { duration: Style.duration(140); easing.type: Easing.OutCubic }
    }
  }

  // Out of range: the track under a veil of the panel's background.
  Rectangle {
    visible: root.hasLow
    anchors.verticalCenter: track.verticalCenter
    x: root.mirrored ? root.trackX(root.fractionOf(root.limitLow)) : track.x
    width: track.width * root.fractionOf(root.limitLow)
    height: track.height
    radius: track.radius
    color: root.limitShade
    opacity: 0.55
  }
  Rectangle {
    visible: root.hasHigh
    anchors.verticalCenter: track.verticalCenter
    x: root.mirrored ? track.x : root.trackX(root.fractionOf(root.limitHigh))
    width: track.width * (1 - root.fractionOf(root.limitHigh))
    height: track.height
    radius: track.radius
    color: root.limitShade
    opacity: 0.55
  }
  // A notch at each limit, taller than the track.
  Repeater {
    model: [root.hasLow ? root.limitLow : NaN, root.hasHigh ? root.limitHigh : NaN]
    Rectangle {
      required property var modelData
      visible: isFinite(modelData)
      width: Math.max(2, Style.space(2))
      height: root.trackHeight + Style.space(8)
      radius: width / 2
      color: root.fillColor
      opacity: 0.7
      anchors.verticalCenter: track.verticalCenter
      x: root.trackX(root.fractionOf(isFinite(modelData) ? modelData : root.minimum)) - width / 2
    }
  }

  Repeater {
    model: root.tickCount > 1 ? root.tickCount : 0
    Rectangle {
      required property int index
      width: Math.max(1, Style.space(2))
      height: root.trackHeight + Style.space(4)
      radius: 1
      color: root.tickColor
      anchors.verticalCenter: track.verticalCenter
      x: root.trackX(index / (root.tickCount - 1)) - width / 2
    }
  }

  BorderSurface {
    id: knob
    width: root.knobSize
    height: root.knobSize
    radius: root.knobSize / 2
    color: root.knobColor
    borderSpec: Border.flat(root.bar ? root.bar.background : "#101315", Math.max(1, Style.space(2)))
    anchors.verticalCenter: track.verticalCenter
    x: root.trackX(root.progress) - width / 2
    scale: root._hot ? 1.15 : 1.0

    Behavior on x {
      enabled: !root.dragging
      NumberAnimation { duration: Style.duration(140); easing.type: Easing.OutCubic }
    }

    Behavior on scale {
      NumberAnimation { duration: Style.duration(110); easing.type: Easing.OutCubic }
    }
  }

  MouseArea {
    id: mouseArea
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    acceptedButtons: Qt.LeftButton | Qt.RightButton

    function valueFromX(x) {
      if (track.width <= 0) return root.minimum
      var fraction = Math.max(0, Math.min(1, (x - track.x) / track.width))
      if (root.mirrored) fraction = 1 - fraction
      var raw = root.minimum + fraction * root.range
      if (root.integer) raw = Math.round(raw)
      return Math.max(root.minimum, Math.min(root.maximum, raw))
    }

    onPressed: function(mouse) {
      if (mouse.button !== Qt.LeftButton) return
      root.dragging = true
      var next = valueFromX(mouse.x)
      root.liveValue = next
      root.moved(next)
    }
    onClicked: function(mouse) {
      if (mouse.button === Qt.RightButton) root.rightClicked()
    }
    onPositionChanged: function(mouse) {
      if (!root.dragging) return
      var next = valueFromX(mouse.x)
      root.liveValue = next
      root.moved(next)
    }
    onReleased: function(mouse) {
      if (mouse.button !== Qt.LeftButton) return
      root.dragging = false
      root.released(root.liveValue)
      root.liveValue = root.value
    }
    onCanceled: {
      if (!root.dragging) return
      root.dragging = false
      root.liveValue = root.value
    }
    onWheel: function(wheel) {
      if (!root.wheelMoves) { wheel.accepted = false; return }
      if (wheel.angleDelta.y === 0) return
      var delta = wheel.angleDelta.y > 0 ? root.step : -root.step
      var next = Math.max(root.minimum, Math.min(root.maximum, root.liveValue + delta))
      if (root.integer) next = Math.round(next)
      root.liveValue = next
      root.moved(next)
      root.released(next)
    }
  }
}
