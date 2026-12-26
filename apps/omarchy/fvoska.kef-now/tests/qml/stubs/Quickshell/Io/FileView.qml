import QtQuick
import Quickshell
// Files in memory: Files.data, by path. A path without one fails to load.
QtObject {
  id: root
  property string path: ""
  property bool watchChanges: false
  property bool atomicWrites: false
  property bool printErrors: true
  property bool blockLoading: false
  signal loaded()
  signal loadFailed(int error)
  signal saved()
  signal saveFailed(int error)
  signal fileChanged()
  function text() { return Quickshell.files[path] || "" }
  function setText(t) { Quickshell.files[path] = t; Qt.callLater(saved) }
  function reload() { if (path !== "") { if (Quickshell.files[path] !== undefined) loaded(); else loadFailed(2) } }
  onPathChanged: Qt.callLater(reload)
}
