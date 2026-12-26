pragma Singleton
import QtQuick
QtObject {
  property bool light: false
  property color background: light ? "#eff1f5" : "#1a1b26"
  property color foreground: light ? "#4c4f69" : "#a9b1d6"
  property color accent: light ? "#1e66f5" : "#7aa2f7"
  property color urgent: light ? "#d20f39" : "#f7768e"
}
