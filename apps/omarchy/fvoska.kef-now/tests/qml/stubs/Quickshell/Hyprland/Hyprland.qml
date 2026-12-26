pragma Singleton
import QtQuick
QtObject {
  property var toplevels: null
  signal rawEvent(var event)
  function dispatch(text) {}
  function refreshToplevels() {}
}
