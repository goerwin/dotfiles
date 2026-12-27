// Lists and copies the photos and videos of the iPhone connected by cable, for
// bin/backup-iphone-photos.ts. It uses ImageCaptureCore, like Image Capture, and
// never changes anything on the phone.
//
// Prints one JSON object per line: {"status"} while it waits, then one
// {"device", "icloud", "files"}. After that it reads lines from stdin, "<index
// in files>\t<folder>", and answers each with {"index", "name"} or {"index",
// "error"}. Ends when stdin does, or with {"fatal"} and exit code 1.
import Foundation
import ImageCaptureCore

func emit(_ object: [String: Any]) {
  var line = try! JSONSerialization.data(withJSONObject: object)
  line.append(10)
  FileHandle.standardOutput.write(line)
}

func fail(_ message: String) -> Never {
  emit(["fatal": message])
  exit(1)
}

func after(_ seconds: Double, _ action: @escaping () -> Void) {
  DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: action)
}

final class Phone: NSObject, ICDeviceBrowserDelegate, ICCameraDeviceDelegate {
  let browser = ICDeviceBrowser()
  var camera: ICCameraDevice?
  var files: [ICCameraFile] = []
  var listed = false

  func start() {
    browser.delegate = self
    // By cable only.
    browser.browsedDeviceTypeMask = ICDeviceTypeMask(
      rawValue: ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue)!
    browser.start()
    after(3) {
      if self.camera == nil { emit(["status": "Connect the iPhone by cable and unlock it"]) }
    }
    after(60) {
      if self.camera == nil { fail("No iPhone found. Connect it by cable, unlock it and tap Trust.") }
    }
  }

  func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
    guard let found = device as? ICCameraDevice, found.productKind == "iPhone" else { return }
    if camera != nil { fail("More than one iPhone is connected. Leave only one.") }
    camera = found
    found.delegate = self
    // The originals, not copies converted to JPEG and H.264.
    found.mediaPresentation = .originalAssets
    found.requestOpenSession()
    // A phone that's already unlocked also counts as locked for a few seconds.
    after(6) {
      if !self.listed && found.isAccessRestrictedAppleDevice { emit(["status": "Unlock the iPhone"]) }
    }
    after(180) {
      if !self.listed { fail("Couldn't read the iPhone's photos. Unlock it, tap Trust if it asks, and try again.") }
    }
  }

  // Only called once the phone has listed everything.
  func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
    if listed { return }
    listed = true
    guard let serial = device.serialNumberString, !serial.isEmpty else { fail("The iPhone didn't say which one it is.") }
    var rows: [[String: Any]] = []
    func add(_ file: ICCameraFile, asset: String) {
      files.append(file)
      var row: [String: Any] = ["asset": asset, "name": file.name ?? "", "size": Int64(file.fileSize)]
      if let date = file.creationDate { row["created"] = Int64(date.timeIntervalSince1970 * 1000) }
      if let date = file.modificationDate { row["modified"] = Int64(date.timeIntervalSince1970 * 1000) }
      rows.append(row)
    }
    for case let file as ICCameraFile in device.mediaFiles ?? [] {
      // Stays the same for as long as the photo is on the phone.
      let asset = file.relatedUUID ?? "\(file.parentFolder?.name ?? "")/\(file.name ?? "")"
      add(file, asset: asset)
      // The video of a Live Photo, or the list of edits (.AAE).
      for case let sidecar as ICCameraFile in file.sidecarFiles ?? [] { add(sidecar, asset: asset) }
    }
    emit(["device": serial, "icloud": device.iCloudPhotosEnabled, "files": rows])
    DispatchQueue.global().async {
      while let line = readLine() {
        DispatchQueue.main.async { self.copy(line) }
      }
      exit(0)
    }
  }

  func copy(_ line: String) {
    let parts = line.split(separator: "\t", maxSplits: 1).map(String.init)
    guard parts.count == 2, let index = Int(parts[0]), files.indices.contains(index) else { fail("Bad request: \(line)") }
    let options: [ICDownloadOption: Any] = [
      .downloadsDirectoryURL: URL(fileURLWithPath: parts[1], isDirectory: true), .overwrite: true,
    ]
    _ = files[index].requestDownload(options: options) { name, error in
      if let name, error == nil {
        emit(["index": index, "name": name])
      } else {
        emit(["index": index, "error": error?.localizedDescription ?? "Unknown error"])
      }
    }
  }

  func didRemove(_ device: ICDevice) { fail("The iPhone was disconnected.") }
  func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
    if device === camera { fail("The iPhone was disconnected.") }
  }

  func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {}
  func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}
  func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {}
  func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
  func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
  func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
  func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: Error?) {}
  func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: Error?) {}
  func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
  func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
  func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}
}

let phone = Phone()
phone.start()
RunLoop.main.run()
