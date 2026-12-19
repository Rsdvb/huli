import CryptoKit
import ExpoModulesCore
import Foundation
import Network
import Security

// Security exports public EC keys as X9.63 points and RSA keys as PKCS#1.
// The signed pin covers the entire SubjectPublicKeyInfo, including its algorithm.
private func relaySPKI(_ key: SecKey) -> Data? {
  guard let attributes = SecKeyCopyAttributes(key) as? [String: Any],
    let type = attributes[kSecAttrKeyType as String] as? String,
    let bits = attributes[kSecAttrKeySizeInBits as String] as? Int,
    let bytes = SecKeyCopyExternalRepresentation(key, nil) as Data?
  else { return nil }

  if type == kSecAttrKeyTypeRSA as String {
    return rsaSPKI(bytes)
  }
  guard type == kSecAttrKeyTypeECSECPrimeRandom as String else { return nil }
  switch bits {
  case 256:
    return try? P256.Signing.PublicKey(x963Representation: bytes).derRepresentation
  case 384:
    return try? P384.Signing.PublicKey(x963Representation: bytes).derRepresentation
  case 521:
    return try? P521.Signing.PublicKey(x963Representation: bytes).derRepresentation
  default:
    return nil
  }
}

// Definite, minimal DER lengths. Reject anything outside the supported range.
private func der(_ tag: UInt8, _ value: Data) -> Data? {
  let count = value.count
  var result = Data([tag])
  switch count {
  case 0..<128:
    result.append(UInt8(count))
  case 128...255:
    result.append(contentsOf: [0x81, UInt8(count)])
  case 256...65535:
    result.append(contentsOf: [0x82, UInt8(count >> 8), UInt8(count & 0xff)])
  default:
    return nil
  }
  result.append(value)
  return result
}

private func rsaSPKI(_ publicKey: Data) -> Data? {
  // rsaEncryption (1.2.840.113549.1.1.1), NULL parameters, zero unused bits.
  let algorithm = Data([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ])
  guard publicKey.first == 0x30, let bits = der(0x03, Data([0]) + publicKey) else { return nil }
  return der(0x30, algorithm + bits)
}

private func spkiPin(_ trust: SecTrust) -> String? {
  guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
    let leaf = chain.first, let key = SecCertificateCopyKey(leaf),
    let spki = relaySPKI(key)
  else { return nil }
  return Data(SHA256.hash(data: spki)).base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

private func closeCodeValue(_ code: NWProtocolWebSocket.CloseCode) -> Int {
  switch code {
  case .protocolCode(let defined):
    return Int(defined.rawValue)
  case .applicationCode(let value):
    return Int(value)
  case .privateCode(let value):
    return Int(value)
  @unknown default:
    return 1006
  }
}

private protocol RelayConnection: AnyObject {
  func send(_ data: String, binary: Bool)
  func close()
}

// Ephemeral URLSession for system-CA relays (empty pin): standard system trust,
// no redirects, no shared cookies or credentials.
private final class SystemRelayDelegate: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable
{
  let host: String
  let emit: ([String: Any]) -> Void

  init(host: String, emit: @escaping ([String: Any]) -> Void) {
    self.host = host
    self.emit = emit
  }

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let space = challenge.protectionSpace
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      space.host == host
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.performDefaultHandling, nil)
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol negotiatedProtocol: String?
  ) {
    emit(["type": "open"])
    receive(webSocketTask)
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(.string(let text)): self.emit(["type": "message", "text": text])
      case .success(.data(let data)):
        self.emit(["type": "message", "binary": data.base64EncodedString()])
      default:
        let code = task.closeCode.rawValue
        self.emit(["type": "close", "code": code == 0 ? 1006 : code])
        return
      }
      self.receive(task)
    }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?
  ) {
    if error != nil { emit(["type": "close", "code": 1006]) }
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    emit(["type": "close", "code": closeCode.rawValue])
  }
}

private final class SystemRelayConnection: RelayConnection {
  private let session: URLSession
  private let task: URLSessionWebSocketTask
  private let emit: ([String: Any]) -> Void

  init(url: URL, host: String, emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
    let delegate = SystemRelayDelegate(host: host, emit: emit)
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    self.session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    self.task = session.webSocketTask(with: url)
    self.task.maximumMessageSize = 65536
    self.task.resume()
  }

  func send(_ data: String, binary: Bool) {
    let message: URLSessionWebSocketTask.Message
    let byteCount: Int
    if binary {
      guard let bytes = Data(base64Encoded: data) else {
        emit(["type": "close", "code": 1006])
        return
      }
      byteCount = bytes.count
      message = .data(bytes)
    } else {
      byteCount = data.utf8.count
      message = .string(data)
    }
    task.send(message) { [emit] error in
      if error == nil {
        emit(["type": "sent", "bytes": byteCount])
      } else {
        emit(["type": "close", "code": 1006])
      }
    }
  }

  func close() {
    session.invalidateAndCancel()
  }
}

// Network.framework TLS+WebSocket for SPKI-pinned relays (IP regions and pinned
// self-hosted relays). URLSession rejects self-signed public IP certificates
// under strict App Transport Security even after delegate credential acceptance.
// All state runs exclusively on the module's serial queue.
private final class PinnedRelayConnection: RelayConnection {
  private let pin: String
  private let queue: DispatchQueue
  private let emit: ([String: Any]) -> Void
  private var connection: NWConnection?
  private var verified = false
  private var opened = false
  private var closed = false
  private var closeScheduled = false

  init(url: URL, pin: String, queue: DispatchQueue, emit: @escaping ([String: Any]) -> Void) {
    self.pin = pin
    self.queue = queue
    self.emit = emit
    start(url)
  }

  private func start(_ url: URL) {
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
    sec_protocol_options_set_tls_resumption_enabled(tls.securityProtocolOptions, false)
    sec_protocol_options_set_verify_block(
      tls.securityProtocolOptions,
      { [weak self] _, secTrust, complete in
        guard let self, !self.closed else {
          complete(false)
          return
        }
        let trust = sec_trust_copy_ref(secTrust).takeRetainedValue()
        let matched = spkiPin(trust) == self.pin
        self.verified = matched
        complete(matched)
      },
      queue)

    let ws = NWProtocolWebSocket.Options()
    ws.autoReplyPing = true
    ws.maximumMessageSize = 65536

    let params = NWParameters(tls: tls)
    params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)

    let conn = NWConnection(to: .url(url), using: params)
    self.connection = conn
    conn.stateUpdateHandler = { [weak self] state in
      guard let self, !self.closed else { return }
      switch state {
      case .ready:
        guard !self.opened else { return }
        guard self.verified else {
          self.fail(1006)
          return
        }
        self.opened = true
        self.emit(["type": "open"])
        self.receive()
      case .waiting(_), .failed(_):
        if !self.opened {
          self.fail(1006)
        } else {
          self.schedulePostOpenClose()
        }
      case .cancelled:
        self.fail(1006)
      default:
        break
      }
    }
    conn.start(queue: queue)
  }

  // A peer that sends a WebSocket close frame (e.g. 4403/4404) and immediately
  // drops TCP may surface .failed before receiveMessage delivers the buffered
  // close frame. Allow the in-flight receive to drain first, with a short cap.
  private func schedulePostOpenClose() {
    guard !closeScheduled else { return }
    closeScheduled = true
    queue.asyncAfter(deadline: .now() + .milliseconds(100)) { [weak self] in
      self?.fail(1006)
    }
  }

  private func receive() {
    guard !closed, let conn = connection else { return }
    conn.receiveMessage { [weak self] data, context, isComplete, error in
      guard let self, !self.closed else { return }
      if let meta = context?.protocolMetadata(definition: NWProtocolWebSocket.definition)
        as? NWProtocolWebSocket.Metadata
      {
        switch meta.opcode {
        case .close:
          self.fail(closeCodeValue(meta.closeCode))
          return
        case .text:
          guard isComplete else {
            self.fail(1009)
            return
          }
          guard let text = String(data: data ?? Data(), encoding: .utf8) else {
            self.fail(1007)
            return
          }
          self.emit(["type": "message", "text": text])
        case .binary:
          guard isComplete else {
            self.fail(1009)
            return
          }
          self.emit(["type": "message", "binary": (data ?? Data()).base64EncodedString()])
        default:
          break
        }
      }
      if error != nil || (isComplete && context == nil && data == nil) {
        self.fail(1006)
        return
      }
      self.receive()
    }
  }

  func send(_ data: String, binary: Bool) {
    guard opened, !closed, let conn = connection else { return }
    let payload: Data
    let opcode: NWProtocolWebSocket.Opcode
    if binary {
      guard let bytes = Data(base64Encoded: data) else {
        fail(1006)
        return
      }
      payload = bytes
      opcode = .binary
    } else {
      payload = Data(data.utf8)
      opcode = .text
    }
    let meta = NWProtocolWebSocket.Metadata(opcode: opcode)
    let context = NWConnection.ContentContext(identifier: "relay", metadata: [meta])
    let byteCount = payload.count
    conn.send(
      content: payload, contentContext: context, isComplete: true,
      completion: .contentProcessed { [weak self] error in
        guard let self, !self.closed else { return }
        if error == nil {
          self.emit(["type": "sent", "bytes": byteCount])
        } else {
          self.fail(1006)
        }
      })
  }

  private func fail(_ code: Int) {
    guard !closed else { return }
    closed = true
    connection?.stateUpdateHandler = nil
    connection?.cancel()
    connection = nil
    emit(["type": "close", "code": code])
  }

  func close() {
    closed = true
    connection?.stateUpdateHandler = nil
    connection?.cancel()
    connection = nil
  }
}

public final class HuliRelayModule: Module {
  private let queue = DispatchQueue(label: "huli.relay")
  private var peers: [String: RelayConnection] = [:]

  private func event(_ id: String, _ fields: [String: Any]) {
    queue.async {
      guard self.peers[id] != nil else { return }
      if fields["type"] as? String == "close" {
        self.peers.removeValue(forKey: id)?.close()
      }
      self.sendEvent("socket", fields.merging(["id": id]) { _, new in new })
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HuliRelay")
    Events("socket")
    Constant("systemTrust") { true }

    AsyncFunction("open") { (id: String, address: String, pin: String) in
      guard let url = URL(string: address), url.scheme == "wss",
        let host = url.host, !host.isEmpty
      else {
        self.sendEvent("socket", ["id": id, "type": "close", "code": 1006])
        return
      }
      let emit: ([String: Any]) -> Void = { [weak module = self] fields in
        module?.event(id, fields)
      }
      self.peers.removeValue(forKey: id)?.close()
      if pin.isEmpty {
        self.peers[id] = SystemRelayConnection(url: url, host: host, emit: emit)
      } else {
        self.peers[id] = PinnedRelayConnection(url: url, pin: pin, queue: self.queue, emit: emit)
      }
    }.runOnQueue(queue)

    AsyncFunction("send") { (id: String, data: String, binary: Bool) in
      self.peers[id]?.send(data, binary: binary)
    }.runOnQueue(queue)

    AsyncFunction("close") { (id: String) -> Void in
      self.peers.removeValue(forKey: id)?.close()
    }.runOnQueue(queue)

    OnDestroy {
      self.queue.async {
        for peer in self.peers.values { peer.close() }
        self.peers.removeAll()
      }
    }
  }
}
