// swift-tools-version: 6.0
import Foundation
import PackageDescription

let v5: [SwiftSetting] = [.swiftLanguageMode(.v5)]
// A Local.swift beside the other UI files, kept out of git, can add assistants of your own. See Assistant.all.
let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let ui = v5 + (FileManager.default.fileExists(atPath: here.appendingPathComponent("Sources/MontartUI/Local.swift").path) ? [.define("LOCAL_ASSISTANTS")] : [])
let package = Package(
    name: "Montart",
    platforms: [.macOS(.v14)],
    // The one third-party package: Rive's own runtime, for the logo and mascot. Pinned exactly.
    dependencies: [.package(url: "https://github.com/rive-app/rive-ios", exact: "6.32.1")],
    targets: [
        // Edit rules, notes and project files. No UI.
        .target(name: "MontartCore", swiftSettings: v5, linkerSettings: [.linkedLibrary("z")]),
        // Films written as a script: drawing, 3D, simulation, sound and checks. No UI.
        .target(name: "MontartScene", dependencies: ["MontartCore"], swiftSettings: v5),
        .target(name: "MontartUI", dependencies: ["MontartCore", "MontartScene", .product(name: "RiveRuntime", package: "rive-ios")], swiftSettings: ui),
        .executableTarget(name: "Montart", dependencies: ["MontartUI", "MontartScene"], swiftSettings: v5),
        // Development only: draws the views off screen to PNG. Not part of the app bundle.
        .executableTarget(name: "montart-shots", dependencies: ["MontartUI"], swiftSettings: v5),
        .testTarget(name: "MontartCoreTests", dependencies: ["MontartCore"], swiftSettings: v5),
        .testTarget(name: "MontartSceneTests", dependencies: ["MontartScene"], swiftSettings: v5),
        .testTarget(name: "MontartUITests", dependencies: ["MontartUI"], swiftSettings: ui),
    ]
)
