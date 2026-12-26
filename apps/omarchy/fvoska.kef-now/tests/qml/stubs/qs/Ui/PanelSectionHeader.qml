import QtQuick
import qs.Commons
Text {
  property color foreground: Color.foreground
  property string fontFamily: ""
  color: Qt.darker(foreground, 1.4)
  font.family: Style.font.family
  font.pixelSize: Style.font.caption
  font.capitalization: Font.AllUppercase
  font.letterSpacing: 1
}
