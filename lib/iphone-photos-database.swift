// Copies the Photos database of the iPhone connected by cable into a folder, for
// bin/backup-iphone-photos.ts: swift iphone-photos-database.swift <folder>
//
// Apple has no public way to read it. This uses MobileDevice, the private
// framework Finder talks to the phone with, so a macOS or iOS update can break
// it. It only opens the files for reading.
import Foundation

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("\(message)\n".data(using: .utf8)!)
  exit(1)
}

guard CommandLine.arguments.count == 2 else { fail("Usage: iphone-photos-database.swift <folder>") }
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)

guard let framework = dlopen("/System/Library/PrivateFrameworks/MobileDevice.framework/MobileDevice", RTLD_NOW)
  ?? dlopen("/Library/Apple/System/Library/PrivateFrameworks/MobileDevice.framework/MobileDevice", RTLD_NOW)
else { fail("macOS no longer has MobileDevice") }

func load<T>(_ name: String, as type: T.Type) -> T {
  guard let symbol = dlsym(framework, name) else { fail("MobileDevice no longer has \(name)") }
  return unsafeBitCast(symbol, to: type)
}

typealias Pointer = UnsafeMutableRawPointer
typealias DeviceCall = @convention(c) (Pointer) -> Int32
typealias Callback = @convention(c) (Pointer, Pointer?) -> Void
let subscribe = load("AMDeviceNotificationSubscribe", as: (@convention(c) (Callback, UInt32, UInt32, Pointer?, UnsafeMutablePointer<Pointer?>) -> Int32).self)
let interfaceType = load("AMDeviceGetInterfaceType", as: DeviceCall.self)
let connect = load("AMDeviceConnect", as: DeviceCall.self)
let validatePairing = load("AMDeviceValidatePairing", as: DeviceCall.self)
let startSession = load("AMDeviceStartSession", as: DeviceCall.self)
let startService = load("AMDeviceSecureStartService", as: (@convention(c) (Pointer, CFString, CFDictionary?, UnsafeMutablePointer<Pointer?>) -> Int32).self)
let serviceSocket = load("AMDServiceConnectionGetSocket", as: DeviceCall.self)
let secureContext = load("AMDServiceConnectionGetSecureIOContext", as: (@convention(c) (Pointer) -> Pointer?).self)
let createConnection = load("AFCConnectionCreate", as: (@convention(c) (Pointer?, Int32, Int32, Pointer?, Pointer?) -> Pointer?).self)
let setSecureContext = load("AFCConnectionSetSecureContext", as: (@convention(c) (Pointer, Pointer?) -> Int32).self)
let openFile = load("AFCFileRefOpen", as: (@convention(c) (Pointer, UnsafePointer<CChar>, UInt64, UnsafeMutablePointer<UInt64>) -> Int32).self)
let readFile = load("AFCFileRefRead", as: (@convention(c) (Pointer, UInt64, Pointer, UnsafeMutablePointer<Int>) -> Int32).self)
let closeFile = load("AFCFileRefClose", as: (@convention(c) (Pointer, UInt64) -> Int32).self)

func copy(_ name: String, over connection: Pointer) {
  var file: UInt64 = 0
  let readOnly: UInt64 = 1
  guard openFile(connection, "/PhotoData/\(name)", readOnly, &file) == 0 else { fail("Couldn't open \(name) on the iPhone") }
  let target = folder.appendingPathComponent(name)
  guard FileManager.default.createFile(atPath: target.path, contents: nil),
    let output = try? FileHandle(forWritingTo: target)
  else { fail("Couldn't write \(target.path)") }
  let size = 1 << 20
  let buffer = Pointer.allocate(byteCount: size, alignment: 8)
  while true {
    var count = size
    guard readFile(connection, file, buffer, &count) == 0 else { fail("Couldn't read \(name) from the iPhone") }
    if count == 0 { break }
    do { try output.write(contentsOf: Data(bytes: buffer, count: count)) } catch { fail("Couldn't write \(target.path)") }
  }
  _ = closeFile(connection, file)
}

// Called with a struct that starts with the device and an event: 1 is attached.
let onDevice: Callback = { event, _ in
  guard event.load(fromByteOffset: 8, as: UInt32.self) == 1 else { return }
  let device = event.load(as: Pointer.self)
  let cable: Int32 = 1
  guard interfaceType(device) == cable else { return }
  var service: Pointer?
  guard connect(device) == 0, validatePairing(device) == 0, startSession(device) == 0,
    startService(device, "com.apple.afc" as CFString, nil, &service) == 0, let service,
    let connection = createConnection(nil, serviceSocket(service), 1, nil, nil)
  else { fail("The iPhone refused the connection") }
  _ = setSecureContext(connection, secureContext(service))
  copy("Photos.sqlite", over: connection)
  // The latest changes. SQLite needs both files.
  copy("Photos.sqlite-wal", over: connection)
  exit(0)
}

var subscription: Pointer?
guard subscribe(onDevice, 0, 0, nil, &subscription) == 0 else { fail("Couldn't look for the iPhone") }
RunLoop.main.run(until: Date().addingTimeInterval(15))
fail("No iPhone found")
