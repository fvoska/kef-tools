import QtQuick
import qs.Commons
Rectangle {
  id: root
  property alias text: input.text
  property string placeholderText: ""
  property color foreground: Color.foreground
  property bool password: false
  signal accepted()
  implicitHeight: Style.spacing.controlHeight
  height: implicitHeight
  radius: 4
  color: "transparent"
  border.width: 1
  border.color: Style.selectedFillFor(foreground, foreground)
  TextInput {
    id: input
    anchors.fill: parent
    anchors.margins: 8
    clip: true
    focus: true
    color: root.foreground
    font.family: Style.font.family
    font.pixelSize: Style.font.body
    onAccepted: root.accepted()
  }
  Text {
    visible: input.text === ""
    anchors.verticalCenter: parent.verticalCenter
    x: 8
    width: parent.width - 16
    elide: Text.ElideRight
    text: root.placeholderText
    color: Qt.darker(root.foreground, 1.8)
    font.family: Style.font.family
    font.pixelSize: Style.font.body
  }
}
