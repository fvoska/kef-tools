"""bin/kef-now-fans against a pretend motherboard: a folder like /sys/class/hwmon."""
import importlib.machinery
import importlib.util
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin", "kef-now-fans")
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("kef_now_fans", HELPER)
spec = importlib.util.spec_from_loader("kef_now_fans", loader)
fans = importlib.util.module_from_spec(spec)
loader.exec_module(fans)


def put(path, value):
    with open(path, "w", encoding="ascii") as f:
        f.write(str(value) + "\n")


def make(folder, speeds, cpu=60, mode=5):
    for name, files in {
        "hwmon0": {"name": "amdgpu", "fan1_input": 900, "pwm1": 90, "pwm1_enable": 2},
        "hwmon1": {"name": "k10temp", "temp1_input": cpu * 1000},
        "hwmon2": dict([("name", "nct6797")] + [(k % n, v) for n, rpm in speeds.items()
                       for k, v in (("fan%d_input", rpm), ("pwm%d", 170), ("pwm%d_enable", mode))]),
    }.items():
        os.makedirs(os.path.join(folder, name))
        for f, v in files.items():
            put(os.path.join(folder, name, f), v)


class Pretend(fans.Board):
    """Its fans follow at once. stubborn: { id: automatic writes that do not help first }."""

    def __init__(self, folder, stubborn=None):
        self.t = 0
        super().__init__(folder, sleep=self.pass_time, now=lambda: self.t)
        self.normal = {f["id"]: f["rpm"] for f in self.fans()}
        self.stubborn = dict(stubborn or {})
        self.events, self.stopped_at = [], None

    def pass_time(self, s):
        self.t += s

    def turn(self, fan, rpm):
        put(self.path(fan, "fan%s_input"), rpm)

    def set_power(self, fan, power):
        ok = super().set_power(fan, power)
        self.turn(fan, power * 5)
        return ok

    def set_mode(self, fan, mode):
        ok = super().set_mode(fan, mode)
        if mode >= 2:
            left = self.stubborn.get(fan, 0)
            self.stubborn[fan] = left - 1
            if left <= 0:
                self.turn(fan, self.normal[fan])
        return ok


class Fans(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = os.path.join(tmp.name, "hwmon")
        self.lines, self.states = [], []

    def board(self, speeds=None, stubborn=None, **more):
        make(self.folder, speeds or {1: 0, 2: 1264, 3: 892}, **more)
        return Pretend(self.folder, stubborn)

    def hold(self, board, wanted, seconds=30):
        self.during = {}

        def released():
            self.during = {f: (board.mode(f), board.power(f)) for f in board.normal}
            return board.t >= seconds
        fans.hold(board, wanted, released, self.lines.append, self.states.append)

    def test_lists_the_boards_fans_that_turn(self):
        self.assertEqual(self.board().fans(), [{"id": "nct6797:2", "connector": 2, "rpm": 1264}, {"id": "nct6797:3", "connector": 3, "rpm": 892}])

    def test_holds_only_the_chosen_ones_and_gives_them_back(self):
        b = self.board()
        self.hold(b, {"nct6797:3": 0})
        self.assertEqual(self.lines, [{"held": ["nct6797:3"], "left": []}, {"ready": True}])
        self.assertEqual(self.during, {"nct6797:2": (5, 170), "nct6797:3": (1, 0)})
        self.assertEqual((b.mode("nct6797:3"), b.rpm("nct6797:3")), (5, 892))
        self.assertEqual(self.states, [{"done": False}, {"ok": True, "slow": [], "full": [], "done": True, "early": ""}])

    def test_a_minimum_is_a_percentage_and_never_faster_than_before(self):
        b = self.board()
        self.hold(b, {"nct6797:2": 30, "nct6797:3": 100})
        self.assertEqual(self.during, {"nct6797:2": (1, 76), "nct6797:3": (1, 170)})

    def test_leaves_what_does_not_turn_or_is_not_automatic(self):
        b = self.board()
        self.hold(b, {"nct6797:1": 0, "nct6797:2": 30, "nct6797:9": 0, "nct6123:1": 0})
        self.assertEqual(self.lines[0], {"held": ["nct6797:2"], "left": ["nct6797:1", "nct6797:9", "nct6123:1"]})
        put(b.path("nct6797:2", "pwm%s_enable"), 1)
        self.lines.clear()
        self.hold(b, {"nct6797:2": 30})
        self.assertEqual(self.lines, [{"error": "none"}])

    def test_writes_automatic_again_when_a_fan_stays_slow(self):
        b = self.board(stubborn={"nct6797:3": 2})
        self.hold(b, {"nct6797:2": 30, "nct6797:3": 0})
        self.assertTrue(self.states[-1]["ok"])
        self.assertEqual(b.rpm("nct6797:3"), 892)

    def test_says_which_did_not_come_back_and_a_still_one_gets_full_power(self):
        b = self.board(stubborn={"nct6797:2": 9, "nct6797:3": 9})
        self.hold(b, {"nct6797:2": 30, "nct6797:3": 0})
        self.assertEqual(self.states[-1], {"ok": False, "slow": ["nct6797:2"], "full": ["nct6797:3"], "done": True, "early": ""})
        self.assertEqual((b.mode("nct6797:3"), b.power("nct6797:3")), (1, 255))

    def test_a_hot_cpu(self):
        b = self.board()
        cpu = os.path.join(b.cpu, "temp1_input")
        sleep = b.sleep

        def warm(s):
            sleep(s)
            if b.t == 10:
                put(cpu, 80000)
        b.sleep = warm
        self.hold(b, {"nct6797:3": 0}, 1000)
        self.assertEqual(self.lines[-1], {"early": "hot"})
        self.assertEqual((b.t, b.mode("nct6797:3"), self.states[-1]["early"]), (10, 5, "hot"))
        self.lines.clear()
        self.hold(b, {"nct6797:3": 0})
        self.assertEqual(self.lines, [{"error": "hot"}])

    def test_no_temperature_no_quiet_fans(self):
        b = self.board()
        os.unlink(os.path.join(b.cpu, "temp1_input"))
        self.hold(b, {"nct6797:3": 0})
        self.assertEqual((self.lines, b.mode("nct6797:3")), ([{"error": "noTemperature"}], 5))

    def test_half_an_hour_at_most(self):
        b = self.board()
        self.hold(b, {"nct6797:3": 0}, 9999)
        self.assertEqual((self.lines[-1], b.t), ({"early": "time"}, 1800))

    def test_an_error_on_the_way_still_gives_them_back(self):
        b = self.board()

        def broken():
            raise RuntimeError("x")
        with self.assertRaises(RuntimeError):
            fans.hold(b, {"nct6797:3": 0}, broken, self.lines.append, self.states.append)
        self.assertEqual(b.mode("nct6797:3"), 5)

    def test_takes_nothing_but_fans_and_percentages(self):
        for bad in ("nct6797:3=101", "nct6797:3", "../x:1=0", "nct6797:3=-1", "amdgpu:1=0", "nct6797:3=0\n"):
            with self.assertRaises(SystemExit, msg=bad):
                fans.parse_wanted([bad])

    def process(self):
        """The root side as a real process, on the pretend board (whose speeds stay as they are)."""
        make(self.folder, {3: 892})
        top = os.path.dirname(self.folder)
        code = ("import sys, importlib.machinery as m, importlib.util as u\n"
                "l = m.SourceFileLoader('f', sys.argv[1]); f = u.module_from_spec(u.spec_from_loader('f', l)); l.exec_module(f)\n"
                "f.hold_as_root(['nct6797:3=0'], f.Board(sys.argv[2]), sys.argv[3] + '/state', sys.argv[3] + '/lock')\n")
        p = subprocess.Popen([sys.executable, "-B", "-c", code, HELPER, self.folder, top], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(p.stdout.close)
        self.addCleanup(p.stdin.close)
        self.addCleanup(p.kill)
        self.assertIn(b"held", p.stdout.readline())
        mode = os.path.join(self.folder, "hwmon2", "pwm3_enable")

        def automatic():
            with open(mode, encoding="ascii") as f:
                return f.read().strip() == "5"
        self.assertFalse(automatic())
        return p, automatic, os.path.join(top, "state")

    def test_given_back_when_the_plugin_is_gone(self):
        p, automatic, state = self.process()
        p.stdin.close()
        p.wait(10)
        self.assertTrue(automatic())
        self.assertEqual(fans.result(state)["early"], "")

    def test_given_back_when_the_helper_is_killed(self):
        p, automatic, state = self.process()
        p.send_signal(signal.SIGKILL)
        p.wait(10)
        self.assertEqual(fans.result(state, 10)["early"], "killed")
        self.assertTrue(automatic())

    def test_result_waits_and_gives_up(self):
        path = os.path.join(os.path.dirname(self.folder), "state")
        fans.save_state({"done": False}, path)
        start = time.monotonic()
        self.assertEqual(fans.result(path, 1)["error"], "timeout")
        self.assertLess(time.monotonic() - start, 5)


if __name__ == "__main__":
    unittest.main()
