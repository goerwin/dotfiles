// Writes the date taken inside a photo or video, for bin/backup-iphone-photos.ts:
// swift set-photo-date.swift <file> <new file> <seconds since 1970> <time zone offset in seconds>
//
// Only the date changes: the image and video data are copied as they are. It
// fails, instead of saving less than the original had, if anything else differs.
import AVFoundation
import CryptoKit
import ImageIO

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("\(message)\n".data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count == 5, let seconds = Double(args[3]), let offset = Int(args[4]), let zone = TimeZone(secondsFromGMT: offset)
else { fail("Usage: set-photo-date.swift <file> <new file> <seconds since 1970> <offset>") }
let source = URL(fileURLWithPath: args[1])
let target = URL(fileURLWithPath: args[2])
let date = Date(timeIntervalSince1970: seconds)

func text(_ format: String) -> String {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.timeZone = zone
  formatter.dateFormat = format
  return formatter.string(from: date)
}

// What must stay the same: every image's pixels, and the extra data of HDR and
// portrait photos.
func contents(_ url: URL) -> [String] {
  guard let image = CGImageSourceCreateWithURL(url as CFURL, nil) else { fail("Couldn't read \(url.path)") }
  var found = ["\(CGImageSourceGetType(image) as String? ?? "")"]
  for index in 0..<CGImageSourceGetCount(image) {
    guard let pixels = CGImageSourceCreateImageAtIndex(image, index, nil)?.dataProvider?.data as Data? else { fail("Couldn't read the image") }
    found.append(SHA256.hash(data: pixels).description)
    for type in [
      kCGImageAuxiliaryDataTypeHDRGainMap, kCGImageAuxiliaryDataTypeISOGainMap, kCGImageAuxiliaryDataTypeDepth,
      kCGImageAuxiliaryDataTypeDisparity, kCGImageAuxiliaryDataTypePortraitEffectsMatte,
    ] {
      let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(image, index, type) as? [CFString: Any]
      if let data = info?[kCGImageAuxiliaryDataInfoData] as? Data { found.append("\(type) \(SHA256.hash(data: data))") }
    }
    let maker = (CGImageSourceCopyPropertiesAtIndex(image, index, nil) as? [CFString: Any])?[kCGImagePropertyMakerAppleDictionary] as? [String: Any]
    // Links the image and video of a Live Photo.
    if let live = maker?["17"] { found.append("live \(live)") }
  }
  return found
}

func exif(_ url: URL) -> [CFString: Any] {
  guard let image = CGImageSourceCreateWithURL(url as CFURL, nil) else { fail("Couldn't read \(url.path)") }
  return (CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])?[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
}

func hasDate(_ url: URL) -> Bool {
  let found = exif(url)
  return found[kCGImagePropertyExifDateTimeOriginal] as? String == text("yyyy:MM:dd HH:mm:ss")
    && found[kCGImagePropertyExifOffsetTimeOriginal] as? String == text("xxx")
}

// ImageIO leaves the dates a HEIC already has. They're plain text of a fixed
// length, so they're replaced in place.
func replaceDates() {
  let old = exif(source)
  guard var data = try? Data(contentsOf: target) else { fail("Couldn't read the new file") }
  func replace(_ key: CFString, with new: String) {
    guard let value = old[key] as? String, value.utf8.count == new.utf8.count else { return }
    // EXIF text ends with a zero byte.
    let from = Data(value.utf8) + [0]
    var start = data.startIndex
    while let range = data.range(of: from, in: start..<data.endIndex) {
      data.replaceSubrange(range, with: Data(new.utf8) + [0])
      start = range.upperBound
    }
  }
  replace(kCGImagePropertyExifDateTimeOriginal, with: text("yyyy:MM:dd HH:mm:ss"))
  replace(kCGImagePropertyExifDateTimeDigitized, with: text("yyyy:MM:dd HH:mm:ss"))
  replace(kCGImagePropertyExifOffsetTimeOriginal, with: text("xxx"))
  do { try data.write(to: target) } catch { fail("Couldn't write the date: \(error.localizedDescription)") }
}

func setImageDate() {
  guard let image = CGImageSourceCreateWithURL(source as CFURL, nil), let type = CGImageSourceGetType(image),
    let destination = CGImageDestinationCreateWithURL(target as CFURL, type, CGImageSourceGetCount(image), nil)
  else { fail("Couldn't open the image") }
  let metadata = CGImageMetadataCreateMutable()
  let zoneText = text("xxx")
  let iso = text("yyyy-MM-dd'T'HH:mm:ssxxx")
  for (property, value) in [
    (kCGImagePropertyExifDateTimeOriginal, text("yyyy:MM:dd HH:mm:ss")), (kCGImagePropertyExifDateTimeDigitized, text("yyyy:MM:dd HH:mm:ss")),
    (kCGImagePropertyExifOffsetTimeOriginal, zoneText), (kCGImagePropertyExifOffsetTimeDigitized, zoneText),
  ] {
    guard CGImageMetadataSetValueMatchingImageProperty(metadata, kCGImagePropertyExifDictionary, property, value as CFString) else { fail("Couldn't set \(property)") }
  }
  for path in ["xmp:CreateDate", "photoshop:DateCreated"] {
    CGImageMetadataSetValueWithPath(metadata, nil, path as CFString, iso as CFString)
  }
  var error: Unmanaged<CFError>?
  let options = [kCGImageDestinationMetadata: metadata, kCGImageDestinationMergeMetadata: true] as CFDictionary
  guard CGImageDestinationCopyImageSource(destination, image, options, &error) else {
    fail("Couldn't write the date: \(error?.takeRetainedValue().localizedDescription ?? "unknown error")")
  }
  if !hasDate(target) { replaceDates() }
  guard hasDate(target) else { fail("The image didn't keep the date") }
  guard contents(source) == contents(target) else { fail("Writing the date would change the image") }
}

// Sets the creation time in the header (moov/mvhd) of an MP4, which has no other
// date. AVFoundation can't rewrite it without exporting the video again.
func setHeaderTime() throws {
  let file = try FileHandle(forUpdating: target)
  defer { try? file.close() }
  func read(_ count: Int, at position: UInt64) throws -> [UInt8] {
    try file.seek(toOffset: position)
    let bytes = [UInt8](try file.read(upToCount: count) ?? Data())
    guard bytes.count == count else { fail("The video's header is incomplete") }
    return bytes
  }
  func number(_ bytes: ArraySlice<UInt8>) -> UInt64 { bytes.reduce(0) { $0 << 8 | UInt64($1) } }
  // The start and end of what's inside the first box of that type.
  func box(_ type: String, from start: UInt64, to end: UInt64) throws -> (UInt64, UInt64) {
    var position = start
    while position + 8 <= end {
      let head = try read(8, at: position)
      var size = number(head[0..<4])
      var length: UInt64 = 8
      if size == 1 { size = number(try read(8, at: position + 8)[...]); length = 16 }
      if size == 0 { size = end - position }
      guard size >= length, size <= end - position else { break }
      if String(decoding: head[4..<8], as: UTF8.self) == type { return (position + length, position + size) }
      position += size
    }
    fail("The video has no \(type) header")
  }
  let (moov, moovEnd) = try box("moov", from: 0, to: try file.seekToEnd())
  let (mvhd, _) = try box("mvhd", from: moov, to: moovEnd)
  // Seconds since 1904, in 4 bytes, or 8 in version 1.
  let time = UInt64(seconds.rounded(.down)) + 2_082_844_800
  let width = try read(1, at: mvhd)[0] == 1 ? 8 : 4
  guard width == 8 || time <= UInt32.max else { fail("The date doesn't fit in the video") }
  let bytes = (0..<width).reversed().map { UInt8(truncatingIfNeeded: time >> UInt64($0 * 8)) }
  for field in 0..<2 {
    // Created, then modified.
    try file.seek(toOffset: mvhd + 4 + UInt64(field * width))
    try file.write(contentsOf: bytes)
  }
}

func setVideoDate() async throws {
  try FileManager.default.copyItem(at: source, to: target)
  let movie = AVMutableMovie(url: target, options: nil)
  let before = try await movie.load(.tracks).count
  if source.pathExtension.uppercased() == "MOV" {
    let item = AVMutableMetadataItem()
    item.identifier = .quickTimeMetadataCreationDate
    item.dataType = kCMMetadataBaseDataType_UTF8 as String
    item.value = text("yyyy-MM-dd'T'HH:mm:ssxx") as NSString
    movie.metadata = try await movie.load(.metadata).filter { $0.identifier != .quickTimeMetadataCreationDate } + [item]
    // Only the header is written again, not the video data.
    try movie.writeHeader(to: target, fileType: .mov, options: .addMovieHeaderToDestination)
  } else {
    try setHeaderTime()
  }
  let saved = AVURLAsset(url: target)
  let after = try await saved.load(.tracks).count
  let written = try await saved.load(.creationDate)?.load(.dateValue)
  guard before == after, let written, abs(written.timeIntervalSince(date)) <= 1 else { fail("The video didn't keep the date") }
}

try? FileManager.default.removeItem(at: target)
if ["MOV", "MP4", "M4V"].contains(source.pathExtension.uppercased()) {
  do { try await setVideoDate() } catch { fail("Couldn't write the date: \(error.localizedDescription)") }
} else {
  setImageDate()
}
