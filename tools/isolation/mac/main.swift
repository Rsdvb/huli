import AppKit
import UniformTypeIdentifiers
import CryptoKit
import Security

enum Invalid: Error { case request }
func field() throws -> String {
    guard let line = readLine(), line.utf8.count <= 8192,
          !line.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
    else { throw Invalid.request }
    return line
}
func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
}

// A random key in the local user's Keychain authenticates the same scope as on Windows.
// The ticket alone is useless on another computer. Never store host keys in the VM.
func localKey(create: Bool) throws -> SymmetricKey {
    let query: [String:Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "local.huli.app.cage.access.v1",
        kSecAttrAccount as String: "local-grants",
        kSecAttrSynchronizable as String: false
    ]
    var lookup = query
    lookup[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &result)
    if status == errSecSuccess, let bytes = result as? Data, bytes.count == 32 {
        return SymmetricKey(data: bytes)
    }
    guard create && status == errSecItemNotFound else { throw Invalid.request }
    let key = SymmetricKey(size: .bits256)
    var item = query
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Invalid.request }
    return key
}
func scopeData() throws -> Data {
    let scope = try field()
    guard scope.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil else { throw Invalid.request }
    return Data(("Kite.Mac.Access.v1/" + scope).utf8)
}
func restore() throws {
    let scope = try scopeData()
    guard let data = Data(base64Encoded: try field()) else { throw Invalid.request }
    let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: data), using: localKey(create: false), authenticating: scope)
    guard let text = String(data: plain, encoding: .utf8) else { throw Invalid.request }
    print(text)
}

func dialog(_ title: String, _ info: String, _ button: String, _ content: [NSView] = []) -> Bool {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = info
    alert.addButton(withTitle: "取消")
    alert.addButton(withTitle: button)
    if !content.isEmpty {
        let stack = NSStackView(views: content)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.setFrameSize(NSSize(width: 450, height: stack.fittingSize.height))
        alert.accessoryView = stack
    }
    app.activate()
    return alert.runModal() == .alertSecondButtonReturn
}
func accessPanel() throws {
    let account = try field(), project = try field(), remote = try field()
    let scope = try scopeData(), target = try field()
    guard let previous = Int(try field()), (0...63).contains(previous),
          target.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil else { throw Invalid.request }
    let priorApps = try field(), connected = try field() == "1"
    let labels = ["虚拟机内工具免逐条确认", "仅当前 SSH 目标免逐条确认", "Mac 本机命令（可访问项目外的文件和凭据）",
                  "纸鸢本机浏览器", "控制 Mac 软件", "永久开启此项目的选定权限"]
    let checks = labels.enumerated().map { i, title in
        let check = NSButton(checkboxWithTitle: title, target: nil, action: nil)
        check.isEnabled = !(i == 1 && remote.isEmpty || (i == 3 || i == 4) && !connected)
        check.state = check.isEnabled && previous & (1 << i) != 0 ? .on : .off
        return check
    }
    let choices = NSPopUpButton(frame: .zero, pullsDown: false)
    choices.addItems(withTitles:["按勾选项授权","全部撤销","部分访问这台电脑（选定软件与浏览器）","完全访问这台电脑"])
    let info = [account,project,remote,"本机工具会把操作结果传给模型。授权独立于虚拟机内的浏览器。"].filter { !$0.isEmpty }.joined(separator:"\n")
    guard dialog("设置隔离对话权限", info, "继续", [choices as NSView] + checks.map { $0 as NSView }) else { print("cancel"); return }
    var mode = 0
    for i in 0..<5 where checks[i].isEnabled && checks[i].state == .on { mode |= 1 << i }
    let preset = choices.indexOfSelectedItem
    if preset == 1 { mode = 0 }
    if preset == 2 {
        guard connected else { print("cancel"); return }
        mode = 24 | (mode & 3)
    }
    // Full access also stops asking inside the VM and for the selected SSH target.
    if preset == 3 { mode = 5 | (connected ? 24 : 0) | (remote.isEmpty ? 0 : 2) }
    if mode == 0 {
        guard dialog("全部撤销？", account + "\n" + project + "\n清除已保存的权限并断开当前 SSH 目标。", "撤销") else { print("cancel"); return }
        print("0 -")
        return
    }
    var apps = "-"
    var selected = (0..<5).filter { mode & (1 << $0) != 0 }.map { labels[$0] }
    if mode & 16 != 0 {
        if preset == 3 || (preset == 0 && priorApps == "*" && dialog("继续允许所有可控软件？", "选择取消可改为指定软件。", "全部允许")) {
            apps = "*"
            selected.append("所有可控软件，含前台操作")
        } else {
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.applicationBundle]
            panel.allowsMultipleSelection = true
            panel.directoryURL = URL(fileURLWithPath:"/Applications")
            panel.message = "选择只允许后台操作的 Mac 应用（最多 16 个）"
            guard panel.runModal() == .OK, (1...16).contains(panel.urls.count) else { print("cancel"); return }
            let paths = panel.urls.map { $0.resolvingSymlinksInPath().path }
            apps = paths.map { digest($0) }.joined(separator:",")
            selected += paths
        }
    }
    let remember = checks[5].state == .on
    let details = [account,project] + (mode & 2 != 0 ? [remote] : []) + selected
    guard dialog(remember ? "永久允许以下权限？" : "仅允许本次会话？", details.joined(separator:"\n"), "允许") else { print("cancel"); return }
    var result = "\(mode) \(apps)"
    if remember {
        let destination = mode & 2 == 0 ? "-" : target
        let payload = Data("v2 \(mode) \(destination) \(apps)".utf8)
        let sealed = try AES.GCM.seal(payload, using: localKey(create:true), authenticating:scope)
        guard let data = sealed.combined else { throw Invalid.request }
        result += " " + data.base64EncodedString()
    }
    print(result)
}

func picker() throws {
    var rows = [[String]]()
    while let line = readLine() {
        let cells = line.components(separatedBy:"\t")
        guard cells.count == 6, rows.count < 4096 else { throw Invalid.request }
        rows.append(cells)
    }
    guard !rows.isEmpty else { throw Invalid.request }
    let choices = NSPopUpButton(frame:.zero,pullsDown:false)
    for (i,r) in rows.enumerated() {
        choices.addItem(withTitle:"\(i+1) · \(r[0] == "VM" ? "虚拟机" : "Mac") · \(r[1]) · \(r[3])@\(r[2]):\(r[4])")
    }
    guard dialog("选择本次对话的 SSH 目标", "Mac 使用本机已配置的身份。虚拟机使用独立密钥。", "选择", [choices]) else { print("cancel"); return }
    let i = choices.indexOfSelectedItem
    guard rows.indices.contains(i) else { throw Invalid.request }
    if rows[i][0] != "VM" { print(i); return }
    let inputs = ["", "22", "id_ed25519"].map { val in
        let input = NSTextField(string:val)
        input.widthAnchor.constraint(equalToConstant:360).isActive = true
        return input
    }
    inputs[0].placeholderString = "远程用户名"
    guard dialog("使用虚拟机身份连接 " + rows[i][2], "依次填写用户名、端口、虚拟机内的密钥文件名。", "选择", inputs) else { print("cancel"); return }
    print(([String(i)] + inputs.map { $0.stringValue }).joined(separator:"\t"))
}

do {
    let args = Array(CommandLine.arguments.dropFirst())
    switch args.first {
    case "--platform": clipboardLoop()
    case "--session-access": _ = NSApplication.shared; try accessPanel()
    case "--read-access": try restore()
    case "--save-access":
        let scope = try scopeData()
        let value = try field()
        guard value.hasPrefix("v2 "), value.utf8.count <= 2048 else { throw Invalid.request }
        let box = try AES.GCM.seal(Data(value.utf8), using: localKey(create:true), authenticating:scope)
        guard let data = box.combined else { throw Invalid.request }
        print(data.base64EncodedString())
    case "--access-apps":
        var seen = Set<String>()
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
            guard let url = app.bundleURL else { continue }
            let path = url.resolvingSymlinksInPath()
            let name = path.lastPathComponent
            guard seen.insert(path.path).inserted, name.rangeOfCharacter(from: .controlCharacters) == nil else { continue }
            print(digest(path.path) + "\t" + name)
        }
    case "--pick-ssh": _ = NSApplication.shared; try picker()
    case "--confirm-ssh":
        let label = try field(), command = try field()
        guard dialog("允许执行这条 SSH 命令？", label + "\n\n" + command + "\n\n输出会发送给模型。", "仅此一次") else { exit(1) }
    case "--ssh-link","--ssh-tail": try openLink(args)
    case "--ssh-routes": try routes()
    default: throw Invalid.request
    }
} catch { exit(1) }
