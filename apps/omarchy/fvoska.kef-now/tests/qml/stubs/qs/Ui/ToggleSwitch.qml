import QtQuick
import qs.Commons
Rectangle {
  id: root
  property bool checked: false
  property color foreground: Color.foreground
  signal toggled()
  implicitWidth: 36
  implicitHeight: 20
  width: implicitWidth
  height: implicitHeight
  radius: 10
  color: checked ? foreground : Style.selectedFillFor(foreground, foreground)
  Rectangle { width: 14; height: 14; radius: 7; y: 3; x: root.checked ? 19 : 3; color: root.checked ? Color.background : root.foreground }
  MouseArea { anchors.fill: parent; onClicked: root.toggled() }
}
