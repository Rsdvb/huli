import CryptoKit
import ExpoModulesCore
import Foundation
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

// One ephemeral session per pinned connection. No redirects, shared cookies,
// or changes to ATS or to trust evaluation for other requests.
private final class RelayPeer: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
  let pin: String
  let host: String
  let emit: ([String: Any]) -> Void
  private var verified = false

  init(pin: String, host: String, emit: @escaping ([String: Any]) -> Void) {
    self.pin = pin
    self.host = host
    self.emit = emit
  }

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let space = challenge.protectionSpace
    verified = false
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      space.host == host else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    if pin.isEmpty {
      completionHandler(.performDefaultHandling, nil)
      return
    }
    guard let trust = space.serverTrust,
      let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
      let leaf = chain.first, let key = SecCertificateCopyKey(leaf),
      let spki = relaySPKI(key),
      Data(SHA256.hash(data: spki)).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "") == pin
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    verified = true
    completionHandler(.useCredential, URLCredential(trust: trust))
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol negotiatedProtocol: String?
  ) {
    guard pin.isEmpty || verified else {
      emit(["type": "close", "code": 1006])
      return
    }
    emit(["type": "open"])
    receive(webSocketTask)
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(.string(let text)): self.emit(["type": "message", "text": text])
      case .success(.data(let data)): self.emit(["type": "message", "binary": data.base64EncodedString()])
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

public final class HuliRelayModule: Module {
  private let queue = DispatchQueue(label: "huli.relay")
  private var peers: [String: (URLSession, URLSessionWebSocketTask)] = [:]

  private func event(_ id: String, _ fields: [String: Any]) {
    queue.async {
      guard self.peers[id] != nil else { return }
      if fields["type"] as? String == "close" {
        self.peers.removeValue(forKey: id)?.0.invalidateAndCancel()
      }
      self.sendEvent("socket", fields.merging(["id": id]) { _, new in new })
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HuliRelay")
    Events("socket")
    Constant("systemTrust") { true }

    AsyncFunction("open") { (id: String, address: String, pin: String) in
      guard let url = URL(string: address), url.scheme == "wss", let host = url.host else {
        self.sendEvent("socket", ["id": id, "type": "close", "code": 1006])
        return
      }
      let peer = RelayPeer(pin: pin, host: host) { [weak self] fields in
        self?.event(id, fields)
      }
      let config = URLSessionConfiguration.ephemeral
      config.httpCookieStorage = nil
      config.urlCredentialStorage = nil
      let session = URLSession(configuration: config, delegate: peer, delegateQueue: nil)
      let task = session.webSocketTask(with: url)
      task.maximumMessageSize = 65536
      self.peers.removeValue(forKey: id)?.0.invalidateAndCancel()
      self.peers[id] = (session, task)
      task.resume()
    }.runOnQueue(queue)

    AsyncFunction("send") { (id: String, data: String, binary: Bool) in
      guard let task = self.peers[id]?.1 else { return }
      let message: URLSessionWebSocketTask.Message
      let byteCount: Int
      if binary {
        guard let bytes = Data(base64Encoded: data) else {
          self.event(id, ["type": "close", "code": 1006])
          return
        }
        byteCount = bytes.count
        message = .data(bytes)
      } else {
        byteCount = data.utf8.count
        message = .string(data)
      }
      task.send(message) { [weak self] error in
        if error == nil {
          self?.event(id, ["type": "sent", "bytes": byteCount])
        } else {
          self?.event(id, ["type": "close", "code": 1006])
        }
      }
    }.runOnQueue(queue)

    AsyncFunction("close") { (id: String) -> Void in
      self.peers.removeValue(forKey: id)?.0.invalidateAndCancel()
    }.runOnQueue(queue)

    OnDestroy {
      self.queue.async {
        for (session, _) in self.peers.values { session.invalidateAndCancel() }
        self.peers.removeAll()
      }
    }
  }
}
