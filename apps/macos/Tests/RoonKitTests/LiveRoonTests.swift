import XCTest
@testable import RoonKit

/// Talks to a real Roon Core on the LAN. Skipped unless `ROON_LIVE=1`; the first run
/// leaves a pending "KEF Now" entry in Roon → Settings → Extensions.
final class LiveRoonTests: XCTestCase {
    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ROON_LIVE"] == "1", "set ROON_LIVE=1 to run against the LAN")
    }

    func testDiscoverConnectAndRegister() async throws {
        let found = await SoodLocator().locate(timeout: .seconds(2))
        print("LIVE discovered:", found)
        XCTAssertFalse(found.isEmpty, "no Roon Core answered SOOD")

        let session = RoonSession(extension: .kefNow(version: "live-test"), tokens: InMemoryRoonTokenStore(),
                                  locator: SoodLocator(), approvalGrace: .milliseconds(500))
        let collector = EventCollector()
        let task = Task { for await event in session.events(manualAddress: nil) { collector.add(event); print("LIVE event:", event) } }
        defer { task.cancel() }
        let reached = await waitUntil(timeout: 8) {
            collector.all.contains { event in
                switch event {
                case .awaitingApproval, .registered: return true
                default: return false
                }
            }
        }
        XCTAssertTrue(reached, "events: \(collector.all)")
    }
}
