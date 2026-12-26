import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// KEF Now's Settings, in a window of their own: Speaker, General, PC fans, Roon,
// Music Assistant and Log. One for the whole shell (Service.qml makes it).
// It floats by default (hypr/windows.lua); Hyprland's float toggle tiles it.
//
// It shows kef.settingsView and sends events; the field rules are the core's
// (KefCore.validate, ui/limitEdited). Its own state is only what no other
// surface needs: text drafts, open sections, discovery results, flashes.
FloatingWindow {
  id: root

  property var kef: null
  readonly property var sv: kef ? kef.settingsView : null
  readonly property var core: kef ? kef.core : null
  readonly property var ev: kef ? kef.ev : ({})

  // Matched by hypr/windows.lua: keep the two the same.
  title: "KEF Now – Settings"
  implicitWidth: 460
  implicitHeight: 640
  minimumSize: Qt.size(380, 420)
  color: Commons.Color.background
  visible: !!sv && sv.open

  readonly property color foreground: Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color urgent: Commons.Color.urgent
  readonly property string fontFamily: Style.font.family
  readonly property color selectedFill: Style.selectedFillFor(foreground, Commons.Color.accent)
  readonly property color hoverFill: Style.hoverFillFor(foreground, Commons.Color.accent)
  readonly property bool setupNeeded: !!sv && sv.setupNeeded

  // Closed by the compositor (or the window's close button): tell the core.
  onVisibleChanged: {
    if (!visible && sv && sv.open) requestClose()
    if (visible) Qt.callLater(opened)
  }

  function dispatch(event) { if (kef) kef.dispatch(event) }
  function patch(p) { dispatch({ type: ev.UI_SETTINGS_CHANGED, patch: p }) }
  function requestClose() { dispatch({ type: ev.UI_SETTINGS_CLOSE }) }

  function opened() {
    if (discovered.length === 0) discover()
    if (openSections.mass) dispatch({ type: ev.UI_MASS_CHECK })
    focus.take()
  }

  WindowFocus { id: focus; target: root; item: keys }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // A view text: { key, args } (args may be texts too), { text }, or null.
  function tr(x) {
    if (!x) return ""
    if (x.text !== undefined) return String(x.text)
    var s = strings.t(x.key)
    var args = x.args || []
    for (var i = 0; i < args.length; i++) s = s.arg(args[i] !== null && typeof args[i] === "object" ? tr(args[i]) : args[i])
    return s
  }
  function options(list) {
    return (list || []).map(function(o) { return { value: o.value, label: root.tr(o.label) } })
  }

  // Sections that are open; Speaker and General start open. Kept while the shell runs.
  property var openSections: ({ speaker: true, general: true })
  function toggleSection(key) {
    var next = Object.assign({}, openSections)
    next[key] = !next[key]
    openSections = next
    // Opening Music Assistant refreshes its player list and status.
    if (key === "mass" && next[key]) dispatch({ type: ev.UI_MASS_CHECK })
  }

  // ---------------- speaker

  property bool discovering: false
  property var discovered: []
  property string hostError: ""

  function discover() {
    if (discoverProc.running) return
    discovering = true
    discoverProc.running = true
  }

  function useHost(text) {
    var host = core ? core.validate.host(text) : null
    if (!host) { hostError = strings.t("settings.badHost"); return false }
    hostError = ""
    patch({ host: host })
    return true
  }

  // `avahi-browse` resolves AirPlay services and exits (-t); KEF speakers say
  // manufacturer=KEF in their TXT record, like the macOS app's Bonjour search.
  Process {
    id: discoverProc
    command: ["avahi-browse", "-tpr", "_airplay._tcp"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.discovered = root.core ? root.core.Model.parseAvahi(String(text || "").slice(0, 256 * 1024)) : []
    }
    onExited: root.discovering = false
  }

  // ---------------- general

  // A limit switched off keeps its last value, to come back to when switched on.
  property var lastLimits: ({})

  // ---------------- the PC's fans

  readonly property var fans: sv ? sv.fans : null
  readonly property int fanCount: fans ? fans.rows.length : 0
  property bool typingFan: false

  // One fan's row changed; the others are sent as they are.
  function setFan(fan, change) {
    if (!fans || fan.id === "") return
    var chosen = {}
    fans.rows.forEach(function(r) {
      var x = r.id === fan.id ? Object.assign({}, r, change) : r
      if (x.mode !== "keep" || x.name !== "") chosen[r.id] = { name: x.name, mode: x.mode, percent: x.percent }
    })
    patch({ fans: { chosen: chosen } })
  }

  // ---------------- Roon

  property bool roonDiscovering: false
  property string roonFoundAddress: ""
  property string roonError: ""

  function discoverRoon() {
    roonError = ""
    roonDiscovering = true
    roonDiscoverProc.running = true
  }

  function saveRoonAddress(text) {
    var address = core ? core.validate.roonAddress(text) : null
    if (address === null) { roonError = strings.t("roon.badAddress"); return false }
    roonError = ""
    patch({ roon: { address: address } })
    return true
  }

  Process {
    id: roonDiscoverProc
    command: ["python3", "-I", root.sv ? root.sv.roonHelper : "", "--discover"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var found = []
        try { found = JSON.parse(String(text || "[]").slice(0, 65536)) } catch (e) { found = [] }
        var first = Array.isArray(found) && found.length > 0 && found[0] ? found[0] : null
        var address = first && root.core
          ? root.core.validate.roonAddress(String(first.host || "") + (first.port && first.port !== 9330 ? ":" + first.port : ""))
          : null
        root.roonFoundAddress = address || ""
        if (!address) root.roonError = strings.t("roon.notFound")
      }
    }
    onExited: root.roonDiscovering = false
  }

  // ---------------- Music Assistant

  property bool massDiscovering: false
  property string massError: ""
  property bool massSaved: false
  // Set by "Find"; the address field picks it up.
  property string massFoundUrl: ""
  Timer { id: massSavedTimer; interval: 2000; onTriggered: root.massSaved = false }

  // true means saved (the fields then clear).
  function saveMass(urlText, tokenText) {
    var url = core ? core.validate.massUrl(String(urlText || "").trim() !== "" ? urlText : sv.mass.url) : null
    if (url === null) { massError = strings.t("mass.badUrl"); return false }
    massError = ""
    patch({ mass: { url: url } })
    if (String(tokenText || "").trim() !== "") dispatch({ type: ev.UI_MASS_TOKEN_SET, token: String(tokenText) })
    // A token alone does nothing: say so rather than show "Not set up".
    if (url === "") massError = strings.t("mass.needUrl")
    massSaved = true
    massSavedTimer.restart()
    return true
  }

  Process {
    id: massDiscoverProc
    command: ["avahi-browse", "-tpr", "_mass._tcp"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var found = root.core ? root.core.Model.parseMassAvahi(String(text || "").slice(0, 256 * 1024)) : []
        root.massFoundUrl = found.length > 0 ? found[0].url : ""
        if (found.length === 0) root.massError = strings.t("mass.notFound")
      }
    }
    onExited: root.massDiscovering = false
  }

  // ---------------- log

  property bool logCopied: false
  Timer { id: logCopiedTimer; interval: 2000; onTriggered: root.logCopied = false }

  // ------------------------------------------------------------ layout

  FocusScope {
    anchors.fill: parent
    focus: true

    PanelKeyCatcher {
      id: keys
      anchors.fill: parent
      blocked: root.typingFan || hostField.activeFocus || massUrlField.activeFocus || massTokenField.activeFocus
        || roonAddressField.activeFocus || roonZoneDropdown.popupOpen || mediaZoneDropdown.popupOpen
        || massPlayerDropdown.popupOpen
      onCloseRequested: root.requestClose()

      ScrollView {
        id: scroll
        anchors.fill: parent
        anchors.margins: Style.space(18)
        clip: true
        ScrollBar.horizontal.policy: ScrollBar.AlwaysOff

        Column {
          id: page
          width: scroll.availableWidth
          spacing: Style.space(10)

          // ---------------- header

          Column {
            width: parent.width
            spacing: Style.space(2)
            bottomPadding: Style.space(6)
            PlainLabel {
              width: parent.width
              text: strings.t("settings.title")
              font.pixelSize: Style.font.subtitle
              font.bold: true
            }
            PlainLabel {
              width: parent.width
              visible: text !== ""
              text: root.sv ? (root.sv.deviceName !== "" ? root.sv.deviceName : root.sv.host) : ""
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          // ---------------- speaker

          SettingsSection {
            key: "speaker"
            title: strings.t("settings.speaker")
            // Setting up a speaker needs this open.
            forceOpen: root.setupNeeded

            PlainLabel {
              width: parent.width
              visible: root.setupNeeded
              wrapMode: Text.Wrap
              text: strings.t("setup.body")
              color: root.dim
            }

            Repeater {
              model: root.discovered

              BorderSurface {
                id: speakerRow
                required property var modelData
                readonly property bool current: !!root.sv && root.sv.host === modelData.host
                width: page.width
                height: speakerInner.implicitHeight + Style.space(12)
                radius: Style.spacing.labelGap
                color: current ? root.selectedFill : (rowMouse.containsMouse ? root.hoverFill : "transparent")
                borderSpec: current ? Border.controlSpec("normal", root.foreground, Commons.Color.accent) : Border.none()

                Row {
                  id: speakerInner
                  anchors.verticalCenter: parent.verticalCenter
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  spacing: Style.space(8)
                  PlainLabel {
                    anchors.verticalCenter: parent.verticalCenter
                    text: "\u{F04C3}"
                    font.pixelSize: Style.font.icon
                  }
                  Column {
                    width: parent.width - Style.space(48)
                    PlainLabel { width: parent.width; text: speakerRow.modelData.name; wrapMode: Text.Wrap; font.bold: speakerRow.current }
                    PlainLabel {
                      width: parent.width
                      text: speakerRow.modelData.model + " · " + speakerRow.modelData.host
                      color: root.dim
                      font.pixelSize: Style.font.caption
                      wrapMode: Text.Wrap
                    }
                  }
                  PlainLabel {
                    anchors.verticalCenter: parent.verticalCenter
                    visible: speakerRow.current
                    text: "\u{F012C}"
                  }
                }

                MouseArea {
                  id: rowMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.useHost(speakerRow.modelData.host)
                }
              }
            }

            // Address, Search and Use on one row.
            Row {
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: hostField
                width: parent.width - searchButton.width - useButton.width - parent.spacing * 2
                placeholderText: root.sv && root.sv.host !== "" ? root.sv.host : strings.t("settings.hostPlaceholder")
                foreground: root.foreground
                onAccepted: if (root.useHost(text)) text = ""
                Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
              }
              Button {
                id: searchButton
                text: root.discovering ? strings.t("discovery.searchingShort") : strings.t("discovery.search")
                iconText: "\u{F0349}"
                foreground: root.foreground
                bordered: true
                enabled: !root.discovering
                onClicked: root.discover()
              }
              Button {
                id: useButton
                text: strings.t("settings.use")
                foreground: root.foreground
                bordered: true
                enabled: hostField.text.trim() !== ""
                onClicked: if (root.useHost(hostField.text)) hostField.text = ""
              }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              color: root.dim
              font.pixelSize: Style.font.caption
              text: root.discovering ? strings.t("discovery.searching")
                : (root.discovered.length === 0 ? strings.t("discovery.none") : "")
              visible: text !== ""
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              visible: root.hostError !== ""
              text: root.hostError
              color: root.urgent
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded }

          // ---------------- general

          SettingsSection {
            key: "general"
            title: strings.t("settings.general")
            visible: !root.setupNeeded

            SwitchRow {
              label: strings.t("settings.barCover")
              hint: strings.t("settings.barCoverHint")
              checked: !root.sv || root.sv.barCover
              onToggled: root.patch({ barCover: !root.sv.barCover })
            }

            SwitchRow {
              label: strings.t("settings.cliamp")
              hint: strings.t("settings.cliampHint")
              checked: !root.sv || root.sv.cliamp
              onToggled: root.patch({ cliamp: !root.sv.cliamp })
            }

            PlainLabel { width: parent.width; text: strings.t("settings.step") }

            ButtonGroup {
              width: parent.width
              options: ["1", "2", "3", "5", "10"]
              value: root.sv ? String(root.sv.volumeStep) : "2"
              foreground: root.foreground
              fontFamily: root.fontFamily
              focusable: false
              onChanged: function(v) { root.patch({ volumeStep: parseInt(v, 10) }) }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.stepHint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            PlainLabel { width: parent.width; text: strings.t("settings.limits") }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.limitsHint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Repeater {
              model: ["min", "max"]

              Item {
                id: limitRow
                required property string modelData
                readonly property var limits: root.sv ? root.sv.limits : null
                readonly property int current: limits ? limits[modelData] : -1
                readonly property var range: limits ? limits[modelData + "Range"] : ({ from: 0, to: 100 })
                readonly property bool on: current >= 0
                width: parent.width
                implicitHeight: Math.max(limitLabel.implicitHeight, limitField.implicitHeight, limitSwitch.implicitHeight)

                function edit(v) {
                  if (v >= 0) root.lastLimits[modelData] = v
                  root.dispatch({ type: root.ev.UI_LIMIT_EDITED, which: modelData, value: v })
                }

                PlainLabel {
                  id: limitLabel
                  anchors.left: parent.left
                  anchors.right: limitField.left
                  anchors.rightMargin: Style.space(10)
                  anchors.verticalCenter: parent.verticalCenter
                  text: strings.t(limitRow.modelData === "min" ? "settings.limitMin" : "settings.limitMax")
                  wrapMode: Text.Wrap
                }

                NumberField {
                  id: limitField
                  fieldWidth: Style.space(96)
                  anchors.right: limitSwitch.left
                  anchors.rightMargin: Style.space(10)
                  anchors.verticalCenter: parent.verticalCenter
                  enabled: limitRow.on
                  opacity: enabled ? 1 : 0.4
                  from: limitRow.range.from
                  to: limitRow.range.to
                  value: limitRow.on ? limitRow.current : (root.lastLimits[limitRow.modelData] !== undefined
                    ? root.lastLimits[limitRow.modelData] : (limitRow.modelData === "min" ? limitRow.range.from : limitRow.range.to))
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  onModified: function(v) { limitRow.edit(v) }
                }

                ToggleSwitch {
                  id: limitSwitch
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  checked: limitRow.on
                  foreground: root.foreground
                  onToggled: limitRow.edit(limitRow.on ? -1 : limitField.value)
                }
              }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.keys")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded }

          // ---------------- the PC's fans

          SettingsSection {
            key: "fans"
            title: strings.t("fans.title")
            visible: !root.setupNeeded && !!root.fans && root.fans.shown

            SwitchRow {
              label: strings.t("fans.quiet")
              hint: strings.t("fans.quietHint")
              checked: !!root.fans && root.fans.quiet
              onToggled: root.patch({ fans: { quiet: !root.fans.quiet } })
            }

            PlainLabel {
              width: parent.width
              visible: text !== ""
              wrapMode: Text.Wrap
              text: root.fans ? root.tr(root.fans.helperText) : ""
              color: root.urgent
              font.pixelSize: Style.font.caption
            }

            PlainLabel {
              width: parent.width
              visible: !!root.fans && root.fans.quiet
              wrapMode: Text.Wrap
              text: strings.t("fans.notice")
              font.pixelSize: Style.font.caption
            }

            PlainLabel {
              width: parent.width
              visible: root.fanCount > 0
              wrapMode: Text.Wrap
              text: strings.t("fans.pump")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            // By number, so that a new speed does not make the rows (and a name being typed) anew.
            Repeater {
              model: root.fanCount

              Column {
                id: fanRow
                required property int index
                readonly property var fan: root.fans && root.fans.rows[index] ? root.fans.rows[index]
                  : ({ id: "", label: null, speed: null, name: "", mode: "keep", percent: 30 })
                width: parent.width
                spacing: Style.space(6)
                opacity: root.fans && root.fans.quiet ? 1 : 0.6

                Item {
                  width: parent.width
                  implicitHeight: Math.max(fanLabel.implicitHeight, fanName.implicitHeight)
                  Column {
                    id: fanLabel
                    anchors.verticalCenter: parent.verticalCenter
                    width: Style.space(130)
                    PlainLabel { width: parent.width; text: root.tr(fanRow.fan.label); wrapMode: Text.Wrap }
                    PlainLabel { width: parent.width; text: root.tr(fanRow.fan.speed); color: root.dim; font.pixelSize: Style.font.caption }
                  }
                  TextField {
                    id: fanName
                    anchors.left: fanLabel.right
                    anchors.leftMargin: Style.space(10)
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    placeholderText: strings.t("fans.name")
                    foreground: root.foreground
                    function save() { if (text !== fanRow.fan.name) root.setFan(fanRow.fan, { name: text.trim() }) }
                    Component.onCompleted: text = fanRow.fan.name
                    onActiveFocusChanged: { root.typingFan = activeFocus; if (!activeFocus) save() }
                    onAccepted: keys.forceActiveFocus()
                    Keys.onEscapePressed: { text = fanRow.fan.name; keys.forceActiveFocus() }
                  }
                }

                ButtonGroup {
                  width: parent.width
                  options: [{ value: "keep", label: strings.t("fans.keep") }, { value: "min", label: strings.t("fans.min") }, { value: "off", label: strings.t("fans.off") }]
                  value: fanRow.fan.mode
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  focusable: false
                  onChanged: function(v) { root.setFan(fanRow.fan, { mode: v }) }
                }

                // Its place stays when it does not apply.
                Item {
                  width: parent.width
                  implicitHeight: fanPercent.implicitHeight
                  opacity: fanRow.fan.mode === "min" ? 1 : 0.4
                  PlainLabel { anchors.verticalCenter: parent.verticalCenter; text: strings.t("fans.percent") }
                  NumberField {
                    id: fanPercent
                    fieldWidth: Style.space(96)
                    anchors.right: parent.right
                    enabled: fanRow.fan.mode === "min"
                    from: 1
                    to: 100
                    value: fanRow.fan.percent
                    foreground: root.foreground
                    fontFamily: root.fontFamily
                    onModified: function(v) { root.setFan(fanRow.fan, { percent: v }) }
                  }
                }
              }
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded && !!root.fans && root.fans.shown }

          // ---------------- Roon

          SettingsSection {
            key: "roon"
            title: strings.t("roon.title")
            visible: !root.setupNeeded

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("roon.hint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            SwitchRow {
              label: strings.t("roon.use")
              checked: !!root.sv && root.sv.roon.enabled
              onToggled: root.patch({ roon: { enabled: !root.sv.roon.enabled } })
            }

            PlainLabel {
              visible: !!root.sv && root.sv.roon.enabled
              width: parent.width
              text: strings.t("roon.addressLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            // Core address, Find and Save on one row. Empty = discovery.
            Row {
              visible: !!root.sv && root.sv.roon.enabled
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: roonAddressField
                width: parent.width - roonFindButton.width - roonSaveButton.width - parent.spacing * 2
                placeholderText: root.sv && root.sv.roon.address !== "" ? root.sv.roon.address : strings.t("roon.addressPlaceholder")
                foreground: root.foreground
                onAccepted: roonSaveButton.save()
                Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
                Connections {
                  target: root
                  function onRoonFoundAddressChanged() { if (root.roonFoundAddress !== "") roonAddressField.text = root.roonFoundAddress }
                }
              }
              Button {
                id: roonFindButton
                text: root.roonDiscovering ? strings.t("discovery.searchingShort") : strings.t("mass.find")
                iconText: "\u{F0349}"
                foreground: root.foreground
                bordered: true
                enabled: !root.roonDiscovering
                onClicked: root.discoverRoon()
              }
              Button {
                id: roonSaveButton
                function save() { if (root.saveRoonAddress(roonAddressField.text)) roonAddressField.text = "" }
                text: strings.t("mass.save")
                foreground: root.foreground
                bordered: true
                enabled: roonAddressField.text.trim() !== "" || (!!root.sv && root.sv.roon.address !== "")
                onClicked: save()
              }
            }

            // Roon and Music Assistant share one layout: description, connection
            // inputs, connection status, then the picker that needs the connection.
            PlainLabel {
              visible: !!root.sv && root.sv.roon.enabled
              width: parent.width
              wrapMode: Text.Wrap
              text: root.roonError !== "" ? root.roonError : (root.sv ? root.tr(root.sv.roon.statusText) : "")
              color: root.roonError !== "" || (root.sv && root.sv.roon.problem) ? root.urgent : root.dim
              font.pixelSize: Style.font.caption
            }

            Dropdown {
              id: roonZoneDropdown
              visible: !!root.sv && root.sv.roon.ready
              width: parent.width
              label: strings.t("roon.zone")
              options: root.sv ? root.options(root.sv.roon.zoneOptions) : []
              foreground: root.foreground
              fontFamily: root.fontFamily
              onChanged: function(v) { root.patch({ roon: { zone: String(v || "") } }) }
              onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
              Binding {
                target: roonZoneDropdown
                property: "value"
                value: root.sv ? root.sv.roon.zone : ""
              }
            }

            // For bin/roon-mpris, which reads it from settings.json. Only there
            // while its service is installed.
            Dropdown {
              id: mediaZoneDropdown
              visible: !!root.sv && root.sv.roon.mediaZoneShown
              width: parent.width
              label: strings.t("roon.mediaZone")
              options: root.sv ? root.options(root.sv.roon.mediaZoneOptions) : []
              foreground: root.foreground
              fontFamily: root.fontFamily
              onChanged: function(v) { root.patch({ roon: { mediaZone: String(v || "") } }) }
              onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
              Binding {
                target: mediaZoneDropdown
                property: "value"
                value: root.sv ? root.sv.roon.mediaZone : ""
              }
            }

            PlainLabel {
              visible: !!root.sv && root.sv.roon.mediaZoneShown
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("roon.mediaZoneHint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded }

          // ---------------- Music Assistant

          SettingsSection {
            key: "mass"
            title: strings.t("mass.title")
            visible: !root.setupNeeded

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("mass.hint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            PlainLabel {
              width: parent.width
              text: strings.t("mass.addressLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Row {
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: massUrlField
                width: parent.width - massFindButton.width - parent.spacing
                placeholderText: root.sv && root.sv.mass.url !== "" ? root.sv.mass.url : "http://homeassistant.local:8095"
                foreground: root.foreground
                onAccepted: massSaveButton.save()
                Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
                Connections {
                  target: root
                  function onMassFoundUrlChanged() { if (root.massFoundUrl !== "") massUrlField.text = root.massFoundUrl }
                }
              }
              Button {
                id: massFindButton
                text: root.massDiscovering ? strings.t("discovery.searchingShort") : strings.t("mass.find")
                iconText: "\u{F0349}"
                foreground: root.foreground
                bordered: true
                enabled: !root.massDiscovering
                onClicked: { root.massError = ""; root.massDiscovering = true; massDiscoverProc.running = true }
              }
            }

            PlainLabel {
              width: parent.width
              text: strings.t("mass.tokenLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Row {
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: massTokenField
                width: parent.width - massSaveButton.width - parent.spacing
                password: true
                placeholderText: root.sv && root.sv.mass.tokenSet ? strings.t("mass.tokenSet") : strings.t("mass.tokenPlaceholder")
                foreground: root.foreground
                onAccepted: massSaveButton.save()
                Keys.onEscapePressed: { text = ""; keys.forceActiveFocus() }
              }
              Button {
                id: massSaveButton
                function save() {
                  if (root.saveMass(massUrlField.text, massTokenField.text)) { massUrlField.text = ""; massTokenField.text = "" }
                }
                text: root.massSaved ? strings.t("mass.saved") : strings.t("mass.save")
                foreground: root.foreground
                bordered: true
                enabled: massUrlField.text.trim() !== "" || massTokenField.text.trim() !== ""
                onClicked: save()
              }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: root.massError !== "" ? root.massError : (root.sv ? root.tr(root.sv.mass.statusText) : "")
              color: root.massError !== "" || (root.sv && root.sv.mass.problem) ? root.urgent : root.dim
              font.pixelSize: Style.font.caption
            }

            Dropdown {
              id: massPlayerDropdown
              visible: !!root.sv && root.sv.mass.configured
              width: parent.width
              label: strings.t("mass.player")
              options: root.sv ? root.options(root.sv.mass.options) : []
              foreground: root.foreground
              fontFamily: root.fontFamily
              onChanged: function(v) { root.patch({ mass: { player: String(v || "") } }) }
              onPopupOpenChanged: if (!popupOpen) keys.forceActiveFocus()
              // Picking assigns `value` directly; keep it following the saved choice.
              Binding {
                target: massPlayerDropdown
                property: "value"
                value: root.sv ? root.sv.mass.player : ""
              }
            }

            Button {
              visible: !!root.sv && root.sv.mass.anySet
              text: strings.t("mass.remove")
              foreground: root.foreground
              bordered: true
              onClicked: {
                root.patch({ mass: { url: "" } })
                root.dispatch({ type: root.ev.UI_MASS_TOKEN_SET, token: "" })
                root.massError = ""
              }
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground }

          // ---------------- log: shown during setup too, when it helps most.

          SettingsSection {
            key: "log"
            title: strings.t("settings.log")

            Row {
              spacing: Style.space(8)
              Button {
                text: strings.t("settings.logOpen")
                iconText: "\u{F0219}"  // md-file_document
                foreground: root.foreground
                bordered: true
                onClicked: root.dispatch({ type: root.ev.UI_OPEN_LOG })
              }
              Button {
                text: root.logCopied ? strings.t("settings.logCopied") : strings.t("settings.logCopy")
                iconText: root.logCopied ? "\u{F012C}" : "\u{F018F}"  // md-check / md-content_copy
                foreground: root.foreground
                bordered: true
                onClicked: { root.dispatch({ type: root.ev.UI_COPY_LOG }); root.logCopied = true; logCopiedTimer.restart() }
              }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.logHint").arg(root.sv ? root.sv.logPath : "")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }
        }
      }
    }
  }

  // A label (and an optional hint under it) with a switch on the right.
  component SwitchRow: Item {
    id: row
    property string label: ""
    property string hint: ""
    property bool checked: false
    signal toggled()
    width: parent ? parent.width : 0
    implicitHeight: Math.max(rowText.implicitHeight, rowSwitch.implicitHeight)

    Column {
      id: rowText
      anchors.left: parent.left
      anchors.right: rowSwitch.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(2)
      PlainLabel { width: parent.width; text: row.label; wrapMode: Text.Wrap }
      PlainLabel {
        width: parent.width
        visible: row.hint !== ""
        wrapMode: Text.Wrap
        text: row.hint
        color: root.dim
        font.pixelSize: Style.font.caption
      }
    }

    ToggleSwitch {
      id: rowSwitch
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      checked: row.checked
      foreground: root.foreground
      onToggled: row.toggled()
    }
  }

  // A section: a header that opens and closes it, then its rows.
  component SettingsSection: Column {
    id: section
    property string key: ""
    property string title: ""
    property bool forceOpen: false
    readonly property bool expanded: forceOpen || root.openSections[key] === true
    default property alias rows: sectionBody.data
    width: parent ? parent.width : 0
    spacing: Style.space(10)

    Item {
      width: parent.width
      implicitHeight: sectionHeader.implicitHeight + Style.space(6)

      Row {
        id: sectionHeader
        anchors.verticalCenter: parent.verticalCenter
        spacing: Style.space(6)
        Text {
          anchors.verticalCenter: parent.verticalCenter
          textFormat: Text.PlainText
          text: section.expanded ? "\u{F0140}" : (Commons.I18n.rightToLeft ? "\u{F0141}" : "\u{F0142}")  // md-chevron_down / left / right
          color: Qt.darker(root.foreground, 1.4)
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
        }
        PanelSectionHeader {
          anchors.verticalCenter: parent.verticalCenter
          text: section.title
          foreground: root.foreground
          fontFamily: root.fontFamily
        }
      }

      MouseArea {
        anchors.fill: parent
        enabled: !section.forceOpen
        cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
        onClicked: root.toggleSection(section.key)
      }
    }

    Column {
      id: sectionBody
      visible: section.expanded
      width: parent.width
      spacing: Style.space(10)
    }
  }

  component PlainLabel: Text {
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
  }
}
