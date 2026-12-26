import QtQuick
import qs.Commons
Row {
  id: root
  property var options: []
  property string value: ""
  property color foreground: Color.foreground
  property string fontFamily: ""
  property bool focusable: true
  signal changed(string value)
  Repeater {
    model: root.options
    Rectangle {
      required property var modelData
      readonly property string own: typeof modelData === "object" ? modelData.value : modelData
      width: root.width / root.options.length
      height: Style.spacing.controlHeight
      color: own === root.value ? Style.selectedFillFor(root.foreground, root.foreground) : "transparent"
      border.width: 1
      border.color: Style.selectedFillFor(root.foreground, root.foreground)
      Text {
        anchors.centerIn: parent
        width: Math.min(implicitWidth, parent.width - 4)
        elide: Text.ElideRight
        text: typeof parent.modelData === "object" ? parent.modelData.label : parent.modelData; color: root.foreground; font.family: Style.font.family; font.pixelSize: Style.font.body
      }
      MouseArea { anchors.fill: parent; onClicked: root.changed(parent.own) }
    }
  }
}
