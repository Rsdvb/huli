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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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
  private class Peer(val socket: WebSocket) {
    // Only accessed on Expo's serial modulesQueue, like AsyncFunction("send").
    var pending = 0L
  }

  private val sockets = ConcurrentHashMap<String, Peer>()
  private val client by lazy { OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build() }

  override fun definition() = ModuleDefinition {
    Name("HuliRelay")
    Events("socket")
    Constant("systemTrust") { true }

    AsyncFunction("open") { id: String, url: String, pin: String ->
      try {
        require(url.startsWith("wss://"))
        val request = Request.Builder().url(url).build()
        val transport = if (pin.isEmpty()) client else {
          val trust = RelayTrust(pin)
          val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
          // Only the pinned peer may use a certificate without a matching SAN.
          client.newBuilder().sslSocketFactory(tls.socketFactory, trust)
            .hostnameVerifier { host, session ->
              host == request.url.host && runCatching {
                trust.checkServerTrusted(arrayOf(session.peerCertificates.first() as X509Certificate), "TLS")
              }.isSuccess
            }.build()
        }
        synchronized(sockets) {
          sockets.remove(id)?.socket?.cancel()
          sockets[id] = Peer(transport.newWebSocket(request, listener(id)))
        }
      } catch (_: Exception) {
        closed(id, 1006, force = true)
      }
    }

    AsyncFunction("send") { id: String, data: String, binary: Boolean ->
      val peer = sockets[id] ?: return@AsyncFunction
      val bytes = if (binary) data.decodeBase64() else null
      val sent = if (binary) bytes != null && peer.socket.send(bytes) else peer.socket.send(data)
      if (!sent) {
        peer.socket.cancel()
        closed(id, 1006)
        return@AsyncFunction
      }
      val watching = peer.pending > 0
      peer.pending += (bytes?.size ?: data.toByteArray(Charsets.UTF_8).size).toLong()
      if (!watching && peer.pending > 0) watchDrain(id, peer)
    }
    AsyncFunction("close") { id: String ->
      sockets.remove(id)?.socket?.cancel()
      Unit
    }
    OnDestroy {
      for (peer in sockets.values) peer.socket.cancel()
      sockets.clear()
    }
  }

  // OkHttp accepts a send before it writes it. Report deltas so a delayed
  // event never overwrites newer sends still crossing the JS bridge.
  private fun watchDrain(id: String, peer: Peer) {
    appContext.modulesQueue.launch {
      while (peer.pending > 0) {
        delay(16)
        if (sockets[id] !== peer) return@launch
        val queued = peer.socket.queueSize()
        val written = peer.pending - queued
        peer.pending = queued
        if (written > 0) {
          sendEvent("socket", mapOf("id" to id, "type" to "sent", "bytes" to written))
        }
      }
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
