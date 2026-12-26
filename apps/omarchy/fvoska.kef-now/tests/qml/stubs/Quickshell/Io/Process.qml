import QtQuick
import Quickshell
// Answers from Quickshell.commands: a function of argv → { code, stdout }, some time later.
QtObject {
  id: root
  property var command: []
  property var environment: ({})
  property bool running: false
  property bool stdinEnabled: false
  property var stdout: null
  property var stderr: null
  signal started()
  signal exited(int code)
  function write(text) {}
  property Timer timer: Timer {
    interval: 5
    onTriggered: {
      if (!root.running) return
      var r = Quickshell.commands ? Quickshell.commands(root.command) : { code: 1, stdout: "" }
      if (root.stdout && root.stdout.text !== undefined) { root.stdout.text = r.stdout; root.stdout.streamFinished() }
      root.exited(r.code)
      root.running = false
    }
  }
  onRunningChanged: if (running) { started(); timer.start() }
}
