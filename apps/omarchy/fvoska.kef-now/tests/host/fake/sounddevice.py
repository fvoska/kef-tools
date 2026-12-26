"""A stand-in for Python's sounddevice: a KEF and a UMIK-1 in a room where the
mic hears the speaker 120 ms late. No sound, and about 15 times faster."""
import collections
import threading
import time

import numpy as np

BLOCK = 1024
DEVICES = [
    {"name": "MacBook Pro Microphone", "max_input_channels": 1, "max_output_channels": 0},
    {"name": "Umik-1  Gain: 18dB", "max_input_channels": 2, "max_output_channels": 0},
    {"name": "MacBook Pro Speakers", "max_input_channels": 0, "max_output_channels": 2},
    {"name": "LSX II LT", "max_input_channels": 0, "max_output_channels": 2},
]
gap = False  # a test sets it: the recording loses something once
_out = None


class PortAudioError(Exception):
    pass


class CallbackStop(Exception):
    pass


class default:
    device = [0, 2]


def query_devices():
    return DEVICES


class Status:
    def __init__(self, lost=False):
        self.input_overflow, self.output_underflow = lost, False


class OutputStream:
    def __init__(self, device, channels, callback, finished_callback, samplerate, dtype, latency):
        assert DEVICES[device]["max_output_channels"] >= channels
        self.callback, self.finished = callback, finished_callback

    def __enter__(self):
        global _out
        _out = self

    def __exit__(self, *_):
        global _out
        _out = None

    def pull(self):
        block = np.zeros((BLOCK, 2), np.float32)
        try:
            self.callback(block, BLOCK, None, Status())
        except CallbackStop:
            global _out
            _out = None
            self.finished()
        return block


class InputStream:
    def __init__(self, device, channels, callback, samplerate, dtype, latency):
        assert DEVICES[device]["max_input_channels"] >= channels
        self.callback, self.on = callback, True
        self.air = collections.deque([np.zeros(BLOCK, np.float32)] * round(0.12 * samplerate / BLOCK))
        self.thread = threading.Thread(target=self.run, daemon=True)

    def __enter__(self):
        self.thread.start()

    def __exit__(self, *_):
        self.on = False
        self.thread.join()

    def run(self):
        rng, lost = np.random.default_rng(2), gap
        while self.on:
            out = _out
            self.air.append(out.pull().sum(axis=1) if out else np.zeros(BLOCK, np.float32))
            heard = self.air.popleft() * 0.1 + rng.standard_normal(BLOCK).astype(np.float32) * 1e-6
            self.callback(heard.reshape(-1, 1), BLOCK, None, Status(lost and out is not None))
            time.sleep(BLOCK / 48000 / 15)
