// The desktop's own file dialog. In a file of its own: EqWindow.qml loads it
// when it can, and keeps its path fields when Qt's dialogs are not installed.
import QtQuick
import QtQuick.Dialogs

FileDialog {
  property var picked: null
  fileMode: FileDialog.OpenFile
  function pick() { fileMode = FileDialog.OpenFile; open() }
  // For a file that is to be made: with this name, unless another is typed.
  function save(name) {
    fileMode = FileDialog.SaveFile
    defaultSuffix = "json"
    selectedFile = currentFolder + "/" + name
    open()
  }
  onAccepted: if (picked) picked(decodeURIComponent(String(selectedFile).replace(/^file:\/\//, "")))
}
