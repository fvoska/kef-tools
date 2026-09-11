import XCTest
@testable import KefKit

final class TransportAvailabilityTests: XCTestCase {
    func testExplicitControlsWin() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-googlecast")))
        XCTAssertEqual(np.transport, TransportAvailability(previous: true, next: true, playPause: true, hint: nil))
    }

    func testAirPlayPlayingAllowsPauseOnly() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        XCTAssertEqual(np.transport, TransportAvailability(previous: false, next: false, playPause: true, hint: nil))
    }

    func testAirPlayPausedDisablesEverythingAndHints() throws {
        var np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        np.state = .paused
        XCTAssertEqual(np.transport,
                       TransportAvailability(previous: false, next: false, playPause: false,
                                             hint: "Paused. Resume from the AirPlay source."))
    }

    func testAirPlayWithExplicitControlsUsesThem() {
        let np = NowPlaying(state: .paused, serviceID: "airplay", controls: Controls(pause: true, next: false, previous: false))
        XCTAssertEqual(np.transport, TransportAvailability(previous: false, next: false, playPause: true, hint: nil))
    }

    func testUnknownServiceWithoutControlsIsDisabled() {
        XCTAssertEqual(NowPlaying(state: .playing, serviceID: nil).transport, .none)
        XCTAssertEqual(NowPlaying(state: .playing, serviceID: "spotify").transport, .none)
        XCTAssertEqual(NowPlaying.empty.transport, .none)
    }
}
