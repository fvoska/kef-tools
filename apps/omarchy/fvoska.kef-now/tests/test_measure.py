"""Tests for bin/kef-now-measure (no sound, no speaker): python3 -m unittest."""

import contextlib
import http.server
import importlib.machinery
import importlib.util
import io
import json
import math
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import signed_speaker  # noqa: E402

_path = os.path.join(HERE, "..", "bin", "kef-now-measure")
_loader = importlib.machinery.SourceFileLoader("kef_now_measure", _path)
_spec = importlib.util.spec_from_loader("kef_now_measure", _loader)
measure = importlib.util.module_from_spec(_spec)
_loader.exec_module(measure)

UMIK = os.path.join(HERE, "fixtures", "umik-1")
A = measure.load_assumptions(os.devnull)[0]
RATE = A["sampleRate"]


def curve(freqs):
    """The room's response in dB: a +8 dB mode at 60 Hz, a -6 dB dip at 300, a falling top."""
    f = np.maximum(np.asarray(freqs, float), 1)
    octaves = lambda c: np.log2(f / c)
    return 8 * np.exp(-((octaves(60) * 4) ** 2)) - 6 * np.exp(-((octaves(300) * 3) ** 2)) - 4 / (1 + (5000 / f) ** 2)


def room(sweep, delay=0.12, noise=0.0, gain=0.1, drift=0.0, slam=None, seed=1):
    """What a mic in that room hears of `sweep`."""
    rng = np.random.default_rng(seed)
    total = int(delay * RATE) + len(sweep) + int(A["sweepTailSeconds"] * RATE)
    size = 1 << math.ceil(math.log2(total * 2))
    # Minimum phase, as a real speaker in a room nearly is: no sound before the sound.
    log = np.log(10) / 20 * curve(np.fft.rfftfreq(size, 1 / RATE))
    cepstrum = np.fft.irfft(log, size)
    cepstrum[1 : size // 2] *= 2
    cepstrum[size // 2 + 1 :] = 0
    spectrum = np.fft.rfft(sweep, size) * np.exp(np.fft.rfft(cepstrum))
    if drift:
        # Read between samples of an 8 times finer copy.
        x = np.interp(np.arange(size) * (1 + drift) * 8, np.arange(size * 8), np.fft.irfft(spectrum, size * 8) * 8)
    else:
        x = np.fft.irfft(spectrum, size)
    y = np.roll(x, int(delay * RATE))[:total] * gain
    y += rng.standard_normal(total) * noise
    if slam is not None:
        at = int(slam * RATE)
        y[at : at + 4000] += rng.standard_normal(4000) * 0.2 * np.exp(-np.arange(4000) / 800)
    return y


def error(answer, low=30, high=18000):
    """The largest difference to the true curve, level aside."""
    band = [(d, t) for f, d, t in zip(measure.FREQS, answer["db"], curve(measure.FREQS)) if low <= f <= high]
    diff = np.array([d - t for d, t in band])
    return float(np.max(np.abs(diff - np.median(diff))))


class Analysis(unittest.TestCase):
    def setUp(self):
        self.sweep = measure.make_sweep(A, -20)

    def test_the_rooms_response_comes_back(self):
        r = measure.analyze(room(self.sweep, noise=1e-5), self.sweep, A)
        self.assertLess(error(r), 0.1)
        self.assertEqual(r["delayMs"], 120)
        self.assertGreater(r["snrDb"], 40)

    def test_the_sweeps_level_does_not_matter(self):
        quiet = measure.make_sweep(A, -34)
        a = measure.analyze(room(self.sweep), self.sweep, A)["db"]
        b = measure.analyze(room(quiet), quiet, A)["db"]
        self.assertLess(max(abs(x - y) for x, y in zip(a[12:-12], b[12:-12])), 0.1)

    def test_the_mic_and_the_speaker_have_their_own_clocks(self):
        r = measure.analyze(room(self.sweep, drift=50e-6), self.sweep, A)
        self.assertLess(error(r, high=12000), 0.6)

    def test_noise_lowers_the_snr_and_a_slammed_door_too(self):
        clean = measure.analyze(room(self.sweep, noise=1e-5), self.sweep, A)["snrDb"]
        noisy = measure.analyze(room(self.sweep, noise=2e-3), self.sweep, A)["snrDb"]
        slam = measure.analyze(room(self.sweep, noise=1e-5, slam=2.0), self.sweep, A)["snrDb"]
        self.assertLess(noisy, clean - 20)
        self.assertLess(slam, clean - 20)

    def test_the_calibration_file_is_taken_off(self):
        cal = {"points": [(20, 0.0), (1000, 0.0), (10000, 3.0), (20000, 3.0)]}
        plain = measure.analyze(room(self.sweep), self.sweep, A)["db"]
        corrected = measure.analyze(room(self.sweep), self.sweep, A, cal)["db"]
        at = min(range(240), key=lambda i: abs(measure.FREQS[i] - 12000))
        self.assertAlmostEqual(plain[at] - corrected[at], 3.0, places=1)
        self.assertAlmostEqual(plain[60], corrected[60], places=1)

    def assertProblem(self, code, recording):
        with self.assertRaises(measure.Problem) as c:
            measure.analyze(recording, self.sweep, A)
        self.assertEqual(c.exception.answer["error"], code)

    def test_a_bad_recording_is_refused(self):
        y = room(self.sweep)
        self.assertProblem("silent", y * 0)
        self.assertProblem("clipped", np.clip(y * 50, -1, 1))
        self.assertProblem("notHeard", np.random.default_rng(2).standard_normal(len(y)) * 0.01)
        self.assertProblem("record", y[: len(self.sweep) // 2])

    def test_too_late_to_analyse(self):
        self.assertProblem("record", room(self.sweep, delay=1.2)[: len(self.sweep) + int(1.4 * RATE)])


class LiveCurve(unittest.TestCase):
    def follow(self, recording, cal=None, every=0.04):
        """Feeds a recording as it grows, 40 ms at a time -> the curve, and when each part came."""
        sweep = measure.make_sweep(A, -20)
        live, db, times = measure.Live(sweep, A, cal), [], []
        for end in range(0, len(recording), int(RATE * every)):
            first, new = live.feed(recording[:end])
            self.assertEqual(first, len(db))
            db += new
            times += [end / RATE] * len(new)
        return db, times

    def test_the_curve_grows_with_the_sweep_and_is_close_to_the_final_one(self):
        sweep = measure.make_sweep(A, -20)
        y = room(sweep, delay=0.35, noise=1e-5)
        db, times = self.follow(y)
        self.assertEqual(len(db), 240)
        final = measure.analyze(y, sweep, A)["db"]
        off = [abs(x - z) for x, z, f in zip(db, final, measure.FREQS) if 40 < f < 15000]
        self.assertLess(max(off), 2.5)
        self.assertLess(sum(off) / len(off), 0.5)
        # Each frequency shows within a quarter of a second of being played.
        k = A["sweepSeconds"] / math.log(A["sweepRangeHz"][1] / A["sweepRangeHz"][0])
        for f, t in list(zip(measure.FREQS, times))[60:]:
            self.assertLess(t - (0.35 + k * math.log(f / A["sweepRangeHz"][0])), 0.25)

    def test_nothing_is_drawn_from_noise(self):
        for seed in range(2):
            db, _ = self.follow(np.random.default_rng(seed).standard_normal(RATE * 6) * 0.01, every=0.3)
            self.assertEqual(db, [])

    def test_a_bass_sweep(self):
        a = dict(A, sweepRangeHz=[18, 1000], sweepSeconds=3)
        sweep = measure.make_sweep(a, -20)
        y = room(sweep, noise=1e-5)
        r = measure.analyze(y, sweep, a)
        low = [(d, t) for f, d, t in zip(measure.FREQS, r["db"], curve(measure.FREQS)) if 25 < f < 800]
        offset = np.median([d - t for d, t in low])
        self.assertLess(max(abs(d - t - offset) for d, t in low), 0.3)
        self.assertGreater(r["snrDb"], 40)
        self.assertEqual(r["db"][-1], r["db"][140])
        live = measure.Live(sweep, a)
        self.assertEqual(len(live.feed(y)[1]), sum(f < 1000 for f in measure.FREQS))


class Files(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def write(self, name, text, mode="w"):
        path = os.path.join(self.dir.name, name)
        with open(path, mode) as f:
            f.write(text)
        return path

    def run_command(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            measure.main(list(argv))
        return json.loads(out.getvalue())

    def test_a_minidsp_file(self):
        path = self.write("7001234_90deg.txt", '"Sens Factor =-1.378dB, SERNO: 7001234"\n10.054\t-5.2\n1000\t0.0\n20016.8\t2.31\n')
        keep = os.path.join(self.dir.name, "mic")
        r = self.run_command("cal", path, "--keep-in", keep)
        self.assertEqual((r["serial"], r["sensitivity"], r["count"], r["up"]), ("7001234", -1.378, 3, True))
        self.assertEqual(r["path"], os.path.join(os.path.realpath(keep), "7001234_90deg.txt"))
        self.assertTrue(os.path.exists(r["path"]))
        # Again, from the copy itself.
        self.assertTrue(self.run_command("cal", r["path"], "--keep-in", keep)["ok"])

    def test_the_owners_umik_1_files(self):
        """miniDSP's real files for one UMIK-1: straight ahead, and pointing up."""
        ahead = self.run_command("cal", UMIK + "/7154737.txt", "--keep-in", self.dir.name)
        up = self.run_command("cal", UMIK + "/7154737_90deg.txt", "--keep-in", self.dir.name)
        for r, name, is_up in ((ahead, "7154737.txt", False), (up, "7154737_90deg.txt", True)):
            self.assertEqual((r["ok"], r["name"], r["serial"], r["sensitivity"], r["count"], r["up"]),
                             (True, name, "7154737", -0.544, 615, is_up))
            self.assertEqual((r["from"], r["to"]), (10.054, 20016.816))
            with open(os.path.join(UMIK, name), "rb") as a, open(r["path"], "rb") as b:
                self.assertEqual(a.read(), b.read())
        # Renamed, the 90 degree file still says what it is.
        path = self.write("umik.txt", open(UMIK + "/7154737_90deg.txt", newline="").read())
        self.assertTrue(self.run_command("cal", path)["up"])

    def test_the_owners_files_correct_the_treble_the_right_way(self):
        """The mic turned to the ceiling hears less treble; its file gives it back."""
        sweep = measure.make_sweep(A, -20)
        ahead = measure.read_calibration(UMIK + "/7154737.txt")
        up = measure.read_calibration(UMIK + "/7154737_90deg.txt")
        for cal in (ahead, up):
            # What a mic with this very response records of the room.
            size = 1 << 20
            y = room(sweep)
            grid = np.interp(np.log(np.maximum(np.fft.rfftfreq(size, 1 / RATE), 1)), [math.log(p[0]) for p in cal["points"]], [p[1] for p in cal["points"]])
            heard = np.fft.irfft(np.fft.rfft(y, size) * 10 ** (grid / 20), size)[: len(y)]
            self.assertLess(error(measure.analyze(heard, sweep, A, cal)), 0.15, cal["name"])
        # With the wrong file of the two, the top is off by what they differ in.
        self.assertGreater(error(measure.analyze(heard, sweep, A, ahead)), 3)
        self.assertGreater(measure.on_grid(ahead["points"])[-1] - measure.on_grid(up["points"])[-1], 5)

    def test_other_layouts(self):
        path = self.write("rew.txt", "* Measurement\r\n* Freq(Hz) SPL(dB) Phase\r\n20.0 70.5 12.1\r\n40.0, 71.0, 3\r\n")
        self.assertEqual(measure.read_curve(path)[0], [(20.0, 70.5), (40.0, 71.0)])

    def test_files_that_are_not_curves(self):
        for name, text, mode in (("a.txt", "hello\n", "w"), ("b.txt", "100 1\n", "w"), ("c.wav", b"RIFF\0\0", "wb"), ("d", "", "w")):
            self.assertEqual(self.run_command("cal", self.write(name, text, mode))["error"], "file", name)
        self.assertEqual(self.run_command("target", "/nowhere/x.txt")["error"], "file")

    def test_a_target_is_read_at_our_frequencies(self):
        r = self.run_command("target", self.write("My house.txt", "20 6\n200 0\n20000 -6\n"))
        self.assertEqual((r["name"], len(r["db"]), r["db"][0]), ("My house", 240, 6.0))
        self.assertAlmostEqual(r["db"][int(24 * math.log2(100))], -3.0, delta=0.05)

    def test_wav_files_survive_a_round_trip_and_an_unfinished_header(self):
        x = np.linspace(-0.5, 0.5, 1000).reshape(-1, 2)
        path = os.path.join(self.dir.name, "x.wav")
        measure.write_wav(path, x, RATE)
        y, rate = measure.read_wav(path)
        self.assertEqual(rate, RATE)
        self.assertLess(np.abs(x - y).max(), 1e-6)
        with open(path, "r+b") as f:
            f.seek(40)
            f.write(b"\0\0\0\0")
        self.assertEqual(len(measure.read_wav(path)[0]), 500)

    def test_old_recordings_are_removed_and_kept_ones_can_be_analysed_again(self):
        sweep = measure.make_sweep(A, -20)
        with mock.patch.object(measure, "SWEEPS_DIR", os.path.join(self.dir.name, "sweeps")):
            info = {"level": -20, "channel": "left", "sweep": {k: A[k] for k in ("sampleRate", "sweepSeconds", "sweepRangeHz")}}
            for i in range(4):
                last = measure.keep_recording(room(sweep), dict(A, keepRecordings=2), dict(info, label=f"n{i}"))
            self.assertEqual(len(os.listdir(measure.SWEEPS_DIR)), 4)
        r = self.run_command("analyze", last)
        self.assertEqual(r["label"], "n3")
        self.assertLess(error(r), 0.5)


class Assumptions(unittest.TestCase):
    def test_the_users_file_overrides_and_bad_entries_are_named(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump({"windowMs": 250, "micMatch": 5, "nope": 1, "testLevels": {"desk": [-3]}, "keepRecordings": True}, f)
            f.flush()
            a, problems = measure.load_assumptions(f.name)
        self.assertEqual((a["windowMs"], a["micMatch"], a["testLevels"]["desk"], a["testLevels"]["wall"]), (250, "umik", [-3], [-5, -10]))
        self.assertEqual(len(problems), 3)


class Devices(unittest.TestCase):
    def look(self, dump):
        done = mock.Mock(stdout=(dump if isinstance(dump, str) else json.dumps(dump)).encode())
        with mock.patch.object(measure.subprocess, "run", return_value=done), mock.patch.object(measure.shutil, "which", return_value="/x"):
            return measure.list_devices(A)

    @staticmethod
    def node(i, kind, name, label="", state="suspended", **props):
        return {"id": i, "type": "PipeWire:Interface:Node", "info": {"state": state, "props": dict(
            {"media.class": kind, "node.name": name, "node.description": label or name}, **{k.replace("_", "."): v for k, v in props.items()})}}

    @staticmethod
    def link(i, a, b):
        return {"id": i, "type": "PipeWire:Interface:Link", "info": {"output-node-id": a, "input-node-id": b}}

    def fixture(self, name):
        with open(os.path.join(HERE, "fixtures", "pipewire", name), encoding="utf-8") as f:
            return self.look(json.load(f))

    def test_mics_and_outputs_are_found_by_name(self):
        n = self.node
        r = self.look([n(1, "Audio/Source", "alsa_input.usb-miniDSP_Umik-1", "Umik-1 Mono"), n(2, "Audio/Source", "webcam", "Webcam"),
                       n(3, "Audio/Sink", "alsa_output.usb-KEF_LSX_II_LT", "KEF LSX II LT"), n(4, "Audio/Sink", "raop_sink.KEF", "KEF LSX II LT"),
                       n(5, "Stream/Output/Audio", "x"), {"id": 6, "type": "PipeWire:Interface:Node", "info": None}])
        self.assertEqual([(d["label"], d["match"]) for d in r["sources"]], [("Umik-1 Mono", True), ("Webcam", False)])
        # The same speaker over AirPlay is there, but not picked.
        self.assertEqual([d["match"] for d in r["sinks"]], [True, False])
        self.assertEqual(r["effects"], [])

    def test_volume_mute_and_what_plays(self):
        def sink(i, volumes, mute):
            s = self.node(i, "Audio/Sink", f"kef{i}")
            s["info"]["params"] = {"Props": [{"channelVolumes": volumes, "mute": mute}]}
            return s
        sinks = self.look([sink(1, [0.064, 0.064], False), sink(2, [1.0, 1.0], True), sink(3, [], False),
                           self.node(9, "Stream/Output/Audio", "ff", state="running", application_name="Firefox"),
                           self.node(8, "Stream/Output/Audio", "q", state="idle", application_name="Quiet"), self.link(5, 9, 1), self.link(6, 8, 2)])["sinks"]
        self.assertEqual([(d["volumeDb"], d["muted"], d["playing"]) for d in sinks], [(-23.9, False, ["Firefox"]), (0.0, True, []), (None, False, [])])

    def test_the_real_easyeffects(self):
        """Dumps of EasyEffects 7.1.6 on PipeWire 1.0.5, with and without music."""
        idle, music = self.fixture("easyeffects-idle.json"), self.fixture("easyeffects-music.json")
        kef = [next(d for d in r["sinks"] if "KEF" in d["name"]) for r in (idle, music)]
        self.assertEqual([d["filters"] for d in kef], [["EasyEffects"], ["EasyEffects"]])
        self.assertEqual([r["effects"] for r in (idle, music)], [["EasyEffects"], ["EasyEffects"]])
        # The player is found behind it.
        self.assertEqual([d["playing"] for d in kef], [[], ["pw-play"]])
        self.assertTrue(all(d["match"] for d in kef))

    def test_a_filter_without_a_known_name(self):
        """PipeWire's own filter-chain, called "KEF EQ" by its user: it is on the
        way to the speaker, and its output is not taken for the speaker."""
        n = self.node
        r = self.look([n(1, "Audio/Sink", "alsa_output.usb-KEF", "KEF LSX II LT", "running"),
                       n(2, "Audio/Sink", "effect_input.eq", "KEF EQ", "running", **{"node_link-group": "filter-chain-7"}),
                       n(3, "Stream/Output/Audio", "effect_output.eq", "KEF EQ output", "running", **{"node_link-group": "filter-chain-7"}),
                       n(4, "Stream/Output/Audio", "spotify", state="running", application_name="Spotify"), self.link(10, 3, 1), self.link(11, 4, 2)])
        kef, own = r["sinks"]
        self.assertEqual((kef["filters"], kef["playing"], kef["match"], own["match"]), (["KEF EQ"], ["Spotify"], True, False))
        self.assertEqual(r["effects"], [])

    def test_a_graph_that_changes_while_it_is_read(self):
        n = self.node
        first = [n(1, "Audio/Sink", "alsa_output.usb-KEF"), n(2, "Audio/Sink", "gone"), n(3, "Stream/Output/Audio", "p", state="idle")]
        text = json.dumps(first) + "\n" + json.dumps([{"id": 2, "info": None}, n(3, "Stream/Output/Audio", "p", state="running"), self.link(4, 3, 1)]) + "\n[ ]\n"
        r = self.look(text)
        self.assertEqual([(d["name"], d["playing"]) for d in r["sinks"]], [("alsa_output.usb-KEF", ["p"])])

    def test_garbage_is_an_answer_not_a_crash(self):
        with self.assertRaises(measure.Problem) as c:
            self.look("[{")
        self.assertEqual(c.exception.answer["error"], "noTools")


class Measurements(unittest.TestCase):
    def test_a_file_is_written_whole_and_read(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "room.json")
            self.assertEqual(measure.write_file(path, '{"a": 1}'), {"ok": True, "path": os.path.realpath(path)})
            self.assertEqual(measure.read_file(path), {"ok": True, "file": {"a": 1}})
            for bad in (lambda: measure.write_file(path, "half {"), lambda: measure.write_file(os.path.join(d, "no", "x.json"), "{}"),
                        lambda: measure.read_file(os.path.join(d, "none.json"))):
                self.assertRaises(measure.Problem, bad)
            self.assertEqual(measure.read_file(path)["file"], {"a": 1})
            self.assertEqual(os.listdir(d), ["room.json"])

    def test_forget_deletes_the_recordings_and_nothing_else(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(measure, "SWEEPS_DIR", d):
            for n in ("20261226-234318-sub-80-80-normal.wav", "20261226-234318-sub-80-80-normal.json", "mine.wav", "notes.txt"):
                open(os.path.join(d, n), "w").close()
            self.assertEqual(measure.forget_recordings(), {"ok": True, "deleted": 1})
            self.assertEqual(sorted(os.listdir(d)), ["mine.wav", "notes.txt"])
        with mock.patch.object(measure, "SWEEPS_DIR", "/does/not/exist"):
            self.assertEqual(measure.forget_recordings()["deleted"], 0)


class PortAudio(unittest.TestCase):
    """Playing and recording as on a Mac, with the pretend devices in host/fake."""

    def setUp(self):
        sys.path.insert(0, os.path.join(HERE, "host", "fake"))
        self.addCleanup(sys.path.remove, os.path.join(HERE, "host", "fake"))
        self.addCleanup(sys.modules.pop, "sounddevice", None)
        sys.modules.pop("sounddevice", None)
        import sounddevice
        self.sd = sounddevice
        self.a = dict(A, sweepSeconds=1, sweepTailSeconds=0.3, keepRecordings=0)
        self.mac = {"system_profiler": "{}", "osascript": "false\n"}
        for name, value in (("PORTAUDIO", True), ("ask_mac", lambda tool, *_: self.mac[tool])):
            p = mock.patch.object(measure, name, value)
            p.start()
            self.addCleanup(p.stop)

    def test_devices(self):
        d = measure.list_devices(self.a)
        self.assertEqual([x["name"] for x in d["sources"] if x["match"]], ["Umik-1  Gain: 18dB"])
        self.assertEqual([x["name"] for x in d["sinks"] if x["match"]], ["LSX II LT"])
        self.assertFalse(any(x["muted"] for x in d["sinks"]))

    def test_the_kef_over_airplay_is_not_picked(self):
        def seen(*transports):
            self.mac["system_profiler"] = json.dumps({"SPAudioDataType": [{"_items": [
                {"_name": "LSX II LT", "coreaudio_device_transport": "coreaudio_device_type_" + t} for t in transports]}]})
            return [x["match"] for x in measure.list_devices(self.a)["sinks"] if x["name"] == "LSX II LT"]
        self.assertEqual(seen("airplay"), [False])
        self.assertEqual(seen("usb"), [True])
        self.assertEqual(seen("airplay", "usb"), [True])

    def test_a_muted_default_output(self):
        self.mac["osascript"] = "true\n"
        muted = {x["name"]: x["muted"] for x in measure.list_devices(self.a)["sinks"]}
        self.assertEqual(muted, {"MacBook Pro Speakers": True, "LSX II LT": False})

    def test_a_sweep(self):
        for channel in ("left", "both"):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                r = measure.run_sweep(self.a, "Umik-1  Gain: 18dB", "LSX II LT", channel, -30, live=True)
            self.assertTrue(r["ok"])
            self.assertGreaterEqual(r["delayMs"], 100)
            band = [d for f, d in zip(measure.FREQS, r["db"]) if 40 < f < 15000]
            self.assertLess(max(band) - min(band), 0.5)
            self.assertIn('"live"', out.getvalue())

    def test_a_gap_in_the_recording_is_an_error(self):
        self.sd.gap = True
        with self.assertRaises(measure.Problem) as p:
            measure.run_sweep(self.a, "Umik-1  Gain: 18dB", "LSX II LT", "left", -30)
        self.assertEqual(p.exception.answer["error"], "record")

    def test_a_device_that_is_gone(self):
        with self.assertRaises(measure.Problem) as p:
            measure.run_sweep(self.a, "Umik-1  Gain: 18dB", "Gone", "left", -30)
        self.assertEqual(p.exception.answer["error"], "noDevice")


class FakeSpeaker(http.server.BaseHTTPRequestHandler):
    """Takes an EQ write at once and applies it. refuse: decimals it wants."""
    eq = {}
    want_nulls = False
    inputs = {}
    plain_status = 0  # what a plain change gets, if not taken
    writes = []

    def log_message(self, *args):
        pass

    def send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = measure.urllib.parse.parse_qs(measure.urllib.parse.urlparse(self.path).query)["path"][0]
        if path == "kef:eqProfile/v2":
            return self.send(200, [{"type": "kefEqProfileV2", "kefEqProfileV2": FakeSpeaker.eq}])
        if path == "settings:/kef/play/physicalSource":
            return self.send(200, [{"type": "kefPhysicalSource", "kefPhysicalSource": "usb"}])
        if path == "settings:/kef/dedicatedEqProfiles" and FakeSpeaker.inputs:
            return self.send(200, {"rowsCount": 2, "rows": [{"path": path + "/" + k, "value": {"type": "kefEqProfileV2", "kefEqProfileV2": {"profileName": n}}}
                                                            for k, n in FakeSpeaker.inputs.items()]})
        if path.startswith("settings:/"):
            return self.send(200, [{"type": "string_", "string_": "2.1.86"}])
        self.send(500, {"error": "invalidPath"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        fields = body["value"]["kefEqProfileV2"]
        if FakeSpeaker.plain_status:
            return self.send(FakeSpeaker.plain_status, {"error": {"message": "Forbidden", "title": "Error", "name": "error"}})
        if FakeSpeaker.want_nulls and "isCalibrated" not in fields:
            return self.send(400, "bad")
        FakeSpeaker.writes.append(fields)
        FakeSpeaker.eq = {k: v for k, v in fields.items() if v is not None}
        self.send(200, True)


class Check(unittest.TestCase):
    def setUp(self):
        FakeSpeaker.eq = {"trebleAmount": 0.5, "deskMode": True, "deskModeSetting": -3, "odd": "kept"}
        FakeSpeaker.writes = []
        FakeSpeaker.want_nulls = False
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeSpeaker)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.host = f"127.0.0.1:{server.server_port}"

    def run_check(self, *argv):
        out = io.StringIO()
        ok = {"match": True, "volumeDb": 0, "muted": False}
        devices = {"ok": True, "sources": [dict(ok, name="umik", label="UMIK-1")], "sinks": [dict(ok, name="kef", label="KEF", playing=[])]}
        with mock.patch.object(measure, "list_devices", return_value=devices), contextlib.redirect_stdout(out), \
                mock.patch.object(measure, "load_assumptions", return_value=(dict(A, eqSettleMs=1), [])):
            code = measure.main(["check", "--host", self.host, *argv])
        return code, out.getvalue()

    def test_reading_changes_nothing(self):
        code, text = self.run_check()
        self.assertEqual((code, FakeSpeaker.writes), (0, []))
        self.assertIn("Nothing to change.", text)

    def test_the_profiles_of_the_inputs_are_named(self):
        self.assertIn("does not list the profiles of its inputs", self.run_check()[1])
        FakeSpeaker.inputs = {"usb": "Expert", "tv": ""}
        self.addCleanup(setattr, FakeSpeaker, "inputs", {})
        self.assertIn("usb: Expert, tv: (no name)", self.run_check()[1])

    def test_a_change_is_tried_and_taken_back(self):
        code, text = self.run_check("--write")
        self.assertEqual(code, 0, text)
        self.assertEqual([w["trebleAmount"] for w in FakeSpeaker.writes], [0.25, 0.5])
        self.assertEqual(FakeSpeaker.eq, {"trebleAmount": 0.5, "deskMode": True, "deskModeSetting": -3, "odd": "kept"})

    def test_the_way_that_works_is_printed(self):
        FakeSpeaker.want_nulls = True
        code, text = self.run_check("--write")
        self.assertEqual(code, 1)
        self.assertIn('"eqNullFields": [\n    "subwooferOutHotfix",\n    "isCalibrated"\n  ]', text)

    def test_sweeps_find_a_desk_mode_that_is_not_flat_at_zero_and_the_eq_returns(self):
        def sweep(a, source, sink, channel, level, cal, label, live=False):
            eq = FakeSpeaker.eq
            db = [0.0] * 240
            for i, f in enumerate(measure.FREQS):
                db[i] += eq["trebleAmount"] if f > 4000 else 0
                db[i] -= 3 if eq["deskMode"] and 100 < f < 400 else 0
            return {"ok": True, "db": db, "snrDb": 45 + level, "peakDb": level - 20, "delayMs": 100}
        with mock.patch.object(measure, "run_sweep", side_effect=sweep):
            code, text = self.run_check("--sound")
        self.assertIn('"testLevels": {\n    "desk": [\n      0,', text)
        self.assertIn("your EQ is back", text)
        self.assertEqual(FakeSpeaker.eq["trebleAmount"], 0.5)
        self.assertEqual(FakeSpeaker.eq["deskMode"], True)

    def test_a_speaker_that_wants_signed_changes(self):
        FakeSpeaker.plain_status = 401
        self.addCleanup(setattr, FakeSpeaker, "plain_status", 0)
        with tempfile.TemporaryDirectory() as folder:
            secure, ca = signed_speaker.start(folder)
            self.addCleanup(secure.server_close)
            self.addCleanup(secure.shutdown)
            secure.apply = lambda ask: setattr(FakeSpeaker, "eq", ask["value"]["kefEqProfileV2"])
            real = measure.signing()
            who = (real.identity(os.devnull)[0], secure.server_port)
            here = mock.Mock(answer=lambda ask: real.answer(dict(ask, host="127.0.0.1"), ca, who))
            with mock.patch.object(measure, "signing", return_value=here):
                code, text = self.run_check("--write")
                self.assertEqual(code, 0, text)
                self.assertIn("this firmware takes only signed changes; KEF Now signs them", text)
                self.assertIn("the treble is back as it was", text)
                self.assertEqual([json.loads(b)["value"]["kefEqProfileV2"]["trebleAmount"] for b in secure.took], [0.25, 0.5])
                self.assertEqual(secure.log.count("webserver:addUser"), 1)
                secure.refuse = True
                code, text = self.run_check("--write")
            self.assertEqual(code, 1)
            self.assertIn("signed, and still refused", text)
            self.assertIn("(HTTP 401), signed ones too", text)

    def test_no_answer(self):
        self.host = "127.0.0.1:9"
        code, text = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn("no answer", text)


if __name__ == "__main__":
    unittest.main()
