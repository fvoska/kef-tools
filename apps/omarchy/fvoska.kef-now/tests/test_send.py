"""Tests for bin/kef-now-send, against a real HTTPS server on this machine."""

import hashlib
import importlib.machinery
import importlib.util
import json
import os
import ssl
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import signed_speaker  # noqa: E402

PATH = os.path.join(HERE, "..", "bin", "kef-now-send")
_loader = importlib.machinery.SourceFileLoader("kef_now_send", PATH)
send = importlib.util.module_from_spec(importlib.util.spec_from_loader("kef_now_send", _loader))
_loader.exec_module(send)

USER = "7f3c2a91-4d0b-4f65-9b3a-8e2f1c6d4a13"
BODY = '{"path":"kef:eqProfile/v2","roles":"value","value":{"type":"kefEqProfileV2","kefEqProfileV2":{"trebleAmount":-1.0,"n":"é"}}}'


class Signature(unittest.TestCase):
    def test_the_same_as_pykefcontrols(self):
        # The example in pykefcontrol 1.0.2's tests/test_auth.py.
        self.assertEqual(send.password_of(USER), "92313c2d5b721cd1541642a5f3db3db0")
        self.assertEqual(
            send.sign(USER, "https://192.168.1.20:4430/api/setData",
                      '{"path":"player:volume","role":"value","value":{"type":"i32_","i32_":30}}', "AbCdEf12", 1700000000000),
            "HMAC_SHA256 N2YzYzJhOTEtNGQwYi00ZjY1LTliM2EtOGUyZjFjNmQ0YTEz.QWJDZEVmMTI=."
            "1700000000000.4vSRaLUe/1tOYpPZ83g2KqfImCRZ1PoV4CTV+Teex9M=")

    def test_kefs_certificate_is_the_one_we_mean(self):
        self.assertEqual(hashlib.sha256(ssl.PEM_cert_to_DER_cert(send.KEF_CA)).hexdigest().upper(),
                         "E5F2CEC79226CC3E3C882438747B4FBDAE893386BD40DA7F1C13FC7D7CB1E45B")
        send.trust()

    def test_only_the_word_role_changes_in_the_body(self):
        self.assertEqual(send.body_as_sent(BODY), BODY.replace('"roles"', '"role"', 1))
        for same in ('{"subscribe":[{"path":"a","roles":"x"}]}', '{"path":"a","role":"activate","value":{"roles":1}}'):
            self.assertEqual(send.body_as_sent(same), same)


class Speaker(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.server, cls.ca = signed_speaker.start(cls.folder.name)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.folder.cleanup()

    def setUp(self):
        s = self.server
        s.users.clear()
        s.log.clear()
        s.took.clear()
        s.refuse = False

    def ask(self, host="127.0.0.1", ca=None, **more):
        return send.answer(dict({"host": host, "target": "/api/setData", "body": BODY}, **more), ca or self.ca, (USER, self.server.server_port))

    def test_registers_signs_and_the_body_arrives_as_written(self):
        got = self.ask(register=True)
        self.assertEqual(got, {"ok": True, "status": 200, "text": "true", "registered": True})
        self.assertEqual(self.server.log, ["webserver:addUser", "kef:eqProfile/v2"])
        self.assertEqual(self.server.took, [BODY.replace('"roles"', '"role"', 1)])
        # Known now: only the change.
        self.server.log.clear()
        self.assertTrue(self.ask()["ok"])
        self.assertEqual(self.server.log, ["kef:eqProfile/v2"])
        # Registering again is no problem.
        self.assertTrue(self.ask(register=True)["registered"])

    def test_a_speaker_that_forgot_us_is_told_again(self):
        got = self.ask()
        self.assertTrue(got["ok"] and got["registered"])
        self.assertEqual(self.server.log, ["kef:eqProfile/v2", "webserver:addUser", "kef:eqProfile/v2"])

    def test_refused_all_the_same(self):
        self.server.refuse = True
        got = self.ask(register=True)
        self.assertEqual((got["ok"], got["status"]), (False, 401))
        self.assertIn("signed, and still refused", got["text"])
        self.assertEqual(self.server.took, [])

    def test_a_certificate_from_someone_else_gets_nothing(self):
        got = self.ask(ca=send.KEF_CA, register=True)
        self.assertEqual((got["ok"], got["status"]), (False, 0))
        self.assertIn("certificate is not one KEF Now trusts", got["text"])
        self.assertEqual(self.server.log, [])

    def test_a_certificate_for_another_address_gets_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            other, ca = signed_speaker.start(folder, "192.0.2.7")
            got = send.answer({"host": "127.0.0.1", "target": "/api/setData", "body": BODY}, ca, (USER, other.server_port))
            other.shutdown()
            other.server_close()
        self.assertIn("certificate is not one KEF Now trusts", got["text"])
        self.assertEqual(other.log, [])

    def test_nobody_there_or_a_broken_question(self):
        self.assertIn("no secure connection", send.answer({"host": "127.0.0.1", "target": "/", "body": "{}"}, self.ca, (USER, 9))["text"])
        self.assertFalse(send.answer({}, self.ca, (USER, 9))["ok"])


class Program(unittest.TestCase):
    def run_it(self, text, **env):
        done = subprocess.run([sys.executable, "-I", PATH], input=text, capture_output=True, text=True, timeout=20, env=dict(os.environ, **env))
        return json.loads(done.stdout)

    def test_one_line_of_json_in_and_out(self):
        with tempfile.TemporaryDirectory() as config:
            os.mkdir(os.path.join(config, "kef-now"))
            with open(os.path.join(config, "kef-now", "assumptions.json"), "w", encoding="utf-8") as f:
                json.dump({"signPort": 9}, f)
            got = self.run_it(json.dumps({"host": "127.0.0.1", "target": "/api/setData", "body": BODY}), XDG_CONFIG_HOME=config)
        self.assertIn("no secure connection to 127.0.0.1:9", got["text"])
        self.assertFalse(self.run_it("nonsense")["ok"])

    def test_the_shipped_name_and_port(self):
        self.assertEqual(send.identity(os.devnull), (USER, 4430))


if __name__ == "__main__":
    unittest.main()
