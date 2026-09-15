// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "KefNow",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "KefKit", targets: ["KefKit"]),
        .library(name: "RoonKit", targets: ["RoonKit"]),
        .executable(name: "KefNow", targets: ["KefNow"]),
    ],
    targets: [
        .target(name: "KefKit"),
        .target(name: "RoonKit", dependencies: ["KefKit"]),
        .executableTarget(name: "KefNow", dependencies: ["KefKit", "RoonKit"]),
        .testTarget(
            name: "KefKitTests",
            dependencies: ["KefKit"],
            resources: [.copy("Fixtures")]
        ),
        .testTarget(
            name: "RoonKitTests",
            dependencies: ["RoonKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
