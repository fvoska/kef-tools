import QtQuick
FocusScope {
  property bool blocked: false
  signal closeRequested()
  Keys.onEscapePressed: if (!blocked) closeRequested()
}
