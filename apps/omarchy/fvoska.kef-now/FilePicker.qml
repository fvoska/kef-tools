// The desktop's own file dialog. In a file of its own: EqWindow.qml loads it
// when it can, and keeps its path fields when Qt's dialogs are not installed.
import QtQuick
import QtQuick.Dialogs

FileDialog {
  property var picked: null
  fileMode: FileDialog.OpenFile
  onAccepted: if (picked) picked(decodeURIComponent(String(selectedFile).replace(/^file:\/\//, "")))
}
