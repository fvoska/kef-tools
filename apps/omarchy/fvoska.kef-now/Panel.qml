import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import Quickshell.Widgets
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Bar icon plus the floating card that opens from it: what the speaker is
// playing, transport, volume and mute, power, and the inputs. A second page
// picks the speaker and the volume key step. All state lives in Service.qml,
// shared by every monitor's bar.
Panel {
  id: root
  moduleName: "fvoska.kef-now"
  ipcTarget: "fvoska.kef-now"

  readonly property var kef: bar && bar.shell && typeof bar.shell.serviceFor === "function"
    ? bar.shell.serviceFor("fvoska.kef-now") : null
  readonly property bool hasService: kef !== null && kef !== undefined

  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color urgent: bar ? bar.urgent : Commons.Color.urgent
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property color selectedFill: Style.selectedFillFor(foreground, Commons.Color.accent)
  readonly property color hoverFill: Style.hoverFillFor(foreground, Commons.Color.accent)

  readonly property bool live: hasService && kef.connected
  readonly property bool setupNeeded: hasService && kef.settingsLoaded && kef.host === ""
  readonly property var np: hasService ? kef.nowPlaying : Model.emptyNowPlaying()
  // Pause, not stop: cliamp, a stream with controls of its own, or one whose
  // sender (Roon, Music Assistant) pauses and resumes it. Bare AirPlay can
  // only be stopped here and resumed at its source.
  // Limits switched off keep their last value, to come back to when switched on.
  property var lastLimits: ({})
  readonly property bool pausable: hasService && (fromCliamp || !!np.controls || kef.sender !== "")
  // What the card shows: the speaker's own, or cliamp's while it feeds a wired input.
  readonly property var pb: hasService ? kef.playback
    : ({ origin: "kef", title: "", artist: "", album: "", coverUrl: "", durationMs: 0, playing: false,
         transport: Model.transport(null), canSeek: false })
  readonly property bool fromCliamp: hasService && kef.fromCliamp
  // A wired input with nothing better to show: the input's glyph, no transport.
  readonly property bool showsInputTile: hasService && kef.isPhysicalInput && !fromCliamp
  // The bar icon's cover: only while playing, and only once the image has loaded,
  // so the speaker glyph stays until then (as the macOS menu bar does).
  readonly property string barCoverUrl: hasService && kef.barCoverEnabled && live && !kef.standby
    && pb.playing && !showsInputTile ? String(pb.coverUrl || "") : ""
  readonly property bool barCoverShown: barCoverUrl !== "" && barCover.status === Image.Ready
  // A failed load used to leave the speaker glyph until the next track: the same
  // URL was never asked for again. Try again after 1, 2 and 4 s; a changed
  // fragment makes the image load again (the request itself has no fragment).
  property int barCoverTry: 0
  readonly property var barCoverRetryDelays: [1000, 2000, 4000]
  readonly property string barCoverSource: barCoverUrl === "" ? ""
    : barCoverUrl + (barCoverTry > 0 ? "#try" + barCoverTry : "")
  onBarCoverUrlChanged: { barCoverTry = 0; barCoverRetry.stop() }
  function barCoverFailed() {
    var last = barCoverTry >= barCoverRetryDelays.length
    if (hasService) kef.log(last ? "warn" : "info", "bar cover, try " + (barCoverTry + 1) + " of "
      + (barCoverRetryDelays.length + 1) + " failed" + (last ? "; giving up until the cover changes" : ""))
    if (last) return
    barCoverRetry.interval = barCoverRetryDelays[barCoverTry]
    barCoverRetry.restart()
  }
  Timer { id: barCoverRetry; repeat: false; onTriggered: root.barCoverTry++ }

  // "player" or "settings"
  property string page: "player"
  property bool logCopied: false
  // Settings sections that are open; Speaker and General start open. Kept while the shell runs.
  property var openSections: ({ speaker: true, general: true })
  function toggleSection(key) {
    var next = Object.assign({}, openSections)
    next[key] = !next[key]
    openSections = next
    // Opening Music Assistant refreshes its player list and status.
    if (key === "mass" && next[key] && hasService) kef.massCheck()
  }
  onPageChanged: if (page === "settings" && openSections.mass && hasService) kef.massCheck()

  // ---------------- Roon
  property bool roonDiscovering: false
  property string roonFoundAddress: ""
  property string roonError: ""

  function discoverRoon() {
    roonError = ""
    roonDiscovering = true
    roonDiscoverProc.running = true
  }

  Process {
    id: roonDiscoverProc
    command: ["python3", "-I", root.hasService ? root.kef.roonHelper : "", "--discover"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var found = []
        try { found = JSON.parse(String(text || "[]").slice(0, 65536)) } catch (e) { found = [] }
        root.roonFoundAddress = ""
        if (Array.isArray(found) && found.length > 0 && found[0] && Model.isRoonAddress(found[0].host))
          root.roonFoundAddress = found[0].host + (found[0].port && found[0].port !== 9330 ? ":" + found[0].port : "")
        else root.roonError = strings.t("roon.notFound")
      }
    }
    onExited: root.roonDiscovering = false
  }

  function roonStatusText() {
    if (!hasService) return ""
    switch (kef.roonStatus) {
    case "starting": return strings.t("roon.starting")
    case "searching": return strings.t("roon.searching")
    case "connecting": return strings.t("roon.connecting").arg(kef.roonDetail)
    case "awaiting": return strings.t("roon.awaiting").arg(kef.roonCoreName)
    case "connected":
      return kef.roonZone ? strings.t("roon.connectedZone").arg(kef.roonCoreName).arg(kef.roonZone.name)
        : (kef.roonZoneId !== "" ? strings.t("roon.zoneGone") : strings.t("roon.noZone").arg(kef.roonCoreName).arg(kef.deviceName))
    case "disconnected": return strings.t("roon.disconnected").arg(kef.roonDetail)
    case "failed": return strings.t("roon.failed").arg(kef.roonDetail)
    }
    return ""
  }

  readonly property var roonOptions: {
    if (!hasService) return []
    var auto = kef.roonZoneId === "" && kef.roonZone ? strings.t("roon.autoNamed").arg(kef.roonZone.name) : strings.t("roon.auto")
    var out = [{ value: "", label: auto }]
    var known = false
    kef.roonZones.forEach(function(z) {
      if (z.id === kef.roonZoneId) known = true
      out.push({ value: z.id, label: z.name })
    })
    if (kef.roonZoneId !== "" && !known) out.push({ value: kef.roonZoneId, label: strings.t("roon.goneZone") })
    return out
  }

  // Music Assistant players for the dropdown: automatic first, then MA's players.
  readonly property var massOptions: {
    if (!hasService) return []
    var auto = kef.massPlayerId === "" && kef.massPlayerName !== ""
      ? strings.t("mass.autoNamed").arg(kef.massPlayerName) : strings.t("mass.auto")
    var out = [{ value: "", label: auto }]
    var known = false
    kef.massPlayers.forEach(function(p) {
      if (p.id === kef.massPlayerId) known = true
      out.push({ value: p.id, label: p.matches ? strings.t("mass.thisSpeaker").arg(p.name) : p.name })
    })
    if (kef.massPlayerId !== "" && !known) out.push({ value: kef.massPlayerId, label: strings.t("mass.gonePlayer") })
    return out
  }
  // Room under the header: the card's limit, less its padding, the header and the gap.
  readonly property real bodyMaxHeight: Math.max(Style.space(120),
    Math.min(Style.space(620), panel.availableCardHeight > 0 ? panel.availableCardHeight : Style.space(620))
      - panel.verticalContentInset - (panel.loadedContent ? panel.loadedContent.heroHeight : 0) - Style.space(12))
  property bool massDiscovering: false
  property string massError: ""
  property bool massSaved: false
  Timer { id: massSavedTimer; interval: 2000; onTriggered: root.massSaved = false }

  function massStatusText() {
    if (!hasService) return ""
    if (kef.massUrl === "" || kef.massToken === "") return strings.t("mass.off")
    switch (kef.massStatus) {
    case "checking": return strings.t("mass.checking")
    case "ok": return strings.t("mass.ok").arg(kef.massPlayerName)
    case "noPlayer": return strings.t("mass.noPlayer")
    case "chosenGone": return strings.t("mass.chosenGone")
    case "keyring": return strings.t("mass.keyring")
    case "auth": return strings.t("mass.auth")
    case "haToken": return strings.t("mass.haToken")
    case "unreachable": return strings.t("mass.unreachable")
    }
    return ""
  }

  // The fields live in the card's lazily loaded content, out of reach from
  // here, so they pass their text in; true means saved (the fields then clear).
  function saveMass(urlText, tokenText) {
    var url = String(urlText || "").trim() !== "" ? urlText : kef.massUrl
    if (!kef.setMassUrl(url)) { massError = strings.t("mass.badUrl"); return false }
    massError = ""
    if (String(tokenText || "").trim() !== "") kef.setMassToken(tokenText)
    // A token alone does nothing: say so rather than show "Not set up".
    if (kef.massUrl === "") massError = strings.t("mass.needUrl")
    massSaved = true
    massSavedTimer.restart()
    return true
  }
  // Set by "Find"; the address field picks it up.
  property string massFoundUrl: ""

  Process {
    id: massDiscoverProc
    command: ["avahi-browse", "-tpr", "_mass._tcp"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var found = Model.parseMassAvahi(String(text || "").slice(0, 256 * 1024))
        root.massFoundUrl = ""
        if (found.length > 0) root.massFoundUrl = found[0].url
        else root.massError = strings.t("mass.notFound")
      }
    }
    onExited: root.massDiscovering = false
  }
  Timer { id: logCopiedTimer; interval: 2000; onTriggered: root.logCopied = false }

  property bool countsDown: false
  property bool discovering: false
  property var discovered: []
  property string hostDraft: ""
  property string hostError: ""

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  function headlineText() {
    if (!hasService) return "KEF Now"
    if (fromCliamp || pb.fromSender) return pb.title
    var h = Model.headline(np, kef.source, kef.networkMedium)
    if (h.key === "headline.input") return strings.t("headline.input").arg(sourceLabel(kef.source))
    if (h.key === "headline.nothing") return strings.t("headline.nothing")
    return h.arg
  }

  function sourceLabel(raw) {
    var kind = Model.sourceKind(raw)
    if (kind === "network") return strings.t("medium." + (kef ? kef.networkMedium : "unknown"))
    if (kind === "unknown") return String(raw)
    return strings.t("source." + kind)
  }

  function sourceLine() {
    if (!hasService) return ""
    if (fromCliamp) return ["cliamp", kef.cliampStation, sourceLabel(kef.source)].filter(function(p) { return p !== "" }).join(" · ")
    if (kef.isPhysicalInput) return kef.playing ? strings.t("input.receiving") : strings.t("input.idle")
    var parts = []
    if (kef.sender) parts.push(strings.t("sender." + kef.sender))
    if (np.serviceName) parts.push(np.serviceName)
    parts.push(sourceLabel(kef.source))
    return parts.join(" · ")
  }

  function statusText() {
    if (!hasService) return strings.t("status.noService")
    switch (kef.connection) {
    case "idle": return strings.t("status.noSpeaker")
    case "connecting": return strings.t("status.connecting")
    case "reconnecting": return strings.t("status.reconnecting")
    }
    if (kef.standby) return strings.t("status.standby")
    return strings.t("status.connected").arg(sourceLabel(kef.source))
  }

  function open() {
    page = setupNeeded ? "settings" : "player"
    controller.show()
    if (page === "settings" && discovered.length === 0) discover()
  }

  function discover() {
    if (discoverProc.running) return
    discovering = true
    discoverProc.running = true
  }

  function useHost(h) {
    var value = String(h || "").trim()
    if (!Model.isValidHost(value)) { hostError = strings.t("settings.badHost"); return }
    hostError = ""
    if (kef.setHost(value)) page = "player"
  }

  // `avahi-browse` resolves AirPlay services and exits (-t); KEF speakers say
  // manufacturer=KEF in their TXT record, like the macOS app's Bonjour search.
  Process {
    id: discoverProc
    command: ["avahi-browse", "-tpr", "_airplay._tcp"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.discovered = Model.parseAvahi(String(text || "").slice(0, 256 * 1024))
    }
    onExited: root.discovering = false
  }

  // ------------------------------------------------------------ bar icon

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    // The KEF Now mark; drawn transparent, not removed, under the cover so the
    // button keeps its size.
    iconComponent: Component {
      SpeakerIcon {
        unit: Style.bar.iconCanvas / 18
        foreground: root.barCoverShown ? "transparent" : button.foreground
      }
    }
    opacity: root.live && !root.kef.standby ? 1 : 0.55

    ClippingRectangle {
      anchors.centerIn: parent
      width: Style.bar.iconCanvas
      height: width
      radius: Style.space(3)
      color: "transparent"
      visible: root.barCoverShown

      SizedImage {
        id: barCover
        anchors.fill: parent
        crop: true
        cache: false
        url: root.barCoverSource
        onStatusChanged: if (status === Image.Error && root.barCoverUrl !== "") root.barCoverFailed()
      }
    }
    tooltipText: ""
    onPressed: function(b) {
      if (b === Qt.MiddleButton) { if (root.live) root.kef.toggleMute() }
      else if (b === Qt.RightButton) { if (root.live) root.kef.playPause() }
      else root.toggle()
    }
    onWheelMoved: function(delta) {
      if (!root.live || delta === 0) return
      root.kef.stepVolume(delta > 0 ? "up" : "down")
    }
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // ------------------------------------------------------------ card

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: panel.loadedContent
    // A fixed width, so the card doesn't jump between tracks; long lines wrap instead.
    contentWidth: panel.fittedContentWidth(Style.space(360))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight, Style.space(620))

    content: PanelKeyCatcher {
      id: keys
      anchors.fill: parent
      implicitHeight: column.implicitHeight
      readonly property real heroHeight: hero.height
      blocked: hostField.activeFocus || massUrlField.activeFocus || massTokenField.activeFocus || roonAddressField.activeFocus
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onMoveRequested: function(dx, dy) {
        if (!root.live || root.page !== "player") return
        if (dx !== 0) root.kef.stepVolume(dx > 0 ? "up" : "down")
        else if (dy !== 0) root.kef.stepVolume(dy < 0 ? "up" : "down")
      }
      onActivateRequested: if (root.live && root.page === "player") root.kef.playPause()
      onTextKey: function(t) {
        if (!root.hasService) return
        var k = String(t).toLowerCase()
        if (k === "s") { root.page = root.page === "settings" ? "player" : "settings"; if (root.page === "settings" && root.discovered.length === 0) root.discover() }
        if (!root.live) return
        if (k === "m") root.kef.toggleMute()
        else if (k === "n") root.kef.next()
        else if (k === "p") root.kef.previous()
        else if (k === " ") root.kef.playPause()
      }

      Column {
        id: column
        width: parent.width
        spacing: Style.space(12)

        // ---------------- header

        PanelHero {
          id: hero
          width: parent.width
          title: root.hasService && root.kef.deviceName !== "" ? root.kef.deviceName : "KEF Now"
          meta: root.statusText()
          foreground: root.foreground
          fontFamily: root.fontFamily
          iconOpacity: root.live && !root.kef.standby ? 1.0 : 0.5
          iconComponent: Component {
            Item {
              implicitWidth: Style.heroIconSlot
              implicitHeight: Style.heroIconSlot
              // The speaker's LED takes the colour of the active input, amber in standby.
              SpeakerIcon {
                anchors.centerIn: parent
                unit: Style.heroIconSlot / 18
                foreground: root.foreground
                ledColor: root.live && root.kef.ledColor !== "" ? root.kef.ledColor : "transparent"
              }
            }
          }
          trailingControl: Component {
            Row {
              spacing: Style.space(6)
              PanelActionButton {
                anchors.verticalCenter: parent.verticalCenter
                iconText: root.page === "settings" ? "\u{F004D}" : "\u{F0493}"  // md-arrow_left / md-cog
                tooltipText: root.page === "settings" ? strings.t("settings.back") : strings.t("settings.open")
                foreground: root.foreground
                fontFamily: root.fontFamily
                visible: root.hasService && !root.setupNeeded
                onClicked: {
                  root.page = root.page === "settings" ? "player" : "settings"
                  if (root.page === "settings" && root.discovered.length === 0) root.discover()
                }
              }
              ToggleSwitch {
                id: powerSwitch
                anchors.verticalCenter: parent.verticalCenter
                visible: root.hasService && root.kef.host !== ""
                checked: root.live && !root.kef.standby
                busy: !root.live
                foreground: root.foreground
                onToggled: root.kef.togglePower()
                PanelToolTip {
                  visible: powerSwitch.containsMouse
                  text: root.live && root.kef.standby ? strings.t("power.on") : strings.t("power.standby")
                  fontFamily: root.fontFamily
                }
              }
            }
          }
        }

        // Everything under the header scrolls once the card reaches its height
        // limit (620, or the screen): the header stays put.
        Flickable {
          id: body
          width: parent.width
          height: Math.min(bodyColumn.implicitHeight, root.bodyMaxHeight)
          contentWidth: width
          contentHeight: bodyColumn.implicitHeight
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height
          ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

          // A new page starts at its top.
          Connections {
            target: root
            function onPageChanged() { body.contentY = 0 }
          }

          Column {
            id: bodyColumn
            width: body.width - (body.interactive ? Style.space(10) : 0)
            spacing: Style.space(12)

        // ---------------- no service

        PlainLabel {
          visible: !root.hasService
          width: parent.width
          wrapMode: Text.Wrap
          text: strings.t("noService.body")
          color: root.dim
        }

        // ---------------- player page

        Column {
          id: player
          visible: root.hasService && root.page === "player" && !root.setupNeeded
          width: parent.width
          spacing: Style.space(12)

          PlainLabel {
            visible: root.live && root.kef.standby
            width: parent.width
            wrapMode: Text.Wrap
            horizontalAlignment: Text.AlignHCenter
            topPadding: Style.space(8)
            bottomPadding: Style.space(8)
            text: strings.t("standby.body")
            color: root.dim
          }

          // Now playing: cover (or the input's glyph), title, artist, album.
          Row {
            visible: !(root.live && root.kef.standby)
            width: parent.width
            spacing: Style.space(12)

            BorderSurface {
              id: cover
              width: Style.space(72)
              height: width
              radius: Style.spacing.labelGap
              color: Style.normalFillFor(root.foreground, Commons.Color.accent)
              borderSpec: Border.controlSpec("normal", root.foreground, Commons.Color.accent)

              SizedImage {
                id: art
                anchors.fill: parent
                anchors.margins: Style.space(2)
                crop: true
                cache: false
                url: panel.visible && root.hasService && !root.showsInputTile ? root.pb.coverUrl : ""
                visible: String(url) !== ""
              }

              PlainLabel {
                anchors.centerIn: parent
                visible: art.status !== Image.Ready || !art.visible
                text: root.showsInputTile ? Model.sourceGlyph(root.kef.source, root.kef.networkMedium) : "\u{F075A}"
                color: root.dim
                font.pixelSize: Style.font.displayLarge
              }
            }

            Column {
              width: parent.width - cover.width - parent.spacing
              spacing: Style.space(3)
              anchors.verticalCenter: parent.verticalCenter

              PlainLabel {
                width: parent.width
                text: root.ready() ? root.headlineText() : strings.t("loading")
                font.pixelSize: Style.font.subtitle
                font.bold: true
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                visible: text !== ""
                text: root.pb.artist
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                visible: text !== ""
                text: root.pb.album
                color: root.dim
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                text: root.sourceLine()
                color: root.dim
                font.pixelSize: Style.font.caption
                wrapMode: Text.Wrap
              }
            }
          }

          // Progress, read-only: the speaker API has no seek.
          Column {
            visible: root.ready() && !root.kef.standby && root.pb.durationMs > 0
            width: parent.width
            spacing: Style.space(4)

            // The volume bar's slider: the knob grows on hover; click, drag or
            // scroll to seek. cliamp, Roon and Music Assistant can seek; the
            // speaker itself cannot, and then there's no knob, just the bar.
            PanelSlider {
              id: seekSlider
              width: parent.width
              bar: root.bar
              enabled: root.pb.canSeek
              knobSize: enabled ? Math.max(14, Math.round(Style.spacing.controlHeight * 0.38)) : 0
              minimum: 0
              maximum: Math.max(1, root.pb.durationMs)
              step: 10000
              value: root.pendingSeekMs >= 0 ? root.pendingSeekMs : root.elapsedMs()
              onDraggingChanged: root.seekDragging = dragging
              onMoved: function(v) { root.seekDragMs = v }
              onReleased: function(v) { root.seekSoon(v) }
            }

            Item {
              width: parent.width
              height: elapsedLabel.implicitHeight
              PlainLabel {
                id: elapsedLabel
                anchors.left: parent.left
                text: root.countsDown
                  ? "-" + Model.formatTime(root.pb.durationMs - root.shownElapsedMs())
                  : Model.formatTime(root.shownElapsedMs())
                color: root.dim
                font.pixelSize: Style.font.caption
                MouseArea {
                  anchors.fill: parent
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.countsDown = !root.countsDown
                }
              }
              PlainLabel {
                anchors.right: parent.right
                text: Model.formatTime(root.pb.durationMs)
                color: root.dim
                font.pixelSize: Style.font.caption
              }
            }
          }

          // Transport: previous, play/pause, next. Not mirrored, like the media widget.
          Column {
            visible: root.ready() && !root.kef.standby && !root.showsInputTile
            width: parent.width
            spacing: Style.space(4)

            Row {
              anchors.horizontalCenter: parent.horizontalCenter
              spacing: Style.space(6)
              LayoutMirroring.enabled: false
              LayoutMirroring.childrenInherit: true

              Button {
                // The middle button is larger; a Row aligns tops, so centre each.
                anchors.verticalCenter: parent.verticalCenter
                iconText: "\u{F04AE}"
                foreground: root.foreground
                enabled: (root.live || root.fromCliamp) && root.pb.transport.previous
                opacity: enabled ? 1 : 0.4
                tooltipText: strings.t("transport.previous")
                onClicked: root.kef.previous()
              }
              Button {
                anchors.verticalCenter: parent.verticalCenter
                iconText: root.pb.playing ? (root.pausable ? "\u{F03E4}" : "\u{F04DB}") : "\u{F040A}"
                foreground: root.foreground
                iconSize: Style.font.iconLarge
                horizontalPadding: Style.spacing.panelGap
                enabled: (root.live || root.fromCliamp) && root.pb.transport.playPause
                opacity: enabled ? 1 : 0.4
                tooltipText: root.pb.playing
                  ? (root.pausable ? strings.t("transport.pause") : strings.t("transport.stop"))
                  : strings.t("transport.play")
                onClicked: root.kef.playPause()
              }
              Button {
                anchors.verticalCenter: parent.verticalCenter
                iconText: "\u{F04AD}"
                foreground: root.foreground
                enabled: (root.live || root.fromCliamp) && root.pb.transport.next
                opacity: enabled ? 1 : 0.4
                tooltipText: strings.t("transport.next")
                onClicked: root.kef.next()
              }
            }

            PlainLabel {
              width: parent.width
              visible: root.pb.transport.hint !== ""
              horizontalAlignment: Text.AlignHCenter
              wrapMode: Text.Wrap
              text: root.pb.transport.hint !== "" ? strings.t(root.pb.transport.hint) : ""
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground }

          // Volume
          Column {
            width: parent.width
            spacing: Style.space(2)
            enabled: root.ready() && !root.kef.standby
            opacity: enabled ? 1 : 0.5

            Row {
              width: parent.width
              spacing: Style.space(8)

              PanelActionButton {
                id: muteButton
                anchors.verticalCenter: parent.verticalCenter
                iconText: root.kef && root.kef.muted ? "\u{F0581}" : "\u{F057E}"
                foreground: root.kef && root.kef.muted ? root.urgent : root.foreground
                fontFamily: root.fontFamily
                enabled: root.live && !root.kef.muteHeldBySource
                tooltipText: root.kef && root.kef.muteHeldBySource ? strings.t("mute.heldBySource")
                  : (root.kef && root.kef.muted ? strings.t("mute.off") : strings.t("mute.on"))
                onClicked: root.kef.toggleMute()
              }

              LimitSlider {
                id: slider
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - muteButton.width - volumeLabel.width - parent.spacing * 2
                bar: root.bar
                minimum: 0
                maximum: root.kef ? Math.max(1, root.kef.maxVolume) : 100
                integer: true
                step: 1
                value: root.kef ? root.kef.volume : 0
                limitLow: root.kef && root.kef.limitMin >= 0 ? root.kef.limitRange.min : NaN
                limitHigh: root.kef && root.kef.limitMax >= 0 ? root.kef.limitRange.max : NaN
                onMoved: function(v) {
                  var r = root.kef.limitRange
                  root.kef.setVolume(Math.min(Math.max(Math.round(v), r.min), r.max))
                }
                onRightClicked: root.kef.toggleMute()
              }

              PlainLabel {
                id: volumeLabel
                anchors.verticalCenter: parent.verticalCenter
                width: Style.space(28)
                horizontalAlignment: Text.AlignRight
                text: Commons.I18n.formatNumber(slider.dragging ? Math.round(slider.liveValue) : (root.kef ? root.kef.volume : 0))
                font.features: { "tnum": 1 }
              }
            }

            PlainLabel {
              width: parent.width
              visible: root.kef && (root.kef.muteHeldBySource || root.kef.limitsActive)
              wrapMode: Text.Wrap
              text: root.kef && root.kef.muteHeldBySource ? strings.t("mute.heldBySource")
                : (root.kef && root.kef.limitsActive ? strings.t("volume.limited").arg(root.kef.limitRange.min).arg(root.kef.limitRange.max) : "")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          // Inputs. Also offered in standby: selecting one wakes the speaker into it.
          Row {
            id: sources
            width: parent.width
            spacing: Style.space(6)
            enabled: root.live
            opacity: enabled ? 1 : 0.5
            readonly property var list: root.kef ? root.kef.availableSources : Model.selectableSources

            Repeater {
              model: sources.list

              BorderSurface {
                id: tile
                required property var modelData
                readonly property bool active: root.live && root.kef.source === modelData && !root.kef.standby
                readonly property bool held: root.live && root.kef.switchingSource && !active
                width: (sources.width - sources.spacing * (sources.list.length - 1)) / Math.max(1, sources.list.length)
                height: tileColumn.implicitHeight + Style.space(12)
                radius: Style.spacing.labelGap
                opacity: held ? 0.5 : 1
                color: active ? root.selectedFill : (tileMouse.containsMouse ? root.hoverFill : Style.normalFillFor(root.foreground, Commons.Color.accent))
                borderSpec: active ? Border.controlSpec("normal", root.foreground, Commons.Color.accent) : Border.none()

                Column {
                  id: tileColumn
                  anchors.centerIn: parent
                  width: parent.width - Style.space(4)
                  spacing: Style.space(3)
                  PlainLabel {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: Model.sourceGlyph(tile.modelData, root.kef ? root.kef.networkMedium : "")
                    color: tile.active && root.kef.ledColor !== "" ? root.kef.ledColor : (tile.active ? root.foreground : root.dim)
                    font.pixelSize: Style.font.icon
                  }
                  PlainLabel {
                    width: parent.width
                    horizontalAlignment: Text.AlignHCenter
                    text: root.sourceLabel(tile.modelData)
                    color: tile.active ? root.foreground : root.dim
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }
                }

                MouseArea {
                  id: tileMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: tile.active || tile.held ? Qt.ArrowCursor : Qt.PointingHandCursor
                  onClicked: if (!tile.active && !tile.held) root.kef.selectSource(tile.modelData)
                }

                PanelToolTip {
                  visible: tileMouse.containsMouse
                  fontFamily: root.fontFamily
                  text: tile.active ? strings.t("source.current").arg(root.sourceLabel(tile.modelData))
                    : (tile.held ? strings.t("source.switching")
                    : (root.live && root.kef.standby ? strings.t("source.wake").arg(root.sourceLabel(tile.modelData))
                    : strings.t("source.switch").arg(root.sourceLabel(tile.modelData))))
                }
              }
            }
          }

          PlainLabel {
            width: parent.width
            visible: root.kef && root.kef.lastError !== ""
            wrapMode: Text.Wrap
            maximumLineCount: 2
            text: root.kef ? root.kef.lastError : ""
            color: root.urgent
            font.pixelSize: Style.font.caption
          }
        }

        // ---------------- settings page

        Column {
          id: settingsPage
          visible: root.hasService && (root.page === "settings" || root.setupNeeded)
          width: parent.width
          spacing: Style.space(10)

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
                readonly property bool current: root.kef && root.kef.host === modelData.host
                width: settingsPage.width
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
                placeholderText: root.kef && root.kef.host !== "" ? root.kef.host : strings.t("settings.hostPlaceholder")
                foreground: root.foreground
                onAccepted: root.useHost(text)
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
                onClicked: root.useHost(hostField.text)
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

          SettingsSection {
            key: "general"
            title: strings.t("settings.general")
            visible: !root.setupNeeded

            Item {
              visible: !root.setupNeeded
              width: parent.width
              implicitHeight: Math.max(barCoverText.implicitHeight, barCoverSwitch.implicitHeight)

              Column {
                id: barCoverText
                anchors.left: parent.left
                anchors.right: barCoverSwitch.left
                anchors.rightMargin: Style.space(10)
                anchors.verticalCenter: parent.verticalCenter
                spacing: Style.space(2)
                PlainLabel { width: parent.width; text: strings.t("settings.barCover"); wrapMode: Text.Wrap }
                PlainLabel {
                  width: parent.width
                  wrapMode: Text.Wrap
                  text: strings.t("settings.barCoverHint")
                  color: root.dim
                  font.pixelSize: Style.font.caption
                }
              }

              ToggleSwitch {
                id: barCoverSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.kef ? root.kef.barCoverEnabled : true
                foreground: root.foreground
                onToggled: root.kef.setBarCoverEnabled(!root.kef.barCoverEnabled)
              }
            }

            Item {
              visible: !root.setupNeeded
              width: parent.width
              implicitHeight: Math.max(cliampText.implicitHeight, cliampSwitch.implicitHeight)

              Column {
                id: cliampText
                anchors.left: parent.left
                anchors.right: cliampSwitch.left
                anchors.rightMargin: Style.space(10)
                anchors.verticalCenter: parent.verticalCenter
                spacing: Style.space(2)
                PlainLabel { width: parent.width; text: strings.t("settings.cliamp"); wrapMode: Text.Wrap }
                PlainLabel {
                  width: parent.width
                  wrapMode: Text.Wrap
                  text: strings.t("settings.cliampHint")
                  color: root.dim
                  font.pixelSize: Style.font.caption
                }
              }

              ToggleSwitch {
                id: cliampSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.kef ? root.kef.cliampEnabled : true
                foreground: root.foreground
                onToggled: root.kef.setCliampEnabled(!root.kef.cliampEnabled)
              }
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              text: strings.t("settings.step")
            }

            ButtonGroup {
              visible: !root.setupNeeded
              width: parent.width
              options: ["1", "2", "3", "5", "10"]
              value: root.kef ? String(root.kef.volumeStep) : "2"
              foreground: root.foreground
              fontFamily: root.fontFamily
              focusable: false
              onChanged: function(v) { root.kef.setVolumeStep(parseInt(v, 10)) }
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.stepHint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              text: strings.t("settings.limits")
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.limitsHint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Repeater {
              model: root.setupNeeded ? [] : ["min", "max"]

              Item {
                id: limitRow
                required property string modelData
                readonly property int current: root.kef ? (modelData === "min" ? root.kef.limitMin : root.kef.limitMax) : -1
                readonly property bool on: current >= 0
                readonly property int hardMax: root.kef ? root.kef.maxVolume : 100
                width: parent.width
                implicitHeight: Math.max(limitLabel.implicitHeight, limitField.implicitHeight, limitSwitch.implicitHeight)

                function apply(v) {
                  var r = Model.editLimit({ min: root.kef.limitMin, max: root.kef.limitMax }, modelData, v, hardMax)
                  var kept = modelData === "min" ? r.min : r.max
                  if (kept >= 0) root.lastLimits[modelData] = kept
                  root.kef.setLimits(r.min, r.max)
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
                  from: limitRow.modelData === "min" ? 0 : (root.kef && root.kef.limitMin >= 0 ? root.kef.limitMin + 1 : 1)
                  to: limitRow.modelData === "min"
                    ? (root.kef && root.kef.limitMax >= 0 ? root.kef.limitMax - 1 : limitRow.hardMax - 1)
                    : limitRow.hardMax
                  value: limitRow.on ? limitRow.current : (root.lastLimits[limitRow.modelData] !== undefined
                    ? root.lastLimits[limitRow.modelData] : (limitRow.modelData === "min" ? 0 : limitRow.hardMax))
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  onModified: function(v) { limitRow.apply(v) }
                }

                ToggleSwitch {
                  id: limitSwitch
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  checked: limitRow.on
                  foreground: root.foreground
                  onToggled: limitRow.apply(limitRow.on ? -1 : limitField.value)
                }
              }
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.keys")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded }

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

            Item {
              width: parent.width
              implicitHeight: Math.max(roonToggleText.implicitHeight, roonSwitch.implicitHeight)
              PlainLabel {
                id: roonToggleText
                anchors.left: parent.left
                anchors.right: roonSwitch.left
                anchors.rightMargin: Style.space(10)
                anchors.verticalCenter: parent.verticalCenter
                wrapMode: Text.Wrap
                text: strings.t("roon.use")
              }
              ToggleSwitch {
                id: roonSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.kef ? root.kef.roonEnabled : false
                foreground: root.foreground
                onToggled: root.kef.setRoonEnabled(!root.kef.roonEnabled)
              }
            }

            PlainLabel {
              visible: root.kef && root.kef.roonEnabled
              width: parent.width
              text: strings.t("roon.addressLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            // Core address, Find and Save on one row. Empty = discovery.
            Row {
              visible: root.kef && root.kef.roonEnabled
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: roonAddressField
                width: parent.width - roonFindButton.width - roonSaveButton.width - parent.spacing * 2
                placeholderText: root.kef && root.kef.roonAddress !== "" ? root.kef.roonAddress : strings.t("roon.addressPlaceholder")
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
                function save() {
                  if (root.kef.setRoonAddress(roonAddressField.text)) { root.roonError = ""; roonAddressField.text = "" }
                  else root.roonError = strings.t("roon.badAddress")
                }
                text: strings.t("mass.save")
                foreground: root.foreground
                bordered: true
                enabled: roonAddressField.text.trim() !== "" || (root.kef && root.kef.roonAddress !== "")
                onClicked: save()
              }
            }

            // Roon and Music Assistant share one layout: description, connection
            // inputs, connection status, then the picker that needs the connection.
            PlainLabel {
              visible: root.kef && root.kef.roonEnabled
              width: parent.width
              wrapMode: Text.Wrap
              text: root.roonError !== "" ? root.roonError : root.roonStatusText()
              color: root.roonError !== "" || (root.kef && (root.kef.roonStatus === "failed" || root.kef.roonStatus === "awaiting")) ? root.urgent : root.dim
              font.pixelSize: Style.font.caption
            }

            Dropdown {
              id: roonZoneDropdown
              visible: root.kef && root.kef.roonReady
              width: parent.width
              label: strings.t("roon.zone")
              options: root.roonOptions
              foreground: root.foreground
              fontFamily: root.fontFamily
              onChanged: function(v) { root.kef.setRoonZone(v) }
              onPopupOpenChanged: if (!popupOpen && panel.loadedContent) panel.loadedContent.forceActiveFocus()
              Binding {
                target: roonZoneDropdown
                property: "value"
                value: root.kef ? root.kef.roonZoneId : ""
              }
            }

          }

          PanelSeparator { width: parent.width; foreground: root.foreground; visible: !root.setupNeeded }

          SettingsSection {
            key: "mass"
            title: strings.t("mass.title")
            visible: !root.setupNeeded

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("mass.hint")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            PlainLabel {
              visible: !root.setupNeeded
              width: parent.width
              text: strings.t("mass.addressLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Row {
              visible: !root.setupNeeded
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: massUrlField
                width: parent.width - massFindButton.width - parent.spacing
                placeholderText: root.kef && root.kef.massUrl !== "" ? root.kef.massUrl : "http://homeassistant.local:8095"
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
              visible: !root.setupNeeded
              width: parent.width
              text: strings.t("mass.tokenLabel")
              color: root.dim
              font.pixelSize: Style.font.caption
            }

            Row {
              visible: !root.setupNeeded
              width: parent.width
              spacing: Style.space(8)
              TextField {
                id: massTokenField
                width: parent.width - massSaveButton.width - parent.spacing
                password: true
                placeholderText: root.kef && root.kef.massToken !== "" ? strings.t("mass.tokenSet") : strings.t("mass.tokenPlaceholder")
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
              visible: !root.setupNeeded
              width: parent.width
              wrapMode: Text.Wrap
              text: root.massError !== "" ? root.massError : root.massStatusText()
              color: root.massError !== "" || (root.kef && (root.kef.massStatus === "auth" || root.kef.massStatus === "haToken" || root.kef.massStatus === "unreachable" || root.kef.massStatus === "chosenGone" || root.kef.massStatus === "keyring")) ? root.urgent : root.dim
              font.pixelSize: Style.font.caption
            }

            Dropdown {
              id: massPlayerDropdown
              visible: !root.setupNeeded && root.kef && root.kef.massUrl !== "" && root.kef.massToken !== ""
              width: parent.width
              label: strings.t("mass.player")
              options: root.massOptions
              foreground: root.foreground
              fontFamily: root.fontFamily
              onChanged: function(v) { root.kef.setMassPlayer(v) }
              onPopupOpenChanged: if (!popupOpen && panel.loadedContent) panel.loadedContent.forceActiveFocus()
              // Picking assigns `value` directly; keep it following the saved choice.
              Binding {
                target: massPlayerDropdown
                property: "value"
                value: root.kef ? root.kef.massPlayerId : ""
              }
            }

            Button {
              visible: !root.setupNeeded && root.kef && (root.kef.massUrl !== "" || root.kef.massToken !== "")
              text: strings.t("mass.remove")
              foreground: root.foreground
              bordered: true
              onClicked: { root.kef.setMassUrl(""); root.kef.setMassToken(""); root.massError = "" }
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground }

          // Shown during setup too: that is when the log helps most.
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
                enabled: root.hasService
                onClicked: root.kef.openLog()
              }
              Button {
                text: root.logCopied ? strings.t("settings.logCopied") : strings.t("settings.logCopy")
                iconText: root.logCopied ? "\u{F012C}" : "\u{F018F}"  // md-check / md-content_copy
                foreground: root.foreground
                bordered: true
                enabled: root.hasService
                onClicked: { root.kef.copyLog(); root.logCopied = true; logCopiedTimer.restart() }
              }
            }

            PlainLabel {
              width: parent.width
              wrapMode: Text.Wrap
              text: strings.t("settings.logHint").arg(root.hasService ? root.kef.logPath : "")
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }
        }
        }  // bodyColumn
        }  // body
      }
    }
  }

  // Elapsed time: the speaker pushes playTime about once a second; between
  // events the clock runs on from the last one while playing.
  property double clockNow: Date.now()
  Timer {
    interval: 500
    repeat: true
    running: root.opened && root.hasService && root.pb.playing && root.pb.durationMs > 0
    onTriggered: {
      root.kef.pokeCliampPosition()
      root.clockNow = Date.now()
    }
  }

  function elapsedMs() {
    if (!hasService) return 0
    if (fromCliamp) return Math.min(kef.cliampElapsedMs(), pb.durationMs)
    if (pb.positionFromSender) return Math.max(0, Math.min(kef.senderPositionMs(clockNow), pb.durationMs))
    var base = kef.playTimeMs
    if (kef.playing && kef.playTimeAt > 0) base += Math.max(0, Math.min(2000, clockNow - kef.playTimeAt))
    return Math.min(base, pb.durationMs)
  }

  // Where the bar points: the drag while dragging, a seek about to be sent,
  // else playback.
  function shownElapsedMs() {
    if (seekDragging) return seekDragMs
    return pendingSeekMs >= 0 ? pendingSeekMs : elapsedMs()
  }

  // A seek waits 300 ms for the next: scrolling sends a seek per notch, and
  // Music Assistant restarts the AirPlay stream on each.
  property double pendingSeekMs: -1
  // The seek bar's drag, which it reports here (it sits in the card's own scope).
  property bool seekDragging: false
  property double seekDragMs: 0
  function seekSoon(ms) { pendingSeekMs = Math.round(ms); seekDebounce.restart() }
  Timer {
    id: seekDebounce
    interval: 300
    onTriggered: {
      if (root.pendingSeekMs >= 0 && root.hasService) root.kef.seekTo(root.pendingSeekMs)
      root.pendingSeekMs = -1
    }
  }

  function ready() { return hasService && kef.ready }

  // A settings section: a header that opens and closes it, then its rows.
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
