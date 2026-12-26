// KEF Connect's settings for a chosen subwoofer: speakers play above, sub
// plays below (Hz), and the sub's level (dB). The tables are KEF's, as found
// by pykefcontrol 1.0.2 (MIT, Copyright (c) 2020 rodupont).
var PRESETS = ["custom", "other", "kc62", "kf92", "kube8b", "kube10b", "kube12b", "kube15mie", "t2"]

var MODELS = {
  sp4025: "ls50", ls50wii: "ls50", sp4017: "ls60", ls60w: "ls60", sp4041: "lsx", lsxii: "lsx",
  sp4077: "lsx", lsxiilt: "lsx", sp4083: "lsx", xio: "lsx", sp4042: "luxe", luxe: "luxe"
}

// [high, low], 95 and 80 where a preset is not listed.
var FREQS = {
  ls60: { other: [65, 55], kc62: [65, 47.5], kf92: [72.5, 50], kube10b: [60, 52.5], kube12b: [60, 52.5], kube15mie: [60, 52.5] },
  luxe: { other: [65, 55], kc62: [65, 57.5], kf92: [65, 57.5], kube8b: [65, 60], kube10b: [65, 57.5], kube12b: [65, 57.5], kube15mie: [65, 57.5] },
  lsx: { other: [65, 55], kc62: [67.5, 47.5], kf92: [67.5, 55], kube8b: [67.5, 62.5], kube10b: [67.5, 55], kube12b: [65, 52.5], kube15mie: [65, 57.5] },
  ls50: { other: [65, 55], kc62: [70, 45], kf92: [70, 50], kube8b: [70, 60], kube10b: [70, 55], kube12b: [70, 55], kube15mie: [60, 55], t2: [70, 65] }
}
// The level with one sub, by cable and with KEF's wireless adapter (KW1). A
// second sub takes 6 dB off (rounded as KEF does, below).
var GAINS = {
  ls50: { kc62: [0, 5], kf92: [-1, 4], kube8b: [3, 2], kube10b: [0, -1], kube12b: [1, 0], kube15mie: [3, 2] },
  ls60: { kc62: [-1, 4], kf92: [-3, 2], kube10b: [0, -1], kube12b: [-1, -2], kube15mie: [3, 2] },
  lsx: { kc62: [-1, 4], kf92: [-3, 2], kube8b: [3, 2], kube10b: [1, 0], kube12b: [-1, -2], kube15mie: [0, -1], t2: [-1, 0] },
  luxe: { kc62: [-2, 3], kf92: [-5, 0], kube8b: [2, 1], kube10b: [1, 0], kube12b: [-2, -3], kube15mie: [3, 2], t2: [1, 0] }
}
// KEF's own rounding with two subs, where it is not 6 dB.
var TWO = { "ls50 kube8b 1": -3, "luxe kf92 0": -10, "luxe kube12b 0": -7 }

// The EQ fields a preset sets. values: the EQ now (count, adapter); model:
// settings:/kef/host/modelName, a name or a product code.
function apply(preset, values, model) {
  if (preset === "custom") return { subwooferPreset: preset }
  var family = MODELS[String(model || "").toLowerCase().replace(/[^a-z0-9]/g, "")]
  var kw1 = values.isKW1 === true
  var freqs = [95, 80]
  if (family) freqs = FREQS[family][preset] || freqs
  if (preset === "t2" && (family === "lsx" || family === "luxe")) freqs = kw1 ? [95, 80] : [67.5, 62.5]
  var count = values.subwooferCount === undefined ? 1 : values.subwooferCount
  var gain = 0
  // The same level for a sub KEF does not know; none for one that KEF does not
  // offer with this speaker.
  var gains = family && (preset === "other" || (preset === "t2" && family === "ls50") ? [0, 0]
    : preset === "t2" && kw1 ? undefined : GAINS[family][preset])
  if (gains && (count === 1 || count === 2)) {
    gain = gains[kw1 ? 1 : 0]
    if (count === 2) {
      var odd = TWO[family + " " + preset + " " + (kw1 ? 1 : 0)]
      gain = odd === undefined ? gain - 6 : odd
    }
  }
  return {
    subwooferPreset: preset, highPassMode: count !== 0, highPassModeFreq: freqs[0], subOutLPFreq: freqs[1], subwooferGain: gain
  }
}

module.exports = { PRESETS: PRESETS, apply: apply }
