// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "KefNow",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "KefKit", targets: ["KefKit"]),
        .executable(name: "KefNow", targets: ["KefNow"]),
    ],
    targets: [
        .target(name: "KefKit"),
        .executableTarget(name: "KefNow", dependencies: ["KefKit"]),
        .testTarget(
            name: "KefKitTests",
            dependencies: ["KefKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
