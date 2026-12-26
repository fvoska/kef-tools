import QtQuick
import qs.Commons
Rectangle {
  property real fieldWidth: 80
  property int from: 0
  property int to: 100
  property int value: 0
  property color foreground: Color.foreground
  property string fontFamily: ""
  signal modified(int value)
  implicitWidth: fieldWidth
  implicitHeight: Style.spacing.controlHeight
  width: implicitWidth
  height: implicitHeight
  color: "transparent"
  border.width: 1
  border.color: foreground
  Text { anchors.centerIn: parent; text: parent.value; color: parent.foreground }
}
