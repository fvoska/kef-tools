pragma Singleton
import QtQuick
QtObject {
  function controlSpec(state, fg, accent) { return { color: fg, width: 1 } }
  function flat(color, width) { return { color: color, width: width } }
  function none() { return null }
}
