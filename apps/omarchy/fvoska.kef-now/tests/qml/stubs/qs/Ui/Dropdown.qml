import QtQuick
import qs.Commons
Column {
  id: root
  property string label: ""
  property var options: []
  property var value: ""
  property color foreground: Color.foreground
  property string fontFamily: ""
  property bool popupOpen: false
  signal changed(var value)
  spacing: 4
  Text { visible: root.label !== ""; text: root.label; color: root.foreground; font.family: Style.font.family; font.pixelSize: Style.font.body }
  Rectangle {
    width: root.width
    height: Style.spacing.controlHeight
    color: "transparent"
    radius: 4
    border.width: 1
    border.color: Style.selectedFillFor(root.foreground, root.foreground)
    Text {
      anchors.verticalCenter: parent.verticalCenter
      x: 8
      width: parent.width - 28
      elide: Text.ElideRight
      text: { var o = root.options.filter(function (x) { return x.value === root.value })[0]; return o ? o.label : "" }
      color: root.foreground; font.family: Style.font.family; font.pixelSize: Style.font.body
    }
    Text { anchors.right: parent.right; anchors.rightMargin: 8; anchors.verticalCenter: parent.verticalCenter; text: "▾"; color: root.foreground }
  }
}
