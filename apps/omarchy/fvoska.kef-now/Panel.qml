import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Widgets
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Bar icon plus the floating card that opens from it: what the speaker is
// playing, transport, volume and mute, power, and the inputs. Settings are in
// their own window (SettingsWindow.qml, one for the shell, in Service.qml).
//
// This file reads views (kef.barView, kef.cardView) and sends events
// (kef.dispatch); every rule is in the core. Its own state is only for this
// card: the seek drag, the count-down toggle.
Panel {
  id: root
  moduleName: "fvoska.kef-now"
  ipcTarget: "fvoska.kef-now"
  // Our own handler below: the base one has no settings() and eq().
  manageIpc: false

  readonly property var kef: bar && bar.shell && typeof bar.shell.serviceFor === "function"
    ? bar.shell.serviceFor("fvoska.kef-now") : null
  readonly property bool hasService: kef !== null && kef !== undefined
  readonly property var bv: hasService ? kef.barView : null
  readonly property var card: hasService ? kef.cardView : null

  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color urgent: bar ? bar.urgent : Commons.Color.urgent
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property color selectedFill: Style.selectedFillFor(foreground, Commons.Color.accent)
  readonly property color hoverFill: Style.hoverFillFor(foreground, Commons.Color.accent)

  readonly property bool live: hasService && card.live
  readonly property bool setupNeeded: hasService && card.setupNeeded

  // The core's event names (core/events.js E).
  readonly property var ev: hasService ? kef.ev : ({})
  function send(type, payload) {
    if (hasService) kef.dispatch(Object.assign({ type: type }, payload || {}))
  }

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

  // A speaker to set up opens Settings, not the card.
  function open() {
    if (setupNeeded) openSettings()
    else controller.show()
  }
  function openSettings() {
    close()
    send(ev.UI_SETTINGS_OPEN)
  }
  function openEq() {
    if (setupNeeded) { openSettings(); return }
    close()
    send(ev.UI_EQ_OPEN)
  }

  ShellIpc {
    target: root.ipcTarget
    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.opened ? root.close() : root.open() }
    function settings(): void { root.openSettings() }
    function eq(): void { root.openEq() }
  }

  // ------------------------------------------------------------ bar icon

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    readonly property bool coverShown: barCover.url !== "" && barCover.status === Image.Ready
    // The KEF Now mark; drawn transparent, not removed, under the cover so the
    // button keeps its size.
    iconComponent: Component {
      SpeakerIcon {
        unit: Style.bar.iconCanvas / 18
        foreground: button.coverShown ? "transparent" : button.foreground
      }
    }
    opacity: root.bv && !root.bv.dim ? 1 : 0.55

    ClippingRectangle {
      anchors.centerIn: parent
      width: Style.bar.iconCanvas
      height: width
      radius: Style.space(3)
      color: "transparent"
      visible: button.coverShown

      // The same file as the card's: the core fetches each cover once.
      SizedImage {
        id: barCover
        anchors.fill: parent
        crop: true
        cache: false
        url: root.bv ? root.bv.coverFile : ""
      }
    }
    tooltipText: ""
    onPressed: function(b) {
      if (b === Qt.MiddleButton) { if (root.live) root.send(root.ev.UI_MUTE_TOGGLE, { osd: false }) }
      else if (b === Qt.RightButton) { if (root.live) root.send(root.ev.UI_PLAY_PAUSE) }
      else if (root.setupNeeded) root.openSettings()
      else root.toggle()
    }
    onWheelMoved: function(delta) {
      if (!root.live || delta === 0) return
      root.send(root.ev.UI_VOLUME_STEP, { direction: delta > 0 ? "up" : "down" })
    }
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // ------------------------------------------------------------ card

  // Room under the header: the card's limit, less its padding, the header and the gap.
  readonly property real bodyMaxHeight: Math.max(Style.space(120),
    Math.min(Style.space(620), panel.availableCardHeight > 0 ? panel.availableCardHeight : Style.space(620))
      - panel.verticalContentInset - (panel.loadedContent ? panel.loadedContent.heroHeight : 0) - Style.space(12))

  property bool countsDown: false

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
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onMoveRequested: function(dx, dy) {
        if (!root.live) return
        if (dx !== 0) root.send(root.ev.UI_VOLUME_STEP, { direction: dx > 0 ? "up" : "down" })
        else if (dy !== 0) root.send(root.ev.UI_VOLUME_STEP, { direction: dy < 0 ? "up" : "down" })
      }
      onActivateRequested: if (root.live) root.send(root.ev.UI_PLAY_PAUSE)
      onTextKey: function(t) {
        if (!root.hasService) return
        var k = String(t).toLowerCase()
        if (k === "s") { root.openSettings(); return }
        if (k === "e") { root.openEq(); return }
        if (!root.live) return
        if (k === "m") root.send(root.ev.UI_MUTE_TOGGLE, { osd: false })
        else if (k === "n") root.send(root.ev.UI_NEXT)
        else if (k === "p") root.send(root.ev.UI_PREVIOUS)
        else if (k === " ") root.send(root.ev.UI_PLAY_PAUSE)
      }

      Column {
        id: column
        width: parent.width
        spacing: Style.space(12)

        // ---------------- header

        PanelHero {
          id: hero
          width: parent.width
          title: root.hasService && root.card.name !== "" ? root.card.name : "KEF Now"
          meta: root.hasService ? root.tr(root.card.status) : strings.t("status.noService")
          foreground: root.foreground
          fontFamily: root.fontFamily
          iconOpacity: root.hasService && root.card.awake ? 1.0 : 0.5
          iconComponent: Component {
            Item {
              implicitWidth: Style.heroIconSlot
              implicitHeight: Style.heroIconSlot
              // The speaker's LED takes the colour of the active input, amber in standby.
              SpeakerIcon {
                anchors.centerIn: parent
                unit: Style.heroIconSlot / 18
                foreground: root.foreground
                ledColor: root.hasService && root.card.ledColor !== "" ? root.card.ledColor : "transparent"
              }
            }
          }
          trailingControl: Component {
            Row {
              spacing: Style.space(6)
              PanelActionButton {
                anchors.verticalCenter: parent.verticalCenter
                iconText: "\u{F062E}"  // md-tune
                tooltipText: strings.t("card.openEq")
                foreground: root.foreground
                fontFamily: root.fontFamily
                visible: root.hasService && !root.setupNeeded
                onClicked: root.openEq()
              }
              PanelActionButton {
                anchors.verticalCenter: parent.verticalCenter
                iconText: "\u{F0493}"  // md-cog
                tooltipText: strings.t("card.openSettings")
                foreground: root.foreground
                fontFamily: root.fontFamily
                visible: root.hasService
                onClicked: root.openSettings()
              }
              ToggleSwitch {
                id: powerSwitch
                anchors.verticalCenter: parent.verticalCenter
                visible: root.hasService && root.card.power.shown
                checked: root.hasService && root.card.power.on
                busy: root.hasService && root.card.power.busy
                foreground: root.foreground
                onToggled: root.send(root.ev.UI_POWER)
                PanelToolTip {
                  visible: powerSwitch.containsMouse
                  text: root.hasService ? root.tr(root.card.power.label) : ""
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

        // ---------------- no speaker yet

        Column {
          visible: root.setupNeeded
          width: parent.width
          spacing: Style.space(10)

          PlainLabel {
            width: parent.width
            wrapMode: Text.Wrap
            text: strings.t("setup.body")
            color: root.dim
          }
          Button {
            text: strings.t("card.openSettings")
            iconText: "\u{F0493}"
            foreground: root.foreground
            bordered: true
            onClicked: root.openSettings()
          }
        }

        // ---------------- player

        Column {
          id: player
          visible: root.hasService && !root.setupNeeded
          width: parent.width
          spacing: Style.space(12)

          PlainLabel {
            visible: root.hasService && root.card.standbyShown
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
            visible: root.hasService && !root.card.standbyShown
            width: parent.width
            spacing: Style.space(12)

            BorderSurface {
              id: cover
              width: Style.space(72)
              height: width
              radius: Style.spacing.labelGap
              color: Style.normalFillFor(root.foreground, Commons.Color.accent)
              borderSpec: Border.controlSpec("normal", root.foreground, Commons.Color.accent)

              // The same file as the bar's.
              SizedImage {
                id: art
                anchors.fill: parent
                anchors.margins: Style.space(2)
                crop: true
                cache: false
                url: panel.visible && root.hasService ? root.card.coverFile : ""
                visible: String(url) !== ""
              }

              PlainLabel {
                anchors.centerIn: parent
                visible: art.status !== Image.Ready || !art.visible
                text: root.hasService && root.card.showsInputTile ? root.card.inputGlyph : "\u{F075A}"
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
                text: root.hasService ? root.tr(root.card.headline) : ""
                font.pixelSize: Style.font.subtitle
                font.bold: true
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                visible: text !== ""
                text: root.hasService ? root.card.playback.artist : ""
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                visible: text !== ""
                text: root.hasService ? root.card.playback.album : ""
                color: root.dim
                wrapMode: Text.Wrap
              }
              PlainLabel {
                width: parent.width
                text: root.hasService ? root.card.sourceLine.map(function(p) { return root.tr(p) }).join(" · ") : ""
                color: root.dim
                font.pixelSize: Style.font.caption
                wrapMode: Text.Wrap
              }
            }
          }

          // Progress. cliamp, Roon and Music Assistant can seek; the speaker
          // itself cannot, and then there's no knob, just the bar.
          Column {
            visible: root.hasService && root.card.showsProgress
            width: parent.width
            spacing: Style.space(4)

            PanelSlider {
              id: seekSlider
              width: parent.width
              bar: root.bar
              enabled: root.hasService && root.card.playback.canSeek
              knobSize: enabled ? Math.max(14, Math.round(Style.spacing.controlHeight * 0.38)) : 0
              minimum: 0
              maximum: Math.max(1, root.durationMs)
              step: 10000
              value: root.pendingSeekMs >= 0 ? root.pendingSeekMs : root.elapsedMs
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
                  ? "-" + Model.formatTime(root.durationMs - root.shownElapsedMs)
                  : Model.formatTime(root.shownElapsedMs)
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
                text: Model.formatTime(root.durationMs)
                color: root.dim
                font.pixelSize: Style.font.caption
              }
            }
          }

          // Transport: previous, play/pause, next. Not mirrored, like the media widget.
          Column {
            visible: root.hasService && root.card.showsTransport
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
                enabled: root.hasService && root.card.controls.previous
                opacity: enabled ? 1 : 0.4
                tooltipText: strings.t("transport.previous")
                onClicked: root.send(root.ev.UI_PREVIOUS)
              }
              Button {
                anchors.verticalCenter: parent.verticalCenter
                iconText: root.hasService && root.card.playback.playing
                  ? (root.card.pausable ? "\u{F03E4}" : "\u{F04DB}") : "\u{F040A}"
                foreground: root.foreground
                iconSize: Style.font.iconLarge
                horizontalPadding: Style.spacing.panelGap
                enabled: root.hasService && root.card.controls.playPause
                opacity: enabled ? 1 : 0.4
                tooltipText: root.hasService ? root.tr(root.card.playPauseLabel) : ""
                onClicked: root.send(root.ev.UI_PLAY_PAUSE)
              }
              Button {
                anchors.verticalCenter: parent.verticalCenter
                iconText: "\u{F04AD}"
                foreground: root.foreground
                enabled: root.hasService && root.card.controls.next
                opacity: enabled ? 1 : 0.4
                tooltipText: strings.t("transport.next")
                onClicked: root.send(root.ev.UI_NEXT)
              }
            }

            PlainLabel {
              width: parent.width
              visible: root.hasService && root.card.hint !== null
              horizontalAlignment: Text.AlignHCenter
              wrapMode: Text.Wrap
              text: root.hasService ? root.tr(root.card.hint) : ""
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground }

          // Volume
          Column {
            width: parent.width
            spacing: Style.space(2)
            enabled: root.hasService && root.card.volumeEnabled
            opacity: enabled ? 1 : 0.5

            Row {
              width: parent.width
              spacing: Style.space(8)

              PanelActionButton {
                id: muteButton
                anchors.verticalCenter: parent.verticalCenter
                iconText: root.hasService && root.card.muted ? "\u{F0581}" : "\u{F057E}"
                foreground: root.hasService && root.card.muted ? root.urgent : root.foreground
                fontFamily: root.fontFamily
                enabled: root.hasService && root.card.canMute
                tooltipText: root.hasService ? root.tr(root.card.muteLabel) : ""
                onClicked: root.send(root.ev.UI_MUTE_TOGGLE, { osd: false })
              }

              LimitSlider {
                id: slider
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - muteButton.width - volumeLabel.width - parent.spacing * 2
                bar: root.bar
                minimum: 0
                maximum: root.hasService ? Math.max(1, root.card.maxVolume) : 100
                integer: true
                step: 1
                value: root.hasService ? root.card.volume : 0
                limitLow: root.hasService && root.card.limitLow !== null ? root.card.limitLow : NaN
                limitHigh: root.hasService && root.card.limitHigh !== null ? root.card.limitHigh : NaN
                onMoved: function(v) { root.send(root.ev.UI_VOLUME_SET, { value: v, withinLimits: true }) }
                onRightClicked: root.send(root.ev.UI_MUTE_TOGGLE, { osd: false })
              }

              PlainLabel {
                id: volumeLabel
                anchors.verticalCenter: parent.verticalCenter
                width: Style.space(28)
                horizontalAlignment: Text.AlignRight
                text: Commons.I18n.formatNumber(slider.dragging ? Math.round(slider.liveValue) : (root.hasService ? root.card.volume : 0))
                font.features: { "tnum": 1 }
              }
            }

            PlainLabel {
              width: parent.width
              visible: root.hasService && root.card.volumeNote !== null
              wrapMode: Text.Wrap
              text: root.hasService ? root.tr(root.card.volumeNote) : ""
              color: root.dim
              font.pixelSize: Style.font.caption
            }
          }

          // Inputs. Also offered in standby: selecting one wakes the speaker into it.
          Row {
            id: sources
            width: parent.width
            spacing: Style.space(6)
            enabled: root.hasService && root.card.sourcesEnabled
            opacity: enabled ? 1 : 0.5
            readonly property var list: root.hasService ? root.card.sources : []

            Repeater {
              model: sources.list

              BorderSurface {
                id: tile
                required property var modelData
                width: (sources.width - sources.spacing * (sources.list.length - 1)) / Math.max(1, sources.list.length)
                height: tileColumn.implicitHeight + Style.space(12)
                radius: Style.spacing.labelGap
                opacity: modelData.held ? 0.5 : 1
                color: modelData.active ? root.selectedFill : (tileMouse.containsMouse ? root.hoverFill : Style.normalFillFor(root.foreground, Commons.Color.accent))
                borderSpec: modelData.active ? Border.controlSpec("normal", root.foreground, Commons.Color.accent) : Border.none()

                Column {
                  id: tileColumn
                  anchors.centerIn: parent
                  width: parent.width - Style.space(4)
                  spacing: Style.space(3)
                  PlainLabel {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: tile.modelData.glyph
                    color: tile.modelData.active && root.card.ledColor !== "" ? root.card.ledColor : (tile.modelData.active ? root.foreground : root.dim)
                    font.pixelSize: Style.font.icon
                  }
                  PlainLabel {
                    width: parent.width
                    horizontalAlignment: Text.AlignHCenter
                    text: root.tr(tile.modelData.label)
                    color: tile.modelData.active ? root.foreground : root.dim
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }
                }

                MouseArea {
                  id: tileMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: tile.modelData.active || tile.modelData.held ? Qt.ArrowCursor : Qt.PointingHandCursor
                  onClicked: if (!tile.modelData.active && !tile.modelData.held) root.send(root.ev.UI_SOURCE_SELECT, { raw: tile.modelData.raw })
                }

                PanelToolTip {
                  visible: tileMouse.containsMouse
                  fontFamily: root.fontFamily
                  text: root.tr(tile.modelData.tip)
                }
              }
            }
          }

          PlainLabel {
            width: parent.width
            visible: text !== ""
            wrapMode: Text.Wrap
            maximumLineCount: 2
            text: root.hasService ? root.card.lastError : ""
            color: root.urgent
            font.pixelSize: Style.font.caption
          }
        }
        }  // bodyColumn
        }  // body
      }
    }
  }

  // ------------------------------------------------------------ clock

  // The speaker pushes playTime about once a second; between pushes the
  // core's clock runs on (selectors.clockPositionMs). cliamp's position comes
  // from MPRIS, read on each tick.
  readonly property double durationMs: hasService ? card.playback.durationMs : 0
  property double clockNow: Date.now()
  property double cliampMs: 0
  Timer {
    interval: 500
    repeat: true
    running: root.opened && root.hasService && root.card.clock.playing && root.durationMs > 0
    onTriggered: root.tick()
  }
  function tick() {
    if (hasService && card.clock.kind === "cliamp") cliampMs = kef.cliampPositionMs()
    clockNow = Date.now()
  }
  onOpenedChanged: if (opened) tick()
  // A new track or a pause: read cliamp's position again.
  onCardChanged: if (opened) tick()
  readonly property double elapsedMs: hasService
    ? kef.core.selectors.clockPositionMs(card.clock, clockNow, cliampMs) : 0

  // Where the bar points: the drag while dragging, a seek about to be sent,
  // else playback.
  readonly property double shownElapsedMs: seekDragging ? seekDragMs : (pendingSeekMs >= 0 ? pendingSeekMs : elapsedMs)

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
      if (root.pendingSeekMs >= 0) root.send(root.ev.UI_SEEK, { ms: root.pendingSeekMs })
      root.pendingSeekMs = -1
    }
  }

  component PlainLabel: Text {
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
  }
}
