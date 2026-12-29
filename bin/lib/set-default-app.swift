// Makes an app the default for file extensions: swift set-default-app.swift <bundle-id> <ext>...
// Writes the same setting as Finder's Get Info → Open with → Change All…
// macOS shows a confirmation dialog for each type that changes.
import AppKit
import UniformTypeIdentifiers

let args = CommandLine.arguments.dropFirst()
guard let bundleID = args.first, args.count > 1 else {
  FileHandle.standardError.write("Usage: set-default-app.swift <bundle-id> <ext>...\n".data(using: .utf8)!)
  exit(2)
}
guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else {
  FileHandle.standardError.write("No app installed with bundle ID \(bundleID)\n".data(using: .utf8)!)
  exit(1)
}

var failed: [String] = []
for ext in args.dropFirst() {
  // Unknown extensions get a dynamic type, which still works.
  guard let type = UTType(filenameExtension: ext) else {
    failed.append(ext)
    continue
  }
  // macOS asks the user to confirm each change, so types already set are left alone.
  if let current = NSWorkspace.shared.urlForApplication(toOpen: type),
     Bundle(url: current)?.bundleIdentifier?.lowercased() == bundleID.lowercased() {
    continue
  }
  // The change is saved in the background: wait for it (and the user's answer)
  // before the next one, or the script exits before it's done.
  var done = false
  NSWorkspace.shared.setDefaultApplication(at: appURL, toOpen: type) { error in
    if let error {
      FileHandle.standardError.write("\(ext): \(error.localizedDescription)\n".data(using: .utf8)!)
      failed.append(ext)
    }
    done = true
  }
  while !done { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
}

if !failed.isEmpty {
  FileHandle.standardError.write("Failed: \(failed.joined(separator: " "))\n".data(using: .utf8)!)
  exit(1)
}
