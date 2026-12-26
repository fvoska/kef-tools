// Gives a window of ours the keyboard. Keys must reach it, not the window
// focused before (a terminal, say): Hyprland does not always focus a window
// that maps again. So ask it to, by address, as the shell's notifications do.
// The toplevel can show up a moment after the window maps: look for it for
// up to 2 s.
import QtQuick
import Quickshell.Hyprland

Timer {
  id: root
  property var target: null   // the window
  property var item: null     // takes the keys in it
  property int tries: 0

  function take() {
    item.forceActiveFocus()
    tries = 0
    restart()
  }

  interval: 50
  repeat: true
  onTriggered: {
    tries++
    if (!target.visible || tries > 40) { stop(); return }
    var list = Hyprland.toplevels ? Hyprland.toplevels.values : []
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].title) !== target.title) continue
      var address = String(list[i].address || "")
      if (address !== "" && address.indexOf("0x") !== 0) address = "0x" + address
      if (!/^0x[0-9a-f]+$/i.test(address)) continue
      Hyprland.dispatch('hl.dsp.focus({window = hl.get_window("address:' + address + '")})')
      item.forceActiveFocus()
      stop()
      return
    }
    if (tries % 4 === 1) Hyprland.refreshToplevels()
  }
}
