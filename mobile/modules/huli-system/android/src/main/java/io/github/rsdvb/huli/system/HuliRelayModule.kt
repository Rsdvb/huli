package io.github.rsdvb.huli.system

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.decodeBase64

// Private to one signed endpoint. Never change the app's default TLS policy.
private class RelayTrust(val pin: String) : X509TrustManager {
  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
    throw CertificateException()
  }
  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    val leaf = chain.firstOrNull() ?: throw CertificateException()
    val digest = MessageDigest.getInstance("SHA-256").digest(leaf.publicKey.encoded)
    if (Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING) != pin) {
      throw CertificateException("Relay key mismatch")
    }
  }
}

class HuliRelayModule : Module() {
  private val sockets = ConcurrentHashMap<String, WebSocket>()
  private val client by lazy { OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build() }

  override fun definition() = ModuleDefinition {
    Name("HuliRelay")
    Events("socket")

    AsyncFunction("open") { id: String, url: String, pin: String ->
      try {
        require(url.startsWith("wss://"))
        val request = Request.Builder().url(url).build()
        val trust = RelayTrust(pin)
        val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        // The signed IP + leaf SPKI identifies this peer, including IP certs without SAN.
        val pinned = client.newBuilder().sslSocketFactory(tls.socketFactory, trust)
          .hostnameVerifier { host, session ->
            host == request.url.host && runCatching {
              trust.checkServerTrusted(arrayOf(session.peerCertificates.first() as X509Certificate), "TLS")
            }.isSuccess
          }.build()
        synchronized(sockets) {
          sockets.remove(id)?.cancel()
          sockets[id] = pinned.newWebSocket(request, listener(id))
        }
      } catch (_: Exception) {
        closed(id, 1006, force = true)
      }
    }

    AsyncFunction("send") { id: String, data: String, binary: Boolean ->
      val socket = sockets[id] ?: return@AsyncFunction
      val sent = if (binary) data.decodeBase64()?.let { socket.send(it) } == true else socket.send(data)
      if (!sent) {
        socket.cancel()
        closed(id, 1006)
      }
    }
    AsyncFunction("close") { id: String ->
      sockets.remove(id)?.cancel()
      Unit
    }
    OnDestroy {
      for (socket in sockets.values) socket.cancel()
      sockets.clear()
    }
  }

  private fun closed(id: String, code: Int, force: Boolean = false) {
    val removed = synchronized(sockets) { sockets.remove(id) }
    if (removed == null && !force) return
    sendEvent("socket", mapOf("id" to id, "type" to "close", "code" to code))
  }

  private fun listener(id: String) = object : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      sendEvent("socket", mapOf("id" to id, "type" to "open"))
    }
    override fun onMessage(webSocket: WebSocket, text: String) {
      sendEvent("socket", mapOf("id" to id, "type" to "message", "text" to text))
    }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
      sendEvent("socket", mapOf("id" to id, "type" to "message", "binary" to bytes.base64()))
    }
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(1000, null)
      closed(id, code)
    }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      closed(id, 1006)
    }
  }
}
