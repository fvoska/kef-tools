"""Tests for bin/kef-now-roon's protocol code (no network): python3 -m unittest."""

import importlib.machinery
import importlib.util
import json
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
_path = os.path.join(HERE, "..", "bin", "kef-now-roon")
_loader = importlib.machinery.SourceFileLoader("kef_now_roon", _path)
_spec = importlib.util.spec_from_loader("kef_now_roon", _loader)
roon = importlib.util.module_from_spec(_spec)
_loader.exec_module(roon)


class Sood(unittest.TestCase):
    def test_round_trip_with_null(self):
        data = roon.sood_encode("R", [("service_id", roon.ROON_SERVICE_ID), ("http_port", "9330"), ("x", None)])
        kind, props = roon.sood_parse(data)
        self.assertEqual(kind, "R")
        self.assertEqual(props, {"service_id": roon.ROON_SERVICE_ID, "http_port": "9330", "x": None})

    def test_rejects_garbage(self):
        self.assertIsNone(roon.sood_parse(b"NOPE\x02R"))
        self.assertIsNone(roon.sood_parse(b"SOOD\x02R\x05ab"))  # name longer than the packet

    def test_endpoint_from_reply(self):
        props = {"service_id": roon.ROON_SERVICE_ID, "http_port": "9330", "unique_id": "c1", "name": "nucbuntu"}
        self.assertEqual(roon.endpoint_from_reply(props, "192.168.1.41"),
                         {"host": "192.168.1.41", "port": 9330, "id": "c1", "name": "nucbuntu"})
        self.assertEqual(roon.endpoint_from_reply(dict(props, _replyaddr="10.0.0.5"), "x")["host"], "10.0.0.5")
        self.assertIsNone(roon.endpoint_from_reply(dict(props, service_id="other"), "x"))
        self.assertIsNone(roon.endpoint_from_reply(dict(props, http_port="nan"), "x"))

    def test_manual_address(self):
        self.assertEqual(roon.manual_endpoint("192.168.1.41")["port"], 9330)
        self.assertEqual(roon.manual_endpoint("core.local:9331")["port"], 9331)
        self.assertIsNone(roon.manual_endpoint("core.local:0"))
        self.assertIsNone(roon.manual_endpoint(""))


class Moo(unittest.TestCase):
    def test_round_trip(self):
        data = roon.moo_encode("REQUEST", "com.roonlabs.transport:2/control", 7, {"control": "playpause"})
        self.assertTrue(data.startswith(b"MOO/1 REQUEST com.roonlabs.transport:2/control\nRequest-Id: 7\n"))
        self.assertEqual(roon.moo_parse(data), ("REQUEST", "com.roonlabs.transport:2/control", 7, {"control": "playpause"}))

    def test_without_body(self):
        self.assertEqual(roon.moo_parse(b"MOO/1 COMPLETE Success\nRequest-Id: 3\n\n"), ("COMPLETE", "Success", 3, None))

    def test_rejects_malformed(self):
        self.assertIsNone(roon.moo_parse(b"MOO/1 COMPLETE Success\n\n"))  # no Request-Id
        self.assertIsNone(roon.moo_parse(b"HTTP/1.1 200 OK\nRequest-Id: 1\n\n"))
        self.assertIsNone(roon.moo_parse(b"MOO/1 COMPLETE Success\nRequest-Id: 1\nContent-Length: 10\n\n{}"))
        self.assertIsNone(roon.moo_parse(b"MOO/1 COMPLETE Success\nRequest-Id: 1\n\ntrailing"))


class Zones(unittest.TestCase):
    ZONE = {
        "zone_id": "z1", "display_name": "KEF LSX II LT", "state": "playing",
        "is_play_allowed": False, "is_pause_allowed": True, "is_next_allowed": True,
        "is_previous_allowed": True, "is_seek_allowed": True,
        "now_playing": {"three_line": {"line1": "Take Ten", "line2": "Paul Desmond", "line3": "Take Ten"},
                        "image_key": "abc", "length": 189, "seek_position": 30},
        "outputs": [{"output_id": "o1", "volume": {"is_muted": True}}, {"output_id": "o2"}, {"no": "id"}],
    }

    def test_summary(self):
        z = roon.zone_summary(self.ZONE)
        self.assertEqual((z["id"], z["name"], z["state"], z["pause"], z["title"], z["artist"], z["length"], z["position"]),
                         ("z1", "KEF LSX II LT", "playing", True, "Take Ten", "Paul Desmond", 189, 30))

    def test_outputs_and_mute(self):
        z = roon.zone_summary(self.ZONE)
        self.assertEqual((z["outputs"], z["muted"]), (["o1", "o2"], True))
        self.assertEqual(roon.zone_summary(dict(self.ZONE, outputs=None))["outputs"], [])
        self.assertEqual(roon.mute_requests(z, False), [
            (roon.TRANSPORT + "/mute", {"output_id": "o1", "how": "unmute"}),
            (roon.TRANSPORT + "/mute", {"output_id": "o2", "how": "unmute"})])
        self.assertEqual(roon.mute_requests(z, True)[0][1]["how"], "mute")
        self.assertEqual(roon.mute_requests(dict(z, outputs=[]), True), [])

    def test_subscribed_and_changes(self):
        zones = roon.Zones()
        zones.subscribed({"zones": [self.ZONE, {"display_name": "no id"}]})
        self.assertEqual([z["id"] for z in zones.list()], ["z1"])
        roon.emit = lambda *a, **k: None  # seek events go to stdout otherwise
        self.assertFalse(zones.changed({"zones_seek_changed": [{"zone_id": "z1", "seek_position": 31}]}))
        self.assertEqual(zones.by_id["z1"]["position"], 31)
        self.assertTrue(zones.changed({"zones_changed": [dict(self.ZONE, state="paused")]}))
        self.assertEqual(zones.by_id["z1"]["state"], "paused")
        self.assertTrue(zones.changed({"zones_removed": ["z1"]}))
        self.assertEqual(zones.list(), [])


if __name__ == "__main__":
    unittest.main()
