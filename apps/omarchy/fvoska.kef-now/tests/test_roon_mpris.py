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


class Address(unittest.TestCase):
    def read(self, text):
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            f.write(text)
            f.flush()
            return mpris.roon_address(f.name)

    def test_from_kef_now_settings(self):
        self.assertEqual(self.read('{"roon": {"address": " 10.0.0.5 "}}'), "10.0.0.5")

    def test_discovery_when_there_is_none(self):
        for text in ("{}", '{"roon": null}', '{"roon": {"address": ""}}', "not json", "[]"):
            self.assertEqual(self.read(text), "")
        self.assertEqual(mpris.roon_address("/nonexistent/settings.json"), "")


class Extension(unittest.TestCase):
    def test_paired_apart_from_kef_now(self):
        self.assertEqual(mpris.api.EXTENSION["extension_id"], "tech.voska.roonmpris")
        self.assertEqual(mpris.api.secret_service(), "roon-mpris")


if __name__ == "__main__":
    unittest.main()
