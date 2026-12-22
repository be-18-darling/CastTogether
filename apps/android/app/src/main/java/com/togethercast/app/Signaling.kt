package com.togethercast.app

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Клієнт того самого JSON-протоколу, що й веб-клієнт і розширення Chrome. */
class Signaling(private val onMessage: (JSONObject) -> Unit, private val onClosed: () -> Unit) {
    private val client = OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build()
    private var ws: WebSocket? = null
    @Volatile private var active = true

    fun open(server: String, first: JSONObject): Boolean {
        val url = server.trim().toHttpUrlOrNull() ?: return false
        val req = Request.Builder().url(url.newBuilder().encodedPath("/ws").query(null).fragment(null).build()).build()
        ws = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(first.toString()) }
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (active) runCatching { JSONObject(text) }.getOrNull()?.let(onMessage)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { if (active) onClosed() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { if (active) onClosed() }
        })
        return true
    }

    fun send(o: JSONObject): Boolean = ws?.send(o.toString()) ?: false

    fun close() { active = false; ws?.close(1000, null); ws = null }
}
