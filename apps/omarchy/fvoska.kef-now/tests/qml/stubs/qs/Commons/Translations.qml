import QtQuick
QtObject {
  property url directory
  property var strings: ({})
  // A key without a text shows as the key, and is reported.
  function t(key) {
    if (Object.keys(strings).length === 0) return ""   // not loaded yet: asked again when it is
    if (strings[key] === undefined) { console.warn("NO TEXT " + key); return String(key) }
    return strings[key]
  }
  onDirectoryChanged: {
    var x = new XMLHttpRequest()
    x.open("GET", directory + "/en.json", false)
    x.send()
    strings = JSON.parse(x.responseText)
  }
}
