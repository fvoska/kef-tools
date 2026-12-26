import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The PC's fans during a calibration, in the EQ window's Calibrate tab: the
// switch, and per fan its name and what happens to it.
// view: core/tune/fans-view.js settingsView. changed(patch): of settings.fans.
Column {
  id: root

  property var view: null
  property color foreground: Commons.Color.foreground
  property color dim: foreground
  property color urgent: Commons.Color.urgent
  property string fontFamily: Style.font.family
  // A name is being typed: the window's keys wait.
  property bool typing: false
  signal changed(var patch)
  signal typed()

  readonly property bool quiet: !!view && view.quiet

  spacing: Style.space(12)
  visible: !!view && view.shown

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }
  function tr(x) {
    if (!x) return ""
    var s = strings.t(x.key)
    var args = x.args || []
    for (var i = 0; i < args.length; i++) s = s.arg(args[i])
    return s
  }

  // One fan's row changed; the others are sent as they are.
  function setFan(fan, change) {
    if (!view || fan.id === "") return
    var chosen = {}
    view.rows.forEach(function(r) {
      var x = r.id === fan.id ? Object.assign({}, r, change) : r
      if (x.mode !== "keep" || x.name !== "") chosen[r.id] = { name: x.name, mode: x.mode, percent: x.percent }
    })
    changed({ chosen: chosen })
  }

  Item {
    width: parent.width
    implicitHeight: Math.max(quietLabel.implicitHeight, quietSwitch.implicitHeight)
    Label { id: quietLabel; anchors.verticalCenter: parent.verticalCenter; text: strings.t("fans.quiet") }
    ToggleSwitch {
      id: quietSwitch
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      checked: root.quiet
      foreground: root.foreground
      onToggled: root.changed({ quiet: !root.quiet })
    }
  }
  Small { text: strings.t("fans.quietHint") }
  Small { visible: root.quiet && text !== ""; text: root.view ? root.tr(root.view.helperText) : ""; color: root.urgent }
  Small { visible: root.quiet; text: strings.t("fans.notice"); color: root.foreground }
  Small { visible: rows.count > 0; text: strings.t("fans.pump") }

  // By number, so that a new speed does not make the rows (and a name being typed) anew.
  Repeater {
    id: rows
    model: root.quiet ? root.view.rows.length : 0

    Column {
      id: row
      required property int index
      readonly property var fan: root.view && root.view.rows[index] ? root.view.rows[index]
        : ({ id: "", label: null, speed: null, name: "", mode: "keep", percent: 30 })
      width: root.width
      spacing: Style.space(6)

      Item {
        width: parent.width
        implicitHeight: Math.max(names.implicitHeight, nameField.implicitHeight)
        Column {
          id: names
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(110)
          Label { width: parent.width; text: root.tr(row.fan.label); wrapMode: Text.Wrap }
          Small { text: root.tr(row.fan.speed) }
        }
        TextField {
          id: nameField
          anchors.left: names.right
          anchors.leftMargin: Style.space(10)
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          placeholderText: strings.t("fans.name")
          foreground: root.foreground
          function save() { if (text !== row.fan.name) root.setFan(row.fan, { name: text.trim() }) }
          Component.onCompleted: text = row.fan.name
          onActiveFocusChanged: { root.typing = activeFocus; if (!activeFocus) save() }
          onAccepted: root.typed()
          Keys.onEscapePressed: { text = row.fan.name; root.typed() }
        }
      }

      ButtonGroup {
        width: parent.width
        options: [{ value: "keep", label: strings.t("fans.keep") }, { value: "min", label: strings.t("fans.min") }, { value: "off", label: strings.t("fans.off") }]
        value: row.fan.mode
        foreground: root.foreground
        fontFamily: root.fontFamily
        focusable: false
        onChanged: function(v) { root.setFan(row.fan, { mode: v }) }
      }

      // Its place stays when it does not apply.
      Item {
        width: parent.width
        implicitHeight: percent.implicitHeight
        opacity: row.fan.mode === "min" ? 1 : 0.4
        Label { anchors.verticalCenter: parent.verticalCenter; text: strings.t("fans.percent") }
        NumberField {
          id: percent
          fieldWidth: Style.space(96)
          anchors.right: parent.right
          enabled: row.fan.mode === "min"
          from: 1
          to: 100
          value: row.fan.percent
          foreground: root.foreground
          fontFamily: root.fontFamily
          onModified: function(v) { root.setFan(row.fan, { percent: v }) }
        }
      }
    }
  }

  component Label: Text {
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
  }
  component Small: Label {
    width: parent ? parent.width : 0
    wrapMode: Text.Wrap
    color: root.dim
    font.pixelSize: Style.font.caption
  }
}
