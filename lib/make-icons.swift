// Renders app icons from a square SVG. Needs only Xcode.
import AppKit

let usage = """
  usage: make-icons.swift <icon.svg> <output>...
    --ios <folder>         iOS AppIcon.appiconset: one 1024px image
    --mac <folder>         macOS AppIcon.appiconset: every size, 16 to 1024px
    --icns <file>          macOS .icns file
    --png <pixels>:<file>  one PNG of the SVG as drawn, repeatable
  Draw the art to the edges of the square: Mac icons get their margins and rounded
  corners here. An SVG that already has them works too, but not for --ios.
  """

let arguments = Array(CommandLine.arguments.dropFirst())

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(1)
}

/// The sizes a Mac icon needs, named as iconutil expects.
let macImages = [16, 32, 128, 256, 512].flatMap { size in
  [1, 2].map { scale in
    (size: size, scale: scale, name: "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png")
  }
}

func render(_ svg: NSImage, pixels: Int, opaque: Bool = false) -> Data {
  let alpha: CGImageAlphaInfo = opaque ? .noneSkipLast : .premultipliedLast
  guard
    let context = CGContext(
      data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: alpha.rawValue)
  else { fail("Can't render at \(pixels)px.") }
  NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
  svg.draw(in: NSRect(x: 0, y: 0, width: pixels, height: pixels))
  guard let image = context.makeImage(),
    let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
  else { fail("Can't render at \(pixels)px.") }
  return png
}

/// The art on the macOS icon grid (824pt body, 185pt corners on a 1024pt canvas),
/// with the faint border my icons share.
func macShape(_ file: String) throws -> NSImage {
  let art = try XMLDocument(contentsOf: URL(fileURLWithPath: file))
  guard let root = art.rootElement() else { throw CocoaError(.fileReadCorruptFile) }
  func value(_ name: String) -> String? { root.attribute(forName: name)?.stringValue }
  if value("viewBox") == nil, let width = value("width"), let height = value("height") {
    root.addAttribute(
      XMLNode.attribute(withName: "viewBox", stringValue: "0 0 \(width) \(height)") as! XMLNode)
  }
  for (name, size) in [("x", "100"), ("y", "100"), ("width", "824"), ("height", "824")] {
    root.removeAttribute(forName: name)
    root.addAttribute(XMLNode.attribute(withName: name, stringValue: size) as! XMLNode)
  }
  let shaped = """
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <clipPath id="mac-shape"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
    <g clip-path="url(#mac-shape)">\(root.xmlString)</g>
    <rect x="103" y="103" width="818" height="818" rx="182" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="6"/>
    </svg>
    """
  guard let image = NSImage(data: Data(shaped.utf8)) else { throw CocoaError(.fileReadCorruptFile) }
  return image
}

func fillsSquare(_ svg: NSImage) -> Bool {
  guard let bitmap = NSBitmapImageRep(data: render(svg, pixels: 256)) else { return false }
  return !(0..<bitmap.pixelsHigh).contains { y in
    (0..<bitmap.pixelsWide).contains { x in (bitmap.colorAt(x: x, y: y)?.alphaComponent ?? 0) < 1 }
  }
}

func write(_ data: Data, _ path: String) throws {
  let url = URL(fileURLWithPath: path)
  try FileManager.default.createDirectory(
    at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
  try data.write(to: url)
}

/// What each folder holds so far, since iOS and Mac icons can share one.
var iconsets: [String: [[String: String]]] = [:]

func writeContents(_ images: [[String: String]], _ folder: String) throws {
  let key = URL(fileURLWithPath: folder).standardizedFileURL.path
  iconsets[key, default: []] += images
  let contents: [String: Any] = ["images": iconsets[key]!, "info": ["author": "xcode", "version": 1]]
  let json = try JSONSerialization.data(
    withJSONObject: contents, options: [.prettyPrinted, .sortedKeys])
  try write(json + Data("\n".utf8), "\(folder)/Contents.json")
}

func writeIOS(_ svg: NSImage, _ folder: String) throws {
  // The App Store rejects icons with transparency, and iOS rounds the corners itself.
  if !fillsSquare(svg) {
    fail("--ios needs an SVG that fills the whole square, without rounded corners or margins.")
  }
  try write(render(svg, pixels: 1024, opaque: true), "\(folder)/AppIcon.png")
  try writeContents(
    [["filename": "AppIcon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"]],
    folder)
}

func writeMacImages(_ svg: NSImage, _ folder: String) throws {
  // Art that's already shaped is drawn as it is.
  let icon = fillsSquare(svg) ? try macShape(arguments[0]) : svg
  for image in macImages {
    try write(render(icon, pixels: image.size * image.scale), "\(folder)/\(image.name)")
  }
}

func writeMac(_ svg: NSImage, _ folder: String) throws {
  try writeMacImages(svg, folder)
  try writeContents(
    macImages.map {
      [
        "filename": $0.name, "idiom": "mac", "scale": "\($0.scale)x", "size": "\($0.size)x\($0.size)",
      ]
    }, folder)
}

func writeIcns(_ svg: NSImage, _ file: String) throws {
  let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: temporary) }
  let iconset = temporary.appendingPathComponent("AppIcon.iconset").path
  let icns = temporary.appendingPathComponent("AppIcon.icns")
  try writeMacImages(svg, iconset)
  let iconutil = Process()
  iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
  iconutil.arguments = ["-c", "icns", iconset, "-o", icns.path]
  try iconutil.run()
  iconutil.waitUntilExit()
  guard iconutil.terminationStatus == 0 else { throw CocoaError(.fileWriteUnknown) }
  try write(try Data(contentsOf: icns), file)
}

guard arguments.count >= 3, arguments.count % 2 == 1 else { fail(usage) }
guard let svg = NSImage(contentsOfFile: arguments[0]), svg.size.width > 0 else {
  fail("Can't read \(arguments[0]).")
}
guard svg.size.width == svg.size.height else { fail("\(arguments[0]) isn't square.") }
// macOS leaves filters out without failing, so a shadow would just disappear.
if let source = try? String(contentsOfFile: arguments[0], encoding: .utf8), source.contains("<filter") {
  fail("\(arguments[0]) uses <filter>, which macOS can't draw.")
}

// Every argument is checked before anything is written.
let outputs = stride(from: 1, to: arguments.count, by: 2).map { index -> (String, () throws -> Void) in
  let value = arguments[index + 1]
  switch arguments[index] {
  case "--ios": return (value, { try writeIOS(svg, value) })
  case "--mac": return (value, { try writeMac(svg, value) })
  case "--icns": return (value, { try writeIcns(svg, value) })
  case "--png":
    let parts = value.split(separator: ":", maxSplits: 1).map(String.init)
    guard parts.count == 2, let pixels = Int(parts[0]), (1...4096).contains(pixels) else {
      fail("--png needs <pixels>:<file>, not \(value).")
    }
    return (parts[1], { try write(render(svg, pixels: pixels), parts[1]) })
  default: fail("Unknown option \(arguments[index]).\n\(usage)")
  }
}
for (path, run) in outputs {
  do { try run() } catch { fail("Can't write \(path): \(error.localizedDescription)") }
  print("Wrote \(path)")
}
