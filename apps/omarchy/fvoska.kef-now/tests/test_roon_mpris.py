"""Tests for bin/roon-mpris's plain functions (no D-Bus, no network): python3 -m unittest."""

import importlib.machinery
import importlib.util
import os
import tempfile
import unittest

_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin", "roon-mpris")
_loader = importlib.machinery.SourceFileLoader("roon_mpris", _path)
mpris = importlib.util.module_from_spec(importlib.util.spec_from_loader("roon_mpris", _loader))
_loader.exec_module(mpris)


class PickZone(unittest.TestCase):
    def test_exact_name_or_the_group_it_leads(self):
        zones = [{"name": "Kitchen"}, {"name": "Desk 2"}, {"name": "Desk + 1"}]
        self.assertEqual(mpris.pick_zone(zones, "Desk"), {"name": "Desk + 1"})
        self.assertEqual(mpris.pick_zone(zones, "Kitchen"), {"name": "Kitchen"})
        self.assertIsNone(mpris.pick_zone(zones, "Bath"))

    def test_off_picks_nothing(self):
        self.assertIsNone(mpris.pick_zone([{"name": " + 1"}, {"name": ""}], ""))


class Settings(unittest.TestCase):
    def read(self, text):
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            f.write(text)
            f.flush()
            return mpris.read_settings(f.name)

    def test_zone_and_address(self):
        self.assertEqual(self.read('{"roon": {"address": " 10.0.0.5 ", "mediaZone": "Desk"}}'),
                         {"address": "10.0.0.5", "zone": "Desk"})

    def test_off_and_discovery_when_not_set(self):
        for text in ("{}", '{"roon": null}', '{"roon": {"address": "", "mediaZone": ""}}'):
            self.assertEqual(self.read(text), {"address": "", "zone": ""})

    def test_unreadable_is_not_off(self):
        for text in ("", '{"roon": {"mediaZ', "[]"):
            self.assertIsNone(self.read(text))
        self.assertIsNone(mpris.read_settings("/nonexistent/settings.json"))


class Extension(unittest.TestCase):
    def test_paired_apart_from_kef_now(self):
        self.assertEqual(mpris.api.EXTENSION["extension_id"], "tech.voska.roonmpris")
        self.assertEqual(mpris.api.secret_service(), "roon-mpris")


if __name__ == "__main__":
    unittest.main()
