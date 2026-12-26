import AppKit

private func operation(_ fields: [String]) throws -> String {
    let board = NSPasteboard.general
    if fields == ["revision"] { return String(board.changeCount) }
    let excluded = ["org.nspasteboard.ConcealedType","org.nspasteboard.TransientType"]
    guard !(board.types ?? []).contains(where: { excluded.contains($0.rawValue) }) else { throw Invalid.request }
    if fields == ["files"] {
        guard board.types?.contains(.fileURL) == true else { return "" }
        guard let list = board.readObjects(forClasses: [NSURL.self],
                    options: [.urlReadingFileURLsOnly:true]) as? [URL],
              (1...100).contains(list.count) else { throw Invalid.request }
        return list.map { Data($0.path.utf8).base64EncodedString() }.joined(separator:" ")
    }
    guard fields.first == "drop", (3...102).contains(fields.count), let revision = Int(fields[1])
    else { throw Invalid.request }
    let urls: [NSURL] = try fields.dropFirst(2).map { encoded in
        guard let data = Data(base64Encoded: encoded), let path = String(data:data,encoding:.utf8),
              path.hasPrefix("/"), !path.contains("\0") else { throw Invalid.request }
        return URL(fileURLWithPath: path) as NSURL
    }
    guard board.changeCount == revision else { return "changed" }
    board.clearContents()
    guard board.writeObjects(urls) else { throw Invalid.request }
    return String(board.changeCount)
}

func clipboardLoop() {
    while let line = readLine() {
        autoreleasepool {
            do { print("ok " + (try operation(line.components(separatedBy:" ")))) }
            catch { print("error") }
            fflush(stdout)
        }
    }
}
