import QtQuick

// The KEF Now mark, as on macOS (apps/macos/Support/AppIcon.svg and
// MenuBarGlyph.swift): an LSX II cabinet with its single Uni-Q driver, the
// tweeter sitting in the middle of the woofer, and the status LED below.
// Geometry is in the 18-unit grid the macOS menu bar glyph uses; `unit` scales
// it. The root is the cabinet itself, so the bar's optical sizing measures the
// cabinet's box.
Rectangle {
  id: root

  property real unit: 1
  property color foreground: "white"
  // The LED's colour; the foreground when unset.
  property color ledColor: "transparent"

  width: 12 * unit
  height: 14.5 * unit
  radius: 3 * unit
  color: "transparent"
  border.color: foreground
  border.width: 1.5 * unit
  antialiasing: true

  // Driver: centre at (9, 7.4) of the 18-unit glyph, i.e. (6, 5.65) in the cabinet.
  Rectangle {
    width: 7.6 * root.unit
    height: width
    radius: width / 2
    x: 6 * root.unit - width / 2
    y: 5.65 * root.unit - height / 2
    color: "transparent"
    border.color: root.foreground
    border.width: 1.2 * root.unit
    antialiasing: true
  }

  // Tweeter, in the centre of the cone.
  Rectangle {
    width: 2.6 * root.unit
    height: width
    radius: width / 2
    x: 6 * root.unit - width / 2
    y: 5.65 * root.unit - height / 2
    color: root.foreground
    antialiasing: true
  }

  // Status LED.
  Rectangle {
    width: 1.6 * root.unit
    height: width
    radius: width / 2
    x: 6 * root.unit - width / 2
    y: 11.65 * root.unit - height / 2
    color: root.ledColor.a > 0 ? root.ledColor : root.foreground
    antialiasing: true
  }
}
