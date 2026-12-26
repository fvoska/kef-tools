pragma Singleton
import QtQuick
// By name: Qt 6.12 has a Color of its own.
import qs.Commons as Commons
QtObject {
  function space(n) { return n }
  function duration(ms) { return 0 }
  function mix(a, b, t) { return Qt.rgba(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t, 1) }
  function selectedFillFor(fg, accent) { return mix(Commons.Color.background, fg, 0.18) }
  function hoverFillFor(fg, accent) { return mix(Commons.Color.background, fg, 0.08) }
  property QtObject font: QtObject {
    property string family: "DejaVu Sans Mono"
    property int caption: 11
    property int body: 13
    property int subtitle: 16
    property int icon: 18
  }
  property QtObject spacing: QtObject { property int controlHeight: 32; property int labelGap: 6; property int md: 8 }
}
