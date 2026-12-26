pragma Singleton
import QtQuick
QtObject {
  // For the tests: files by path, what commands answer, what was started.
  property var files: ({})
  property var commands: null
  property var launched: []
  function env(name) { return name === "HOME" ? "/home/test" : "" }
  function execDetached(argv) { launched.push(argv) }
}
