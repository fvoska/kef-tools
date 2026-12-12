import XCTest
@testable import KefKit

final class NowPlayingParserTests: XCTestCase {
    func testAirPlayHasFullMetadataAndNoControls() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        XCTAssertEqual(np.state, .playing)
        XCTAssertEqual(np.title, "Dr. Music")
        XCTAssertEqual(np.artist, "Blue Öyster Cult")
        XCTAssertEqual(np.album, "Extraterrestrial Live")
        XCTAssertEqual(np.coverURL?.absoluteString,
                       "http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e")
        XCTAssertEqual(np.durationMs, 219_000)
        XCTAssertEqual(np.serviceName, "AirPlay")
        XCTAssertEqual(np.serviceID, "airplay")
        XCTAssertNil(np.controls)
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "wifi")), "Dr. Music")
    }

    func testGoogleCastHasControlsAndFallsBackToServiceNameOverride() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-googlecast")))
        XCTAssertEqual(np.state, .playing)
        XCTAssertNil(np.title)
        XCTAssertNil(np.artist)
        XCTAssertNil(np.coverURL)
        XCTAssertEqual(np.durationMs, 0)
        XCTAssertEqual(np.serviceName, "Google Cast")
        XCTAssertEqual(np.serviceNameOverride, "Casting Roon")
        XCTAssertEqual(np.controls, Controls(pause: true, next: true, previous: true))
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "wifi")), "Casting Roon")
    }

    func testUSBInputIsPhysicalWithNoTransport() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-usb")))
        XCTAssertTrue(np.isPhysicalInput)
        XCTAssertEqual(np.state, .playing)
        XCTAssertEqual(np.serviceID, "usb")
        XCTAssertNil(np.artist)
        XCTAssertEqual(np.controls, Controls(pause: false, next: false, previous: false))
        XCTAssertEqual(np.transport, .none)
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "usb")), "USB input")
        XCTAssertFalse(NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay"))).isPhysicalInput)
    }

    func testBareObjectFromEventIsAccepted() throws {
        let array = try JSONValue.parse(fixture("player-data-airplay"))
        let fromArray = NowPlayingParser.parse(array)
        let fromObject = NowPlayingParser.parse(array[0])
        XCTAssertEqual(fromArray, fromObject)
    }

    func testEmptyObjectFallsBackToSource() {
        let np = NowPlayingParser.parse(.object([:]))
        XCTAssertEqual(np, NowPlaying.empty)
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "optic")), "Nothing playing")
        let playing = NowPlaying(state: .playing)
        XCTAssertEqual(playing.headline(source: PhysicalSource(raw: "optic")), "Optical")
        XCTAssertEqual(playing.headline(source: PhysicalSource(raw: "someNewInput")), "someNewInput")
    }

    func testPartialControlsDefaultMissingFlagsToFalse() throws {
        let json = try JSONValue.parse(Data(#"{"controls":{"pause":true},"state":"paused"}"#.utf8))
        let np = NowPlayingParser.parse(json)
        XCTAssertEqual(np.state, .paused)
        XCTAssertEqual(np.controls, Controls(pause: true, next: false, previous: false))
    }

    func testEnumsFromRawStrings() {
        XCTAssertEqual(SpeakerStatus(raw: "powerOn"), .powerOn)
        XCTAssertEqual(SpeakerStatus(raw: "standby"), .standby)
        XCTAssertEqual(SpeakerStatus(raw: "weird"), .unknown("weird"))
        XCTAssertEqual(SpeakerStatus(raw: nil), .unknown(""))
        XCTAssertEqual(PlaybackState(raw: "stopped"), .stopped)
        XCTAssertEqual(PlaybackState(raw: nil), .unknown(""))
        XCTAssertEqual(PhysicalSource(raw: "wifi").displayName, "Network")
        XCTAssertEqual(PhysicalSource(raw: "usb").displayName, "USB")
        // Both spellings: pykefcontrol's `optic` and the LSX II LT's `optical`.
        XCTAssertEqual(PhysicalSource(raw: "optic").kind, .optical)
        XCTAssertEqual(PhysicalSource(raw: "optical").kind, .optical)
        XCTAssertEqual(PhysicalSource(raw: "optical").displayName, "Optical")
        XCTAssertEqual(PhysicalSource(raw: "weird").kind, .unknown)
        XCTAssertEqual(PhysicalSource(raw: "weird").displayName, "weird")
    }
}
