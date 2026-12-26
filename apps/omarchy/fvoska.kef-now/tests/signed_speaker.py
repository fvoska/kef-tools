"""A speaker for tests that takes only signed changes, over HTTPS with a
certificate of its own authority. It checks each signature by itself, from the
description in pykefcontrol's secure_api.md, not with bin/kef-now-send's code."""

import base64
import hashlib
import hmac
import http.server
import json
import os
import ssl
import subprocess
import threading


def openssl(*args, cwd):
    subprocess.run(["openssl", *args], cwd=cwd, check=True, capture_output=True)


def certificates(folder, address="127.0.0.1"):
    """An authority, and a certificate from it for one address -> (its PEM text, the server's file)"""
    with open(os.path.join(folder, "ext"), "w", encoding="ascii") as f:
        f.write(f"subjectAltName=IP:{address}\n")
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2",
            "-subj", "/CN=Test-CA", cwd=folder)
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "s.key", "-out", "s.csr", "-subj", "/CN=speaker", cwd=folder)
    openssl("x509", "-req", "-in", "s.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "s.pem",
            "-days", "2", "-extfile", "ext", cwd=folder)
    both = os.path.join(folder, "both.pem")
    with open(both, "wb") as out:
        for name in ("s.key", "s.pem"):
            with open(os.path.join(folder, name), "rb") as f:
                out.write(f.read())
    with open(os.path.join(folder, "ca.pem"), encoding="ascii") as f:
        return f.read(), both


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def say(self, status, value):
        text = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(text)))
        self.end_headers()
        self.wfile.write(text)

    def signed_by(self, body):
        """The user who signed this, or None."""
        s, un = self.server, base64.b64decode
        kind, _, rest = self.headers.get("Authorization", "").partition(" ")
        parts = rest.split(".")
        if kind != "HMAC_SHA256" or len(parts) != 4:
            return None
        user, nonce, at = un(parts[0]).decode(), un(parts[1]).decode(), parts[2]
        if user not in s.users or rest in s.seen:
            return None
        s.seen.add(rest)
        key = hashlib.sha256((nonce + s.users[user]).encode()).digest()
        text = ".".join([user, parts[1], at, f"https://{self.headers['Host']}{self.path}", body])
        return user if hmac.new(key, text.encode(), hashlib.sha256).digest() == un(parts[3]) else None

    def do_POST(self):
        s = self.server
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        ask = json.loads(body)
        s.log.append(ask["path"])
        if ask["path"] == "webserver:addUser" and ask["role"] == "activate":
            name = ask["value"]["name"]
            if name in s.users:
                return self.say(500, {"error": {"message": "User already exists"}})
            s.users[name] = ask["value"]["password"]
            return self.say(200, None)
        if self.signed_by(body) is None or s.refuse:
            return self.say(401, {"error": {"message": "Forbidden", "title": "Error", "name": "error"}})
        # KEF Connect's word: "role".
        if "role" not in ask:
            return self.say(500, {"error": {"message": "no role"}})
        s.took.append(body)
        if s.apply:
            s.apply(ask)
        return self.say(200, True)


def start(folder, address="127.0.0.1"):
    """-> (server, the authority's PEM text). server: users, log (paths asked), took (bodies), refuse, apply."""
    ca, both = certificates(folder, address)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.users, server.log, server.took, server.seen, server.refuse, server.apply = {}, [], [], set(), False, None
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(both)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.handle_error = lambda *args: None
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, ca
