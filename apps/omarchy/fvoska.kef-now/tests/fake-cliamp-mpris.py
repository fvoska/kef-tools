#!/usr/bin/env python3
"""A stand-in for cliamp's MPRIS interface, for trying the plugin's cliamp
integration without playing any sound.

Owns org.mpris.MediaPlayer2.cliamp on the session bus and answers like
cliamp does: metadata, PlaybackStatus, Position, and the transport methods
(PlayPause/Next/Previous/Seek/SetPosition), each logged to stdout.

    python3 tests/fake-cliamp-mpris.py [--state Playing|Paused|Stopped]

Control a running instance with its own bus methods, e.g.:

    busctl --user call org.mpris.MediaPlayer2.cliamp /org/mpris/MediaPlayer2 \\
        org.mpris.MediaPlayer2.Player PlayPause
"""
import argparse
import time

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

BUS = "org.mpris.MediaPlayer2.cliamp"
PATH = "/org/mpris/MediaPlayer2"
ROOT = "org.mpris.MediaPlayer2"
PLAYER = "org.mpris.MediaPlayer2.Player"
PROPS = "org.freedesktop.DBus.Properties"

TRACKS = [
    ("We Can Fix Everything", "Kevin Koontz", "The Ultimate Machine", 214_000_000),
    ("Second Track", "Another Artist", "Another Album", 180_000_000),
]


class Player(dbus.service.Object):
    def __init__(self, bus, state):
        super().__init__(bus, PATH)
        self.index = 0
        self.state = state
        self.position_us = 30_000_000
        self.anchor = time.monotonic()

    # position runs on while playing, like a real player
    def position(self):
        if self.state == "Playing":
            now = time.monotonic()
            self.position_us += int((now - self.anchor) * 1_000_000)
            self.anchor = now
        return self.position_us

    def metadata(self):
        title, artist, album, length = TRACKS[self.index]
        return dbus.Dictionary({
            "mpris:trackid": dbus.ObjectPath(f"/org/cliamp/track/{self.index}"),
            "mpris:length": dbus.Int64(length),
            "xesam:title": title,
            "xesam:artist": dbus.Array([artist], signature="s"),
            "xesam:album": album,
            "mpris:artUrl": "https://radio.omarchy.org/favicon.png",
        }, signature="sv")

    def player_props(self):
        return {
            "PlaybackStatus": self.state,
            "Metadata": self.metadata(),
            "Position": dbus.Int64(self.position()),
            "Rate": 1.0, "MinimumRate": 1.0, "MaximumRate": 1.0,
            "Volume": 1.0,
            "CanGoNext": True, "CanGoPrevious": True, "CanPlay": True,
            "CanPause": True, "CanSeek": True, "CanControl": True,
            "LoopStatus": "None", "Shuffle": False,
        }

    def root_props(self):
        return {
            "Identity": "cliamp", "DesktopEntry": "cliamp", "CanQuit": False, "CanRaise": False,
            "HasTrackList": False, "SupportedUriSchemes": dbus.Array([], signature="s"),
            "SupportedMimeTypes": dbus.Array([], signature="s"),
        }

    def changed(self, props):
        self.PropertiesChanged(PLAYER, props, [])

    @dbus.service.method(PROPS, in_signature="ss", out_signature="v")
    def Get(self, iface, prop):
        return (self.player_props() if iface == PLAYER else self.root_props())[prop]

    @dbus.service.method(PROPS, in_signature="s", out_signature="a{sv}")
    def GetAll(self, iface):
        return self.player_props() if iface == PLAYER else self.root_props()

    @dbus.service.method(PROPS, in_signature="ssv")
    def Set(self, iface, prop, value):
        pass

    @dbus.service.signal(PROPS, signature="sa{sv}as")
    def PropertiesChanged(self, iface, changed, invalidated):
        pass

    @dbus.service.signal(PLAYER, signature="x")
    def Seeked(self, position):
        pass

    def set_state(self, state):
        self.position()
        self.state = state
        self.anchor = time.monotonic()
        print("state", state, flush=True)
        self.changed({"PlaybackStatus": state})

    @dbus.service.method(PLAYER)
    def PlayPause(self):
        self.set_state("Paused" if self.state == "Playing" else "Playing")

    @dbus.service.method(PLAYER)
    def Play(self):
        self.set_state("Playing")

    @dbus.service.method(PLAYER)
    def Pause(self):
        self.set_state("Paused")

    @dbus.service.method(PLAYER)
    def Stop(self):
        self.set_state("Stopped")

    def skip(self, delta, name):
        self.index = (self.index + delta) % len(TRACKS)
        self.position_us = 0
        self.anchor = time.monotonic()
        print(name, TRACKS[self.index][0], flush=True)
        self.changed({"Metadata": self.metadata()})

    @dbus.service.method(PLAYER)
    def Next(self):
        self.skip(1, "next")

    @dbus.service.method(PLAYER)
    def Previous(self):
        self.skip(-1, "previous")

    @dbus.service.method(PLAYER, in_signature="x")
    def Seek(self, offset):
        self.position_us = max(0, self.position() + offset)
        print("seek", offset, "->", self.position_us, flush=True)
        self.Seeked(self.position_us)

    @dbus.service.method(PLAYER, in_signature="ox")
    def SetPosition(self, track_id, position):
        self.position()
        self.position_us = max(0, position)
        print("setposition", position, flush=True)
        self.Seeked(self.position_us)

    @dbus.service.method(ROOT)
    def Raise(self):
        pass

    @dbus.service.method(ROOT)
    def Quit(self):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", default="Playing", choices=["Playing", "Paused", "Stopped"])
    parser.add_argument("--name", default=BUS, help="bus name (a real cliamp already owns the default)")
    args = parser.parse_args()
    DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus()
    name = dbus.service.BusName(args.name, bus, do_not_queue=True)  # noqa: F841 (held while running)
    Player(bus, args.state)
    print("fake cliamp on the session bus as", args.name, flush=True)
    GLib.MainLoop().run()


if __name__ == "__main__":
    main()
