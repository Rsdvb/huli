import Foundation
import Darwin
import SystemConfiguration

private func ipv4(_ raw: UnsafePointer<sockaddr>) -> String {
    var address = UnsafeRawPointer(raw).assumingMemoryBound(to:sockaddr_in.self).pointee.sin_addr
    var bytes = [CChar](repeating:0,count:Int(INET_ADDRSTRLEN))
    guard inet_ntop(AF_INET,&address,&bytes,socklen_t(INET_ADDRSTRLEN)) != nil else { return "" }
    return String(cString:bytes)
}

private struct Link {
    let name: String
    let index: UInt32
    let address: String
    let mask: UInt32
    let physical: Bool
}
private func interfaces() throws -> [Link] {
    let ethernet = SCNetworkInterfaceCopyAll() as? [SCNetworkInterface] ?? []
    let devices = Set(ethernet.compactMap { item -> String? in
        guard let type = SCNetworkInterfaceGetInterfaceType(item) as String?,
              type == (kSCNetworkInterfaceTypeEthernet as String) || type == (kSCNetworkInterfaceTypeIEEE80211 as String) else { return nil }
        return SCNetworkInterfaceGetBSDName(item) as String?
    })
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0 else { throw Invalid.request }
    defer { freeifaddrs(first) }
    var links = [Link]()
    var current = first
    while let cursor = current {
        let iface = cursor.pointee
        current = iface.ifa_next
        guard let raw = iface.ifa_addr, raw.pointee.sa_family == UInt8(AF_INET),
              let mask = iface.ifa_netmask, iface.ifa_flags & UInt32(IFF_UP) != 0,
              iface.ifa_flags & UInt32(IFF_LOOPBACK) == 0 else { continue }
        let name = String(cString:iface.ifa_name)
        let network = UnsafeRawPointer(mask).assumingMemoryBound(to:sockaddr_in.self).pointee.sin_addr
        links.append(Link(name:name, index:if_nametoindex(iface.ifa_name), address:ipv4(raw),
                          mask:UInt32(bigEndian:network.s_addr), physical:devices.contains(name) && name.hasPrefix("en")))
    }
    return links
}
func routes() throws {
    let state = SCDynamicStoreCreate(nil,"Kite routes" as CFString,nil,nil)
    let info = state.flatMap { SCDynamicStoreCopyValue($0,"State:/Network/Global/IPv4" as CFString) as? [String:Any] }
    for link in try interfaces() where link.physical && link.index != 0 {
        let subnet = UInt32(bigEndian:inet_addr(link.address)) & link.mask
        let address = [24,16,8,0].map { String((subnet >> $0) & 255) }.joined(separator:".")
        let prefix = link.mask.nonzeroBitCount
        if prefix > 0 { print("\(link.index) \(link.address) \(address)/\(prefix) 0") }
        if info?["PrimaryInterface"] as? String == link.name {
            print("\(link.index) \(link.address) 0.0.0.0/0 1")
        }
    }
}

private func endpoint(_ host:String, _ port:UInt16) throws -> sockaddr_in {
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    guard inet_pton(AF_INET,host,&addr.sin_addr) == 1 else { throw Invalid.request }
    return addr
}
private func transfer(_ source:Int32, _ target:Int32) {
    var buffer = [UInt8](repeating:0,count:32768)
    buffer.withUnsafeMutableBytes { bytes in
        guard let ptr = bytes.baseAddress else { return }
        while true {
            let count = Darwin.read(source,ptr,bytes.count)
            if count < 0 && errno == EINTR { continue }
            if count <= 0 { break }
            var offset = 0
            while offset < count {
                let n = Darwin.write(target,ptr.advanced(by:offset),count-offset)
                if n < 0 && errno == EINTR { continue }
                if n <= 0 { return }
                offset += n
            }
        }
    }
}

// No listener. Bind a single outbound socket to the selected interface and local IP.
func openLink(_ args:[String]) throws {
    let tail = args.first == "--ssh-tail"
    guard args.count == (tail ? 4 : 5), let port = UInt16(args.last ?? ""), port > 0 else { throw Invalid.request }
    let source = args[args.count-3], host = args[args.count-2]
    let links = try interfaces()
    let candidates = links.filter { $0.address == source && $0.index > 0 }
    guard candidates.count == 1, let link = candidates.first, !links.contains(where: { $0.address == host }),
          tail ? link.name.hasPrefix("utun") : (link.physical && String(link.index) == args[1]) else { throw Invalid.request }
    var local = try endpoint(source,0), peer = try endpoint(host,port)
    let isTail: (sockaddr_in) -> Bool = { (UInt32(bigEndian:$0.sin_addr.s_addr) >> 22) == 0x191 } // 100.64.0.0/10
    guard isTail(peer) == tail, !tail || isTail(local) else { throw Invalid.request }
    let fd = socket(AF_INET,SOCK_STREAM,0)
    guard fd >= 0 else { throw Invalid.request }
    defer { Darwin.close(fd) }
    var index = link.index
    let size = socklen_t(MemoryLayout<sockaddr_in>.size)
    guard setsockopt(fd,Int32(IPPROTO_IP),IP_BOUND_IF,&index,socklen_t(MemoryLayout<UInt32>.size)) == 0 else { throw Invalid.request }
    let bound = withUnsafePointer(to:&local) { p in
        p.withMemoryRebound(to:sockaddr.self,capacity:1) { Darwin.bind(fd,$0,size) }
    }
    guard bound == 0 else { throw Invalid.request }
    alarm(15)
    let connected = withUnsafePointer(to:&peer) { p in
        p.withMemoryRebound(to:sockaddr.self,capacity:1) { Darwin.connect(fd,$0,size) }
    }
    alarm(0)
    guard connected == 0 else { throw Invalid.request }
    DispatchQueue.global().async {
        transfer(STDIN_FILENO,fd)
        shutdown(fd,SHUT_WR)
    }
    transfer(fd,STDOUT_FILENO)
}
