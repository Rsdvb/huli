import CryptoKit
import ExpoModulesCore
import Foundation
import Security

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
    // HK uses P-256. Re-encode the X9.63 point as SubjectPublicKeyInfo
    // (SecKeyCopyExternalRepresentation alone is not SPKI). Fail closed for other keys.
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      space.host == host, let trust = space.serverTrust,
      let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
      let leaf = chain.first, let key = SecCertificateCopyKey(leaf),
      let bytes = SecKeyCopyExternalRepresentation(key, nil) as Data?,
      let publicKey = try? P256.Signing.PublicKey(x963Representation: bytes),
      Data(SHA256.hash(data: publicKey.derRepresentation)).base64EncodedString()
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
    guard verified else {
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
