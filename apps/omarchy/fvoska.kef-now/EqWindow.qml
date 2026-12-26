import QtQuick
import QtQuick.Controls
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// KEF Now's EQ, in a window of its own: calibration, the speaker's EQ
// controls and profiles on the left, what the room does on the right. One for
// the whole shell (Service.qml makes it); it floats by hypr/windows.lua.
//
// It shows kef.eqView and sends events; the rules are the core's (core/eq,
// core/tune). Its own state is only what no other surface needs: the tab, text
// drafts, flashes.
FloatingWindow {
  id: root

  property var kef: null
  readonly property var view: kef ? kef.eqView : null
  readonly property bool isOpen: !!view && view.open
  readonly property var tune: isOpen ? view.tune : null
  readonly property var run: tune ? tune.run : null
  readonly property var chart: isOpen ? view.chart : null
  readonly property var sweeps: isOpen ? view.sweeps : ({ rows: [], chosen: null, sub: null })
  readonly property var core: kef ? kef.core : null
  readonly property var ev: kef ? kef.ev : ({})
  readonly property var freqs: core ? core.FREQS : []

  // Matched by hypr/windows.lua: keep the two the same.
  title: "KEF Now – EQ"
  implicitWidth: 1000
  implicitHeight: 700
  minimumSize: Qt.size(760, 480)
  color: Commons.Color.background
  visible: isOpen

  readonly property color foreground: Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color urgent: Commons.Color.urgent
  // Themes have no green of their own; this one shows on dark and on light.
  readonly property color activeColor: "#2fa866"
  readonly property string fontFamily: Style.font.family
  readonly property color selectedFill: Style.selectedFillFor(foreground, Commons.Color.accent)

  onVisibleChanged: {
    if (!visible && isOpen) requestClose()
    if (visible) Qt.callLater(focus.take)
  }
  WindowFocus { id: focus; target: root; item: keys }

  function dispatch(event) { if (kef) kef.dispatch(event) }
  function send(type, payload) { dispatch(Object.assign({ type: type }, payload || {})) }
  function requestClose() { send(ev.UI_EQ_CLOSE) }
  function setEq(field, value) {
    var v = {}
    v[field] = value
    send(ev.UI_EQ_SET, { values: v, byHand: true })
  }
  function patch(p) { send(ev.UI_SETTINGS_CHANGED, { patch: { calibration: p } }) }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // A view text: { key, args } (args may be texts too), { text }, or null.
  // A list of those is put together.
  function tr(x) {
    if (x === null || x === undefined) return ""
    if (typeof x !== "object") return String(x)
    // A list that came through a Repeater's modelData is no Array for Array.isArray (Qt 6.12).
    if (x.length !== undefined) return Array.prototype.map.call(x, function(y) { return tr(y) }).join("")
    if (x.text !== undefined) return String(x.text)
    var s = strings.t(x.key)
    var args = x.args || []
    for (var i = 0; i < args.length; i++) s = s.arg(tr(args[i]))
    return s
  }
  function options(list) { return (list || []).map(function(o) { return { value: o.value, label: root.tr(o.label) } }) }
  function named(list) { return (list || []).map(function(s) { return Object.assign({ name: root.tr(s.label) }, s) }) }

  readonly property var tabs: ["calibrate", "controls", "profiles"]
  property string tab: "calibrate"
  // What the right side shows: "room" | "effects" | "sweeps" (a run shows itself).
  readonly property var modes: ["room", "effects", "sweeps"]
  property string mode: "room"
  property bool listOpen: false
  readonly property real scrollGap: Style.space(12)
  // The profile that asks "Delete?", or is being renamed.
  property string deleting: ""
  property string renaming: ""

  // The desktop's file dialog, when Qt's dialogs are installed.
  Loader { id: picker; source: "FilePicker.qml" }
  readonly property bool canBrowse: picker.status === Loader.Ready
  function browse(title, use) {
    picker.item.title = title
    picker.item.picked = use
    picker.item.pick()
  }
  function exportSweeps() {
    picker.item.title = strings.t("sweeps.export")
    picker.item.picked = function(path) { root.send(root.ev.UI_TUNE_EXPORT, { path: path }) }
    picker.item.save("kef-now-sweeps-" + new Date().toISOString().slice(0, 10) + ".json")
  }
  function importSweeps() { browse(strings.t("sweeps.import"), function(path) { root.send(root.ev.UI_TUNE_IMPORT, { path: path }) }) }
  // The sweep whose Delete was clicked once; -2: that of all of them.
  property int sweepToDelete: -1
  Timer { id: sweepTimer; interval: 4000; onTriggered: root.sweepToDelete = -1 }
  function deleteSweep(id) {
    if (sweepToDelete !== id) { sweepToDelete = id; sweepTimer.restart(); return }
    sweepToDelete = -1
    if (id === -2) send(ev.UI_TUNE_DELETE_ALL)
    else send(ev.UI_TUNE_DELETE, { id: id })
  }

  FocusScope {
    anchors.fill: parent
    focus: true

    PanelKeyCatcher {
      id: keys
      anchors.fill: parent
      blocked: calField.typing || fanSettings.typing || targetField.typing || nameField.activeFocus || root.renaming !== ""
        || micDropdown.popupOpen || outputDropdown.popupOpen || targetDropdown.popupOpen || root.listOpen
      // Not while it measures: a stray key must not end a run.
      onCloseRequested: if (!root.run) root.requestClose()

      Item {
        anchors.fill: parent
        anchors.margins: Style.space(18)

        // ---------------- header

        Item {
          id: header
          width: parent.width
          height: Math.max(names.implicitHeight, tabBar.implicitHeight)
          Column {
            id: names
            spacing: Style.space(2)
            PlainLabel { text: strings.t("eq.title"); font.pixelSize: Style.font.subtitle; font.bold: true }
            Caption { text: root.isOpen ? root.view.name : "" }
          }
        }

        // ---------------- left

        ButtonGroup {
          id: tabBar
          anchors.top: header.bottom
          anchors.topMargin: Style.space(12)
          width: page.width
          options: root.tabs.map(function(k) { return strings.t("eq.tab." + k) })
          value: strings.t("eq.tab." + root.tab)
          foreground: root.foreground
          fontFamily: root.fontFamily
          focusable: false
          onChanged: function(v) { root.tab = root.tabs[Math.max(0, options.indexOf(v))] }
        }

        ScrollView {
          id: left
          anchors.top: tabBar.bottom
          anchors.topMargin: Style.space(14)
          anchors.bottom: parent.bottom
          // Wider than what is in it: the scroll bar is beside the controls,
          // not over the end of a slider.
          width: Style.space(340) + root.scrollGap
          clip: true
          ScrollBar.horizontal.policy: ScrollBar.AlwaysOff

          Column {
            id: page
            width: Style.space(340)
            spacing: Style.space(12)

            Caption {
              visible: text !== ""
              width: parent.width
              text: root.isOpen ? root.tr(root.view.statusText) : ""
              color: root.isOpen && root.view.problem ? root.urgent : root.dim
            }

            // EasyEffects or a filter between the music and the speaker: on every
            // tab, as it matters for whatever is set here.
            Rectangle {
              visible: !!root.tune && root.tune.filters !== null
              width: parent.width
              height: filterText.implicitHeight + Style.space(20)
              radius: Style.space(4)
              color: "transparent"
              border.width: 1
              border.color: root.urgent
              PlainLabel {
                id: filterIcon
                x: Style.space(10)
                y: Style.space(8)
                text: "\u{F0026}"  // md-alert
                color: root.urgent
              }
              Caption {
                id: filterText
                anchors.left: filterIcon.right
                anchors.leftMargin: Style.space(8)
                anchors.right: parent.right
                anchors.rightMargin: Style.space(10)
                y: Style.space(10)
                color: root.foreground
                text: root.tune ? root.tr(root.tune.filters) : ""
              }
            }

            // ---------------- calibrate: a run

            Column {
              visible: root.tab === "calibrate" && !!root.run
              width: parent.width
              spacing: Style.space(10)
              PlainLabel {
                width: parent.width
                text: root.run ? root.tr(root.run.title) : ""
                font.pixelSize: Style.font.subtitle
                font.bold: true
                wrapMode: Text.Wrap
              }
              // The countdown: a number that beats once a second.
              PlainLabel {
                id: seconds
                visible: !!root.run && root.run.phase === "countdown"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                text: root.run ? String(root.run.left) : ""
                font.pixelSize: Style.font.subtitle * 5
                font.bold: true
                onTextChanged: if (visible) beat.restart()
                NumberAnimation { id: beat; target: seconds; property: "scale"; from: 1.15; to: 1; duration: 600; easing.type: Easing.OutCubic }
              }
              PlainLabel { width: parent.width; text: root.run ? root.tr(root.run.detail) : ""; visible: text !== ""; wrapMode: Text.Wrap }

              // Which speaker plays.
              Row {
                visible: !!root.run && root.run.channel !== ""
                spacing: Style.space(14)
                Repeater {
                  model: ["left", "right"]
                  Rectangle {
                    id: box
                    required property string modelData
                    readonly property bool plays: !!root.run && (root.run.channel === modelData || root.run.channel === "both")
                    width: Style.space(30)
                    height: Style.space(46)
                    radius: Style.space(4)
                    color: "transparent"
                    border.width: 2
                    border.color: plays ? root.foreground : root.selectedFill
                    Rectangle {
                      anchors.centerIn: parent
                      width: Style.space(18)
                      height: width
                      radius: width / 2
                      color: box.plays ? root.foreground : root.selectedFill
                      SequentialAnimation on scale {
                        running: box.plays && box.visible
                        loops: Animation.Infinite
                        alwaysRunToEnd: true
                        NumberAnimation { to: 0.7; duration: 180; easing.type: Easing.InOutSine }
                        NumberAnimation { to: 1; duration: 180; easing.type: Easing.InOutSine }
                      }
                    }
                  }
                }
                Caption { anchors.verticalCenter: parent.verticalCenter; text: root.run && root.run.channel !== "" ? strings.t("tune.channel." + root.run.channel) : "" }
              }

              Rectangle {
                visible: !!root.run && root.run.fraction > 0
                width: parent.width
                height: Style.space(6)
                radius: height / 2
                color: root.selectedFill
                Rectangle {
                  width: parent.width * (root.run ? root.run.fraction : 0)
                  height: parent.height
                  radius: height / 2
                  color: root.foreground
                  Behavior on width { NumberAnimation { duration: 500; easing.type: Easing.OutCubic } }
                }
              }
              Caption { width: parent.width; visible: text !== ""; text: root.run ? root.tr(root.run.volume) : "" }
              Caption { width: parent.width; visible: text !== ""; text: root.run ? root.tr(root.run.timeLeft) : "" }
              Row {
                spacing: Style.space(8)
                PlainButton { text: strings.t("tune.cancel"); onClicked: root.send(root.ev.UI_TUNE_CANCEL) }
                PlainButton { visible: !!root.run && root.run.canSkip; text: strings.t("tune.skip"); onClicked: root.send(root.ev.UI_TUNE_GO) }
              }
            }

            // ---------------- calibrate: the result, the start and what it needs

            Column {
              visible: root.tab === "calibrate" && !root.run
              width: parent.width
              spacing: Style.space(12)

              Caption {
                visible: text !== ""
                width: parent.width
                text: root.tune ? root.tr(root.tune.failure) : ""
                color: root.tune && root.tune.cancelled ? root.dim : root.urgent
              }
              PlainLabel { visible: text !== ""; width: parent.width; wrapMode: Text.Wrap; text: root.tune ? root.tr(root.tune.result) : "" }
              PlainLabel { visible: text !== ""; width: parent.width; wrapMode: Text.Wrap; text: root.tune ? root.tr(root.tune.resultSub) : "" }
              Caption { visible: text !== ""; width: parent.width; text: root.tune ? root.tr(root.tune.warning) : ""; color: root.urgent }
              Caption { visible: text !== ""; width: parent.width; text: root.tune ? root.tr(root.tune.fans.problem) : ""; color: root.urgent }
              Caption { visible: text !== ""; width: parent.width; text: root.tune ? root.tr(root.tune.fans.note) : "" }
              PlainButton {
                visible: !!root.tune && root.tune.canPutBack
                text: strings.t("tune.putBack")
                onClicked: root.send(root.ev.UI_TUNE_PUT_BACK)
              }

              Row {
                spacing: Style.space(8)
                PlainButton {
                  text: strings.t("tune.start")
                  enabled: !!root.tune && root.tune.canStart
                  onClicked: root.send(root.ev.UI_TUNE_CALIBRATE)
                }
                PlainButton {
                  text: strings.t("tune.measure")
                  enabled: !!root.tune && root.tune.canStart
                  onClicked: root.send(root.ev.UI_TUNE_MEASURE)
                }
              }
              Caption { width: parent.width; text: strings.t("tune.startHint") }
              Caption { width: parent.width; text: strings.t("tune.measureHint") }

              PanelSeparator { width: parent.width; foreground: root.foreground }

              Item {
                width: parent.width
                implicitHeight: Math.max(subLabel.implicitHeight, subSwitch.implicitHeight)
                PlainLabel { id: subLabel; anchors.verticalCenter: parent.verticalCenter; text: strings.t("tune.sub") }
                ToggleSwitch {
                  id: subSwitch
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  enabled: !!root.tune && root.tune.sub.canChange
                  opacity: enabled ? 1 : 0.4
                  checked: !!root.tune && root.tune.sub.on
                  foreground: root.foreground
                  onToggled: root.patch({ sub: !root.tune.sub.on })
                }
              }
              Caption { width: parent.width; text: root.tune ? root.tr(root.tune.sub.hint) : "" }

              Item {
                width: parent.width
                implicitHeight: Math.max(volumeLabel.implicitHeight, volumeSwitch.implicitHeight)
                PlainLabel { id: volumeLabel; anchors.verticalCenter: parent.verticalCenter; text: strings.t("tune.volume") }
                ToggleSwitch {
                  id: volumeSwitch
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  checked: !!root.tune && root.tune.volume.auto
                  foreground: root.foreground
                  // Off: the volume as it is now, to go on from.
                  onToggled: root.patch({ volume: root.tune.volume.auto ? root.tune.volume.value : -1 })
                }
              }
              Item {
                visible: !!root.tune && !root.tune.volume.auto
                width: parent.width
                implicitHeight: volumeFor.implicitHeight
                PlainLabel { id: volumeFor; text: strings.t("tune.volumeFor") }
                PlainLabel { anchors.right: parent.right; text: String(Math.round(volumeSlider.liveValue)) }
              }
              LimitSlider {
                id: volumeSlider
                visible: !!root.tune && !root.tune.volume.auto
                width: parent.width
                minimum: root.tune ? root.tune.volume.from : 0
                maximum: root.tune ? root.tune.volume.to : 100
                integer: true
                step: 1
                wheelMoves: false
                value: root.tune ? root.tune.volume.value : 0
                trackColor: root.selectedFill
                onReleased: function(v) { root.patch({ volume: Math.round(v) }) }
              }
              Caption { width: parent.width; text: root.tune ? root.tr(root.tune.volume.hint) : "" }

              FanSettings {
                id: fanSettings
                width: parent.width
                view: root.tune ? root.tune.fans.settings : null
                foreground: root.foreground
                dim: root.dim
                urgent: root.urgent
                fontFamily: root.fontFamily
                onChanged: function(p) { root.send(root.ev.UI_SETTINGS_CHANGED, { patch: { fans: p } }) }
                onTyped: keys.forceActiveFocus()
              }

              PanelSeparator { width: parent.width; foreground: root.foreground }

              FileField {
                id: calField
                label: strings.t("tune.calFile")
                current: root.tune ? root.tune.cal.name : ""
                hint: root.tune ? root.tr(root.tune.cal.hint) : ""
                error: root.tune ? root.tr(root.tune.cal.error) : ""
                onPicked: function(path) { root.send(root.ev.UI_TUNE_CAL_FILE, { path: path }) }
              }

              Dropdown {
                id: micDropdown
                width: parent.width
                label: strings.t("tune.mic")
                options: root.tune ? root.options(root.tune.mic.options) : []
                foreground: root.foreground
                fontFamily: root.fontFamily
                onChanged: function(v) { root.patch({ mic: String(v || "") }) }
                onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
                // Picking assigns `value`; keep it following the saved choice.
                Binding { target: micDropdown; property: "value"; value: root.tune ? root.tune.mic.value : "" }
              }
              Dropdown {
                id: outputDropdown
                width: parent.width
                label: strings.t("tune.output")
                options: root.tune ? root.options(root.tune.output.options) : []
                foreground: root.foreground
                fontFamily: root.fontFamily
                onChanged: function(v) { root.patch({ output: String(v || "") }) }
                onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
                Binding { target: outputDropdown; property: "value"; value: root.tune ? root.tune.output.value : "" }
              }
              Caption { visible: text !== ""; width: parent.width; text: root.tune ? root.tr(root.tune.devicesError) : ""; color: root.urgent }
              PlainButton {
                text: root.tune && root.tune.looking ? strings.t("discovery.searchingShort") : strings.t("tune.refresh")
                enabled: !!root.tune && !root.tune.looking
                onClicked: root.send(root.ev.UI_TUNE_DEVICES)
              }

              Dropdown {
                id: targetDropdown
                width: parent.width
                label: strings.t("tune.target")
                options: root.tune ? root.options(root.tune.target.options) : []
                foreground: root.foreground
                fontFamily: root.fontFamily
                onChanged: function(v) { root.patch({ target: String(v || "harman") }) }
                onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
                Binding { target: targetDropdown; property: "value"; value: root.tune ? root.tune.target.value : "" }
              }
              FileField {
                id: targetField
                hint: strings.t("tune.targetFile")
                error: root.tune ? root.tr(root.tune.target.error) : ""
                onPicked: function(path) { root.send(root.ev.UI_TUNE_TARGET_FILE, { path: path }) }
              }

            }

            // ---------------- controls

            PlainLabel {
              visible: root.tab !== "calibrate" && !!root.run
              width: parent.width
              wrapMode: Text.Wrap
              text: root.run ? root.tr(root.run.title) : ""
            }

            Column {
              id: allInputs
              readonly property var same: root.isOpen ? root.view.allInputs : null
              visible: root.tab === "controls" && !!same
              width: parent.width
              spacing: Style.space(8)
              Item {
                width: parent.width
                implicitHeight: Math.max(sameLabel.implicitHeight, sameSwitch.implicitHeight)
                PlainLabel { id: sameLabel; anchors.verticalCenter: parent.verticalCenter; text: strings.t("eq.same") }
                ToggleSwitch {
                  id: sameSwitch
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  checked: !!allInputs.same && allInputs.same.on
                  foreground: root.foreground
                  onToggled: root.send(root.ev.UI_SETTINGS_CHANGED, { patch: { sameEq: !allInputs.same.on } })
                }
              }
              Caption { width: parent.width; text: allInputs.same ? root.tr(allInputs.same.text) : "" }
              Caption { visible: text !== ""; width: parent.width; text: allInputs.same ? root.tr(allInputs.same.error) : ""; color: root.urgent }
              PlainButton {
                visible: !!allInputs.same && allInputs.same.canCopy
                text: strings.t("eq.sameNow")
                onClicked: root.send(root.ev.UI_EQ_SAME)
              }
            }

            Repeater {
              model: root.tab === "controls" && root.isOpen ? root.view.groups : []
              Column {
                id: group
                required property var modelData
                width: page.width
                spacing: Style.space(12)
                PanelSectionHeader { text: strings.t("eq.group." + group.modelData.group); foreground: root.foreground; fontFamily: root.fontFamily }
                Repeater {
                  model: group.modelData.rows
                  EqRow { required property var modelData; row: modelData; width: group.width }
                }
              }
            }
            PlainButton {
              visible: root.tab === "controls" && root.isOpen && root.view.canReset
              text: strings.t("eq.reset")
              onClicked: root.send(root.ev.UI_EQ_RESET)
            }
            Caption { visible: root.tab === "controls" && root.isOpen && root.view.canReset; width: parent.width; text: strings.t("eq.resetHint") }

            // ---------------- profiles

            Column {
              visible: root.tab === "profiles"
              width: parent.width
              spacing: Style.space(12)

              // KEF Connect's, as the speaker has them for its inputs.
              PanelSectionHeader { visible: speakerRows.count > 0; text: strings.t("profile.onSpeaker"); foreground: root.foreground; fontFamily: root.fontFamily }
              Repeater {
                id: speakerRows
                model: root.isOpen ? root.view.speakerProfiles : []
                ProfileCard {
                  id: theirs
                  required property var modelData
                  width: page.width
                  active: theirs.modelData.active
                  title: root.tr(theirs.modelData.name)
                  detail: root.tr(theirs.modelData.detail)
                  Row {
                    spacing: Style.space(8)
                    PlainButton {
                      visible: !theirs.modelData.active
                      text: strings.t(root.view.allInputs && root.view.allInputs.on ? "profile.useAll" : "profile.use")
                      enabled: root.view.ready === true && !root.run
                      onClicked: root.send(root.ev.UI_EQ_LOAD, { raw: theirs.modelData.raw })
                    }
                    PlainButton {
                      text: strings.t("profile.copy")
                      onClicked: root.send(root.ev.UI_PROFILE_COPY, { name: root.tr(theirs.modelData.name), values: theirs.modelData.values })
                    }
                  }
                }
              }
              Caption { visible: speakerRows.count > 0; width: parent.width; text: strings.t("profile.liveHint") }
              Caption { visible: speakerRows.count > 0; width: parent.width; text: strings.t("profile.speakerHint") }

              // KEF Connect's that the speaker had before.
              PanelSeparator { visible: appRows.count > 0; width: parent.width; foreground: root.foreground }
              PanelSectionHeader { visible: appRows.count > 0; text: strings.t("profile.fromApp"); foreground: root.foreground; fontFamily: root.fontFamily }
              Repeater {
                id: appRows
                model: root.isOpen ? root.view.remembered : []
                ProfileCard {
                  id: app
                  required property var modelData
                  width: page.width
                  place: "app"
                  title: app.modelData.name
                  detail: root.tr(app.modelData.detail)
                  Row {
                    spacing: Style.space(8)
                    PlainButton {
                      text: strings.t(root.view.allInputs && root.view.allInputs.on ? "profile.useAll" : "profile.use")
                      enabled: root.view.ready === true && !root.run
                      onClicked: root.send(root.ev.UI_EQ_LOAD, { raw: app.modelData.raw })
                    }
                    PlainButton { text: strings.t("profile.forget"); onClicked: root.send(root.ev.UI_PROFILE_FORGET, { id: app.modelData.id }) }
                  }
                }
              }
              PanelSeparator { visible: speakerRows.count > 0; width: parent.width; foreground: root.foreground }
              PanelSectionHeader { text: strings.t("profile.inKefNow"); foreground: root.foreground; fontFamily: root.fontFamily }
              Caption { width: parent.width; text: strings.t("profile.localHint") }
              Row {
                width: parent.width
                spacing: Style.space(8)
                TextField {
                  id: nameField
                  width: parent.width - saveButton.width - parent.spacing
                  placeholderText: strings.t("profile.name")
                  foreground: root.foreground
                  onAccepted: saveButton.save()
                  Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
                }
                PlainButton {
                  id: saveButton
                  function save() {
                    if (!enabled) return
                    root.send(root.ev.UI_PROFILE_SAVE, { name: nameField.text })
                    nameField.text = ""
                    keys.forceActiveFocus()
                  }
                  text: strings.t("profile.save")
                  enabled: nameField.text.trim() !== "" && root.isOpen && root.view.ready && !root.run
                  onClicked: save()
                }
              }
              Caption { visible: root.isOpen && root.view.profilesDamaged; width: parent.width; text: strings.t("profile.damaged"); color: root.urgent }
              Caption { visible: root.isOpen && root.view.profiles.length === 0; width: parent.width; text: strings.t("profile.empty") }

              Repeater {
                model: root.isOpen ? root.view.profiles : []
                ProfileCard {
                  id: item
                  required property var modelData
                  width: page.width
                  // Never the active one itself: that is on the speaker.
                  place: "pc"
                  title: item.modelData.name
                  detail: (item.modelData.active ? strings.t("profile.same") + " · " : "") + root.tr(item.modelData.detail)
                  TextField {
                    id: newName
                    visible: root.renaming === item.modelData.id
                    width: parent.width
                    foreground: root.foreground
                    onVisibleChanged: if (visible) { text = item.modelData.name; forceActiveFocus() }
                    function done() { root.renaming = ""; keys.forceActiveFocus() }
                    onAccepted: { root.send(root.ev.UI_PROFILE_RENAME, { id: item.modelData.id, name: text }); done() }
                    Keys.onEscapePressed: done()
                  }
                  Row {
                    spacing: Style.space(8)
                    PlainButton {
                      text: strings.t("profile.apply")
                      enabled: !item.modelData.active && root.view.ready === true && !root.run
                      onClicked: root.send(root.ev.UI_PROFILE_APPLY, { id: item.modelData.id })
                    }
                    PlainButton { text: strings.t("profile.rename"); onClicked: root.renaming = item.modelData.id }
                    PlainButton {
                      readonly property bool sure: root.deleting === item.modelData.id
                      text: strings.t(sure ? "profile.deleteSure" : "profile.delete")
                      onClicked: {
                        if (sure) root.send(root.ev.UI_PROFILE_DELETE, { id: item.modelData.id })
                        root.deleting = sure ? "" : item.modelData.id
                        if (!sure) deletingTimer.restart()
                      }
                    }
                  }
                }
              }
              Timer { id: deletingTimer; interval: 4000; onTriggered: root.deleting = "" }
            }
          }
        }

        // ---------------- right: the room

        Item {
          id: right
          anchors.left: left.right
          anchors.leftMargin: Style.space(28) - root.scrollGap
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.bottom: parent.bottom

          LiveSweep {
            id: liveSweep
            visible: !!root.run
            anchors.fill: parent
            live: root.kef && root.kef.liveView ? root.kef.liveView : ({ on: false })
            freqs: root.freqs
            tr: root.tr
            foreground: root.foreground
            fontFamily: root.fontFamily
          }

          Item {
            id: bar
            visible: !root.run
            width: parent.width
            height: Math.max(modeBar.implicitHeight, copyButton.implicitHeight)
            ButtonGroup {
              id: modeBar
              width: Math.min(Style.space(380), parent.width - copyButton.width - Style.space(12))
              options: root.modes.map(function(m) { return strings.t("chart." + m) })
              value: strings.t("chart." + root.mode)
              foreground: root.foreground
              fontFamily: root.fontFamily
              focusable: false
              onChanged: function(v) { root.mode = root.modes[Math.max(0, options.indexOf(v))] }
            }
            PlainButton {
              id: copyButton
              property bool copied: false
              anchors.right: parent.right
              visible: !!root.chart
              text: strings.t(copied ? "chart.copied" : "chart.copy")
              onClicked: { root.send(root.ev.UI_TUNE_COPY); copied = true; copiedTimer.restart() }
              Timer { id: copiedTimer; interval: 2000; onTriggered: copyButton.copied = false }
            }
          }

          Caption {
            id: emptyText
            visible: !root.run && ((root.mode === "room" && !root.chart) || (root.mode === "sweeps" && root.sweeps.rows.length === 0))
            anchors.centerIn: parent
            width: Math.min(parent.width, Style.space(360))
            horizontalAlignment: Text.AlignHCenter
            text: strings.t(root.mode === "sweeps" ? "chart.sweepsEmpty" : "chart.empty")
          }

          Column {
            visible: !root.run && root.mode === "sweeps" && root.sweeps.rows.length === 0
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.top: emptyText.bottom
            anchors.topMargin: Style.space(12)
            width: emptyText.width
            spacing: Style.space(8)
            PlainButton { visible: root.canBrowse; anchors.horizontalCenter: parent.horizontalCenter; text: strings.t("sweeps.import"); onClicked: root.importSweeps() }
            FileNote { width: parent.width; horizontalAlignment: Text.AlignHCenter }
          }

          // ---------------- the room

          // The distance to the target, before and now.
          Column {
            id: figures
            visible: !!root.chart && root.mode === "room"
            anchors.top: bar.bottom
            anchors.topMargin: Style.space(16)
            width: parent.width
            spacing: Style.space(2)
            Caption { text: strings.t("chart.error") }
            Row {
              spacing: Style.space(24)
              Repeater {
                model: root.chart ? [{ name: strings.t("chart.before"), v: root.chart.before }].concat(root.chart.now
                  ? [{ name: root.tr(root.chart.now.label), v: root.chart.now.rms }] : []) : []
                Row {
                  id: figure
                  required property var modelData
                  spacing: Style.space(8)
                  PlainLabel { id: number; text: figure.modelData.v.toFixed(1) + " dB"; font.pixelSize: Style.font.subtitle * 1.4; font.bold: true }
                  Caption { anchors.baseline: number.baseline; text: figure.modelData.name; wrapMode: Text.NoWrap }
                }
              }
            }
            Caption { width: parent.width; text: strings.t("chart.errorHint") }
          }

          FreqChart {
            visible: figures.visible
            anchors.top: figures.bottom
            anchors.topMargin: Style.space(14)
            anchors.bottom: notes.top
            anchors.bottomMargin: Style.space(10)
            width: parent.width
            freqs: root.freqs
            series: root.chart ? root.named(root.chart.series) : []
            target: root.chart ? ({ name: root.tr(root.chart.target.label), db: root.chart.target.db }) : null
            scaleY: root.chart ? root.chart.y : ({ from: -10, to: 10, step: 5 })
            fit: root.chart ? root.chart.fit : ({ from: 0, to: 239 })
            foreground: root.foreground
            fontFamily: root.fontFamily
          }

          Column {
            id: notes
            visible: figures.visible
            anchors.bottom: parent.bottom
            width: parent.width
            spacing: Style.space(4)
            Caption { visible: !!root.chart && root.chart.rough; width: parent.width; text: strings.t("chart.roughHint") }
            Caption {
              visible: !!root.chart && root.chart.fixedChanged
              width: parent.width
              text: strings.t("chart.fixedChanged")
              color: root.urgent
            }
            Caption {
              visible: !!root.chart && root.chart.dips.length > 0
              width: parent.width
              text: root.chart ? strings.t("chart.dips").arg(root.chart.dips.map(function(d) {
                return strings.t("chart.dip").arg(d.hz + " Hz").arg(d.db)
              }).join(", ")) : ""
            }
            Caption {
              visible: !!root.chart && root.chart.miss !== null
              width: parent.width
              text: root.chart && root.chart.miss !== null
                ? strings.t(root.chart.missBig ? "chart.missBig" : "chart.miss").arg(root.chart.miss.toFixed(1)) : ""
              color: root.chart && root.chart.missBig ? root.urgent : root.dim
            }
          }

          // ---------------- every sweep

          Item {
            visible: !root.run && root.mode === "sweeps" && root.sweeps.rows.length > 0
            anchors.top: bar.bottom
            anchors.topMargin: Style.space(12)
            anchors.bottom: parent.bottom
            width: parent.width

            FreqChart {
              id: sweepChart
              width: parent.width
              height: parent.height * 0.48
              freqs: root.freqs
              series: root.sweeps.chosen ? root.named(root.sweeps.chosen.series) : []
              target: root.sweeps.chosen ? ({ name: root.tr(root.sweeps.chosen.target.label), db: root.sweeps.chosen.target.db }) : null
              scaleY: root.sweeps.chosen ? root.sweeps.chosen.y : ({ from: -10, to: 10, step: 5 })
              fit: root.sweeps.chosen ? root.sweeps.chosen.fit : ({ from: 0, to: 239 })
              foreground: root.foreground
              fontFamily: root.fontFamily
            }
            Caption { id: sweepsHint; anchors.top: sweepChart.bottom; anchors.topMargin: Style.space(8); width: parent.width; text: strings.t("chart.sweepsHint") }

            Column {
              id: sweepButtons
              anchors.top: sweepsHint.bottom
              anchors.topMargin: Style.space(8)
              width: parent.width
              spacing: Style.space(6)
              Row {
                spacing: Style.space(8)
                PlainButton { visible: root.canBrowse; text: strings.t("sweeps.import"); onClicked: root.importSweeps() }
                PlainButton { visible: root.canBrowse; text: strings.t("sweeps.export"); onClicked: root.exportSweeps() }
                PlainButton { text: strings.t(root.sweepToDelete === -2 ? "sweeps.deleteAllSure" : "sweeps.deleteAll"); onClicked: root.deleteSweep(-2) }
              }
              FileNote { width: parent.width }
            }

            ScrollView {
              id: sweepList
              anchors.top: sweepButtons.bottom
              anchors.topMargin: Style.space(6)
              anchors.bottom: parent.bottom
              width: parent.width
              clip: true
              ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
              Column {
                width: sweepList.availableWidth - root.scrollGap
                Repeater {
                  model: root.sweeps.rows
                  SweepRow {
                    required property var modelData
                    width: parent.width
                    name: root.tr(modelData.label)
                    detail: modelData.details.map(root.tr).join(", ")
                    rms: modelData.rms
                    worst: root.sweeps.rows[root.sweeps.rows.length - 1].rms
                    mark: [modelData.best ? strings.t("chart.best") : "", modelData.now ? strings.t("chart.inUse") : ""].filter(function(x) { return x !== "" }).join(", ")
                    chosen: modelData.chosen
                    canDelete: modelData.canDelete
                    sure: root.sweepToDelete === modelData.id
                    onPicked: root.send(root.ev.UI_TUNE_SELECT, { id: modelData.id })
                    onDeleted: root.deleteSweep(modelData.id)
                  }
                }
                Caption { visible: root.sweeps.sub !== null; width: parent.width; topPadding: Style.space(12); bottomPadding: Style.space(4); text: strings.t("chart.subTitle") }
                Repeater {
                  model: root.sweeps.sub || []
                  SweepRow {
                    required property var modelData
                    width: parent.width
                    name: root.tr(modelData.label)
                    detail: root.tr(modelData.detail)
                    rms: modelData.rms
                    worst: root.sweeps.sub[root.sweeps.sub.length - 1].rms
                    mark: modelData.best ? strings.t("chart.best") : ""
                    canPick: false
                  }
                }
              }
            }
          }

          // ---------------- each setting

          // What each setting typically does and what it does here, on one scale.
          Grid {
            id: small
            visible: !root.run && root.mode === "effects"
            anchors.top: bar.bottom
            anchors.topMargin: Style.space(12)
            anchors.bottom: parent.bottom
            width: parent.width
            columns: panels > 4 ? 3 : 2
            columnSpacing: Style.space(18)
            rowSpacing: Style.space(14)
            readonly property int panels: root.isOpen ? root.view.effects.length : 0
            Repeater {
              model: small.visible ? root.view.effects : []
              Item {
                id: cell
                required property var modelData
                width: (small.width - small.columnSpacing * (small.columns - 1)) / small.columns
                height: (small.height - small.rowSpacing) / 2
                PlainLabel { id: cellTitle; width: parent.width; text: root.tr(cell.modelData.label); font.bold: true; elide: Text.ElideRight }
                Caption {
                  id: cellAbout
                  anchors.top: cellTitle.bottom
                  width: parent.width
                  text: root.tr(cell.modelData.about)
                }
                Caption {
                  id: cellHere
                  anchors.top: cellAbout.bottom
                  anchors.topMargin: Style.space(2)
                  width: parent.width
                  color: cell.modelData.measured ? root.foreground : root.dim
                  text: cell.modelData.measured ? cell.modelData.strongest.map(root.tr).join("\n") : strings.t("chart.typicalOnly")
                }
                FreqChart {
                  anchors.top: cellHere.bottom
                  anchors.topMargin: Style.space(6)
                  anchors.bottom: parent.bottom
                  width: parent.width
                  compact: true
                  freqs: root.freqs
                  series: root.named(cell.modelData.series)
                  dashed: cell.modelData.typical
                  dashedName: strings.t("chart.typical")
                  scaleY: cell.modelData.y
                  fit: cell.modelData.fit
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                }
              }
            }
          }
        }
      }
    }
  }

  // One swept EQ: its name, its distance to the target as a bar, and marks.
  component SweepRow: Rectangle {
    id: sweepRow
    property string name: ""
    property string detail: ""
    property string mark: ""
    property real rms: 0
    property real worst: 1
    property bool chosen: false
    property bool canPick: true
    property bool canDelete: false
    property bool sure: false
    signal picked()
    signal deleted()
    height: rowText.implicitHeight + Style.space(8)
    radius: Style.space(4)
    color: chosen ? root.selectedFill : (rowMouse.containsMouse && canPick ? Style.hoverFillFor(root.foreground, Commons.Color.accent) : "transparent")
    Column {
      id: rowText
      x: Style.space(8)
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width * 0.55
      PlainLabel { width: parent.width; elide: Text.ElideRight; text: sweepRow.name; font.bold: sweepRow.chosen }
      Caption { visible: text !== ""; width: parent.width; text: sweepRow.detail }
    }
    Rectangle {
      id: rowBar
      anchors.left: rowText.right
      anchors.leftMargin: Style.space(8)
      anchors.verticalCenter: parent.verticalCenter
      height: Style.space(8)
      radius: Style.space(4)
      width: Math.max(Style.space(3), (parent.width * 0.45 - Style.space(230)) * sweepRow.rms / Math.max(0.1, sweepRow.worst))
      color: sweepRow.mark !== "" ? root.foreground : root.dim
    }
    PlainLabel { id: rowRms; anchors.left: rowBar.right; anchors.leftMargin: Style.space(8); anchors.verticalCenter: parent.verticalCenter; text: sweepRow.rms.toFixed(1) + " dB" }
    Caption { anchors.left: rowRms.right; anchors.leftMargin: Style.space(8); anchors.verticalCenter: parent.verticalCenter; text: sweepRow.mark; wrapMode: Text.NoWrap }
    MouseArea { id: rowMouse; anchors.fill: parent; enabled: sweepRow.canPick; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: sweepRow.picked() }
    // Above the row's own mouse area. In the same place in every row.
    Caption {
      visible: sweepRow.canDelete
      anchors.right: parent.right
      anchors.rightMargin: Style.space(8)
      anchors.verticalCenter: parent.verticalCenter
      wrapMode: Text.NoWrap
      text: strings.t(sweepRow.sure ? "sweeps.deleteSure" : "sweeps.delete")
      color: sweepRow.sure ? root.urgent : root.dim
      MouseArea { anchors.fill: parent; anchors.margins: -Style.space(6); cursorShape: Qt.PointingHandCursor; onClicked: sweepRow.deleted() }
    }
  }
  // How the last export or import went.
  component FileNote: Caption {
    visible: text !== ""
    text: root.tune && root.tune.file ? root.tr(root.tune.file.text) : ""
    color: root.tune && root.tune.file && root.tune.file.failed ? root.urgent : root.dim
  }

  // One EQ control: its name and value, a switch when it has one, and its
  // slider or choices.
  component EqRow: Column {
    id: eqRow
    property var row: ({})
    spacing: Style.space(6)
    opacity: root.view && root.view.ready ? 1 : 0.5

    Item {
      width: parent.width
      implicitHeight: Math.max(rowName.implicitHeight, rowSwitch.visible ? rowSwitch.implicitHeight : 0, rowValue.implicitHeight)
      PlainLabel { id: rowName; anchors.verticalCenter: parent.verticalCenter; text: strings.t("eq." + eqRow.row.id) }
      PlainLabel {
        id: rowValue
        visible: eqRow.row.kind === "level" && eqRow.row.on
        anchors.right: rowSwitch.visible ? rowSwitch.left : parent.right
        anchors.rightMargin: rowSwitch.visible ? Style.space(10) : 0
        anchors.verticalCenter: parent.verticalCenter
        text: eqRow.row.text || ""
      }
      ToggleSwitch {
        id: rowSwitch
        visible: eqRow.row.kind === "switch" || eqRow.row.onField !== ""
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        checked: eqRow.row.kind === "switch" ? eqRow.row.value === true : eqRow.row.on === true
        foreground: root.foreground
        onToggled: root.setEq(eqRow.row.kind === "switch" ? eqRow.row.field : eqRow.row.onField, !checked)
      }
    }
    LimitSlider {
      visible: eqRow.row.kind === "level" && eqRow.row.on
      width: parent.width
      minimum: eqRow.row.from !== undefined ? eqRow.row.from : 0
      maximum: eqRow.row.to !== undefined ? eqRow.row.to : 1
      step: eqRow.row.step || 1
      value: eqRow.row.kind === "level" ? eqRow.row.value : 0
      trackColor: root.selectedFill
      wheelMoves: false
      function send(v) { root.setEq(eqRow.row.field, minimum + Math.round((v - minimum) / step) * step) }
      onMoved: function(v) { send(v) }
    }
    Dropdown {
      id: listDropdown
      visible: eqRow.row.kind === "list"
      width: parent.width
      options: eqRow.row.kind === "list" ? root.options(eqRow.row.options) : []
      foreground: root.foreground
      fontFamily: root.fontFamily
      onChanged: function(v) { if (v !== eqRow.row.value) root.setEq(eqRow.row.field, v) }
      onPopupOpenChanged: { root.listOpen = popupOpen; if (!popupOpen) keys.forceActiveFocus() }
      Binding { target: listDropdown; property: "value"; value: eqRow.row.kind === "list" ? eqRow.row.value : "" }
    }
    ButtonGroup {
      visible: eqRow.row.kind === "choice"
      width: parent.width
      readonly property var choices: eqRow.row.options || []
      options: choices.map(function(o) { return root.tr(o.label) })
      value: {
        var hit = choices.filter(function(o) { return o.value === eqRow.row.value })[0]
        return hit ? root.tr(hit.label) : ""
      }
      foreground: root.foreground
      fontFamily: root.fontFamily
      focusable: false
      onChanged: function(v) {
        var i = options.indexOf(v)
        if (i >= 0) root.setEq(eqRow.row.field, choices[i].value)
      }
    }
    // What it is for, and what it does here at this level.
    Caption { width: parent.width; text: root.tr(eqRow.row.about) }
    Caption { visible: text !== ""; width: parent.width; text: root.tr(eqRow.row.here); color: root.foreground }
  }

  // A file: the one in use, a dialog, and a field for a typed or pasted path.
  component FileField: Column {
    id: fileField
    property string label: ""
    property string current: ""
    property string hint: ""
    property string error: ""
    readonly property alias typing: pathField.activeFocus
    signal picked(string path)
    function use() {
      var p = pathField.text.trim().replace(/^file:\/\//, "").replace(/^~(?=\/)/, Quickshell.env("HOME"))
      if (p === "") return
      picked(p)
      pathField.text = ""
      keys.forceActiveFocus()
    }
    width: parent ? parent.width : 0
    spacing: Style.space(6)

    PlainLabel { visible: fileField.label !== ""; width: parent.width; text: fileField.label }
    PlainLabel { visible: fileField.current !== ""; width: parent.width; text: fileField.current; font.bold: true; elide: Text.ElideMiddle }
    Caption { visible: text !== ""; width: parent.width; text: fileField.hint }
    Row {
      width: parent.width
      spacing: Style.space(8)
      TextField {
        id: pathField
        width: parent.width - (browseButton.visible ? browseButton.width + parent.spacing : 0) - useButton.width - parent.spacing
        placeholderText: strings.t("tune.calPlaceholder")
        foreground: root.foreground
        onAccepted: fileField.use()
        Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
      }
      PlainButton {
        id: useButton
        text: strings.t("tune.use")
        enabled: pathField.text.trim() !== ""
        onClicked: fileField.use()
      }
      PlainButton {
        id: browseButton
        visible: root.canBrowse
        text: strings.t("tune.browse")
        onClicked: root.browse(fileField.label !== "" ? fileField.label : strings.t("tune.target"), function(path) { fileField.picked(path) })
      }
    }
    Caption { visible: text !== ""; width: parent.width; text: fileField.error; color: root.urgent }
  }

  component PlainButton: Button {
    foreground: root.foreground
    bordered: true
  }
  component PlainLabel: Text {
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
  }
  component Caption: PlainLabel {
    color: root.dim
    font.pixelSize: Style.font.caption
    wrapMode: Text.Wrap
  }
  // A profile: a circle for those on the speaker (green and filled: active), its name, a line about it,
  // and what is put in it.
  component ProfileCard: Rectangle {
    id: card
    property bool active: false
    property string place: "speaker"            // speaker | app | pc
    readonly property bool onSpeaker: place === "speaker"
    property string title: ""
    property string detail: ""
    default property alias content: inside.data
    readonly property int pad: Style.space(10)
    height: inside.height + 2 * pad
    radius: Style.space(4)
    color: "transparent"
    border.width: 1
    border.color: active ? root.activeColor : root.selectedFill
    Column {
      id: inside
      x: card.pad
      y: card.pad
      width: card.width - 2 * card.pad
      spacing: Style.space(6)
      Item {
        width: parent.width
        height: name.height
        Rectangle {
          visible: card.onSpeaker
          y: Math.round((firstLine.height - height) / 2)
          width: Style.space(10)
          height: width
          radius: width / 2
          color: card.active ? root.activeColor : "transparent"
          border.width: 1
          border.color: card.active ? root.activeColor : root.dim
        }
        FontMetrics { id: firstLine; font: name.font }
        PlainLabel {
          id: name
          x: card.onSpeaker ? Style.space(18) : 0
          width: parent.width - x - tag.width - Style.space(8)
          text: card.title
          font.bold: card.active
          wrapMode: Text.Wrap
        }
        // Where it is: filled for the speaker, an outline for this PC.
        Rectangle {
          id: tag
          anchors.right: parent.right
          y: Math.round((firstLine.height - height) / 2)
          width: where.width + Style.space(12)
          height: where.height + Style.space(4)
          radius: Style.space(3)
          color: card.onSpeaker ? root.selectedFill : "transparent"
          border.width: 1
          border.color: root.selectedFill
          PlainLabel {
            id: where
            anchors.centerIn: parent
            text: strings.t({ speaker: "profile.tagSpeaker", app: "profile.tagApp", pc: "profile.tagLocal" }[card.place])
            color: card.onSpeaker ? root.foreground : root.dim
            font.pixelSize: Style.font.caption
          }
        }
      }
      Caption { width: parent.width; text: (card.active ? strings.t("profile.active") + " · " : "") + card.detail }
    }
  }
}
