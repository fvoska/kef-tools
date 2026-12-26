// What each setting does to a plain speaker: the default until it is measured
// in the room. Rough shapes with the numbers of assumptions.json's
// typicalEffects; a suggestion never uses them.
var curves = require("./curves.js")

function below(f, hz) { return 1 / (1 + Math.pow(f / hz, 2)) }

// What `level` of a setting adds, in dB, against the setting being off.
// numbers: assumptions typicalEffects.
function typical(axis, level, numbers) {
  var n = numbers[axis]
  return curves.FREQS.map(function (f) {
    switch (axis) {
    // Half the cut is left `octaves` away from the middle.
    case "desk": return level * Math.pow(2, -Math.pow(Math.log(f / n.hz) / Math.LN2 / n.octaves, 2))
    case "wall": return level * below(f, n.hz)
    case "treble": return level * (1 - below(f, n.hz))
    case "bass": return (level === "less" ? n.less : level === "extra" ? n.extra : 0) * below(f, n.hz)
    case "sub": return level * below(f, n.hz)
    }
    return 0
  })
}

module.exports = { typical: typical }
