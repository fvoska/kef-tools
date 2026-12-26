import QtQuick
import qs.Commons
Rectangle {
  id: root
  property string text: ""
  property string iconText: ""
  property color foreground: Color.foreground
  property bool bordered: false
  signal clicked()
  implicitWidth: label.implicitWidth + 24
  implicitHeight: Style.spacing.controlHeight
  width: implicitWidth
  height: implicitHeight
  radius: 4
  color: "transparent"
  border.width: bordered ? 1 : 0
  border.color: Style.selectedFillFor(foreground, foreground)
  opacity: enabled ? 1 : 0.4
  Text { id: label; anchors.centerIn: parent; text: root.text; color: root.foreground; font.family: Style.font.family; font.pixelSize: Style.font.body }
  MouseArea { anchors.fill: parent; onClicked: root.clicked() }
}
