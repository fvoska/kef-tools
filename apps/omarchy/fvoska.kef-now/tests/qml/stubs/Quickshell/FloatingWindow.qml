import QtQuick
import QtQuick.Window
Window {
  property size minimumSize
  property real implicitWidth: 100
  property real implicitHeight: 100
  width: implicitWidth
  height: implicitHeight
  // In the content, so that a picture of the content has it.
  Rectangle { anchors.fill: parent; z: -1; color: parent && parent.Window.window ? parent.Window.window.color : "transparent" }
}
