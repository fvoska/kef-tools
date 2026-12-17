// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "KefNow",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "KefKit", targets: ["KefKit"]),
        .library(name: "RoonKit", targets: ["RoonKit"]),
        .library(name: "MassKit", targets: ["MassKit"]),
        .executable(name: "KefNow", targets: ["KefNow"]),
    ],
    targets: [
        .target(name: "KefKit"),
        .target(name: "RoonKit", dependencies: ["KefKit"]),
        .target(name: "MassKit", dependencies: ["KefKit"]),
        .executableTarget(name: "KefNow", dependencies: ["KefKit", "RoonKit", "MassKit"]),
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
        .testTarget(
            name: "MassKitTests",
            dependencies: ["MassKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
