import XCTest
@testable import KefKit

final class ActivityLogTests: XCTestCase {
    private var dir: URL!

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("activity-log-\(UUID().uuidString)")
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    func testLineFormatAndFlattening() {
        let log = ActivityLog()
        log.warn("two\nlines")
        let line = log.text.trimmingCharacters(in: .newlines)
        XCTAssertNotNil(line.range(of: #"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} warn  two lines$"#, options: .regularExpression), line)
    }

    func testKeepsOnlyTheNewestLines() {
        let log = ActivityLog(limit: 3)
        (1...5).forEach { log.info("line \($0)") }
        XCTAssertEqual(log.text.split(separator: "\n").map { $0.suffix(6) }, ["line 3", "line 4", "line 5"])
    }

    func testFileKeepsEarlierRunsFirst() throws {
        let file = dir.appendingPathComponent("sub/kef-now.log")
        let first = ActivityLog(limit: 3)
        first.attach(file: file)
        first.info("old 1")
        first.info("old 2")
        first.flush()

        let second = ActivityLog(limit: 3)
        second.info("before attach")
        second.attach(file: file)
        second.info("after attach")
        second.flush()
        let written = try String(contentsOf: file, encoding: .utf8)
        XCTAssertEqual(written.split(separator: "\n").map { String($0.dropFirst(30)) },
                       ["old 2", "before attach", "after attach"])
    }

    func testWritesWithoutAnExplicitFlush() throws {
        let file = dir.appendingPathComponent("kef-now.log")
        let log = ActivityLog(flushDelay: 0.05)
        log.attach(file: file)
        log.info("soon on disk")
        let deadline = Date().addingTimeInterval(2)
        while Date() < deadline {
            if (try? String(contentsOf: file, encoding: .utf8))?.contains("soon on disk") == true { return }
            Thread.sleep(forTimeInterval: 0.02)
        }
        XCTFail("the line never reached the file")
    }
}
