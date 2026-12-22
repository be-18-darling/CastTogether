package com.togethercast.app

import android.app.Application
import android.content.Intent
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.*
import kotlin.math.max
import kotlin.math.min

private val ERRORS = mapOf("bad_invite" to "Запрошення недійсне.", "room_full" to "Кімната заповнена.", "host_only" to "Лише хост керує відео.")

private open class Sdp : SdpObserver {
    override fun onCreateSuccess(d: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(e: String?) {}
    override fun onSetFailure(e: String?) {}
}

private open class PcObs : PeerConnection.Observer {
    override fun onSignalingChange(s: PeerConnection.SignalingState?) {}
    override fun onIceConnectionChange(s: PeerConnection.IceConnectionState?) {}
    override fun onIceConnectionReceivingChange(b: Boolean) {}
    override fun onIceGatheringChange(s: PeerConnection.IceGatheringState?) {}
    override fun onIceCandidate(c: IceCandidate?) {}
    override fun onIceCandidatesRemoved(c: Array<out IceCandidate>?) {}
    override fun onAddStream(s: MediaStream?) {}
    override fun onRemoveStream(s: MediaStream?) {}
    override fun onDataChannel(d: DataChannel?) {}
    override fun onRenegotiationNeeded() {}
}

private class Link(val pc: PeerConnection) { var ready = false; val pending = mutableListOf<IceCandidate>() }

class RoomViewModel(app: Application) : AndroidViewModel(app) {
    val egl: EglBase = EglBase.create()
    var status by mutableStateOf("")
    var inRoom by mutableStateOf(false)
    var invite by mutableStateOf("")
    var isHost by mutableStateOf(false)
    var people by mutableStateOf("")
    var nowPlaying by mutableStateOf("")
    var remote by mutableStateOf<VideoTrack?>(null)
    var sharing by mutableStateOf(false)
    val chat = mutableStateListOf<String>()

    private val main = Handler(Looper.getMainLooper())
    private val factory: PeerConnectionFactory
    private val links = HashMap<String, Link>()
    private var signaling: Signaling? = null
    private var me = ""
    private var host = ""
    private var peerIds = listOf<String>()
    private var ice = listOf<PeerConnection.IceServer>()
    private var maxH = 720
    private var maxFps = 30
    private var bitrate = 2_500_000
    private var capturer: ScreenCapturerAndroid? = null
    private var helper: SurfaceTextureHelper? = null
    private var source: VideoSource? = null
    private var track: VideoTrack? = null

    init {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(app).createInitializationOptions())
        // Апаратне кодування й декодування через MediaCodec.
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
            .createPeerConnectionFactory()
    }

    fun create(server: String, name: String) = connect(server, JSONObject().put("type", "create").put("name", name))

    fun join(server: String, name: String, inv: String) {
        val p = inv.substringAfterLast('#').trim().split('.')
        if (p.size != 2 || p.any { it.isEmpty() }) { status = "Вставте запрошення повністю."; return }
        connect(server, JSONObject().put("type", "join").put("name", name).put("code", p[0]).put("token", p[1]))
    }

    private fun connect(server: String, first: JSONObject) {
        leave()
        val s = Signaling({ m -> main.post { runCatching { onMessage(m) } } }, {
            main.post { status = if (inRoom) "З’єднання закрито." else "Не вдалося підключитися."; teardown() }
        })
        if (!s.open(server, first)) { status = "Некоректна адреса сервера."; return }
        status = ""; signaling = s
    }

    fun leave() { teardown(); signaling?.close(); signaling = null }

    private fun teardown() {
        stopShare(); closeLinks()
        inRoom = false; isHost = false; people = ""; invite = ""; nowPlaying = ""; host = ""; me = ""; peerIds = listOf(); chat.clear()
    }

    fun sendChat(text: String) {
        if (text.isNotBlank()) signaling?.send(JSONObject().put("type", "chat").put("text", text.take(1000)))
    }

    private fun onMessage(m: JSONObject) {
        when (m.optString("type")) {
            "joined" -> {
                me = m.getString("id"); invite = "${m.getString("code")}.${m.getString("token")}"
                ice = parseIce(m.getJSONArray("ice"))
                m.optJSONObject("limits")?.let { maxH = it.optInt("maxHeight", 720); maxFps = it.optInt("maxFps", 30) }
                m.optJSONObject("state")?.let { nowPlaying = it.optString("url") }
                inRoom = true; status = "Кімната ${m.getString("code")}"
            }
            "roster" -> onRoster(m)
            "chat" -> { chat.add("${m.optString("from")}: ${m.optString("text")}"); if (chat.size > 200) chat.removeAt(0) }
            "sync" -> nowPlaying = m.optString("url")
            "signal" -> onSignal(m.getString("from"), m.getJSONObject("data"))
            "error" -> status = ERRORS[m.optString("error")] ?: "Помилка: ${m.optString("error")}"
        }
    }

    private fun onRoster(m: JSONObject) {
        val peers = m.getJSONArray("peers")
        peerIds = (0 until peers.length()).map { peers.getJSONObject(it).getString("id") }
        val newHost = m.getString("host")
        if (host != newHost) { stopShare(); closeLinks() }
        host = newHost; isHost = me == host
        people = (0 until peers.length()).joinToString(", ") { peers.getJSONObject(it).getString("name") }
        links.keys.filter { it !in peerIds }.forEach { links.remove(it)?.pc?.close() }
        if (sharing) peerIds.filter { it != me && it !in links }.forEach { offerTo(it) }
    }

    private fun parseIce(a: JSONArray) = (0 until a.length()).map {
        val o = a.getJSONObject(it)
        val b = PeerConnection.IceServer.builder(o.getString("urls"))
        if (o.has("username")) b.setUsername(o.getString("username")).setPassword(o.getString("credential"))
        b.createIceServer()
    }

    private fun newLink(id: String): Link {
        val cfg = PeerConnection.RTCConfiguration(ice).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val pc = factory.createPeerConnection(cfg, object : PcObs() {
            override fun onIceCandidate(c: IceCandidate?) { c?.let { main.post { sendCandidate(id, it) } } }
            override fun onTrack(transceiver: RtpTransceiver?) {
                (transceiver?.receiver?.track() as? VideoTrack)?.let { v -> main.post { remote = v } }
            }
            override fun onConnectionChange(s: PeerConnection.PeerConnectionState?) {
                if (s == PeerConnection.PeerConnectionState.FAILED) main.post { if (isHost && sharing) offer(id, true) }
            }
        })!!
        return Link(pc).also { links[id] = it }
    }

    private fun onSignal(from: String, data: JSONObject) {
        if (data.optBoolean("stop")) { closeLinks(); return }
        val link = links[from] ?: if (from == host && !isHost) newLink(from) else return
        data.optJSONObject("candidate")?.let { c ->
            val ic = IceCandidate(c.optString("sdpMid"), c.optInt("sdpMLineIndex"), c.getString("candidate"))
            if (link.ready) link.pc.addIceCandidate(ic) else link.pending.add(ic)
            return
        }
        val d = data.optJSONObject("description") ?: return
        val sdp = SessionDescription(SessionDescription.Type.fromCanonicalForm(d.getString("type")), d.getString("sdp"))
        link.pc.setRemoteDescription(object : Sdp() {
            override fun onSetSuccess() = main.post {
                link.ready = true; link.pending.forEach { link.pc.addIceCandidate(it) }; link.pending.clear()
                if (sdp.type == SessionDescription.Type.OFFER) answer(from, link)
            }.let { }
        }, sdp)
    }

    private fun answer(to: String, link: Link) {
        link.pc.createAnswer(object : Sdp() {
            override fun onCreateSuccess(d: SessionDescription?) {
                d ?: return
                link.pc.setLocalDescription(object : Sdp() { override fun onSetSuccess() = main.post { sendDesc(to, d) }.let { } }, d)
            }
        }, MediaConstraints())
    }

    private fun offerTo(id: String) {
        val l = newLink(id)
        track?.let { l.pc.addTrack(it, listOf("tc")) }
        l.pc.senders.forEach { s ->
            val p = s.parameters
            if (p.encodings.isNotEmpty()) { p.encodings[0].maxBitrateBps = bitrate; s.setParameters(p) }
        }
        offer(id, false)
    }

    private fun offer(id: String, restart: Boolean) {
        val l = links[id] ?: return
        val c = MediaConstraints()
        if (restart) c.mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
        l.pc.createOffer(object : Sdp() {
            override fun onCreateSuccess(d: SessionDescription?) {
                d ?: return
                l.pc.setLocalDescription(object : Sdp() { override fun onSetSuccess() = main.post { sendDesc(id, d) }.let { } }, d)
            }
        }, c)
    }

    private fun signal(to: String, data: JSONObject) = signaling?.send(JSONObject().put("type", "signal").put("to", to).put("data", data))
    private fun sendDesc(to: String, d: SessionDescription) =
        signal(to, JSONObject().put("description", JSONObject().put("type", d.type.canonicalForm()).put("sdp", d.description)))
    private fun sendCandidate(to: String, c: IceCandidate) =
        signal(to, JSONObject().put("candidate", JSONObject().put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex)))

    /** Запускається після згоди користувача на захоплення екрана та старту foreground-служби. */
    fun startShare(permission: Intent) {
        if (!isHost || sharing) return
        val dm = getApplication<Application>().resources.displayMetrics
        val k = min(1.0, (maxH * 16 / 9).toDouble() / max(dm.widthPixels, dm.heightPixels))
        val w = (dm.widthPixels * k).toInt() and 1.inv()
        val h = (dm.heightPixels * k).toInt() and 1.inv()
        val fps = min(30, maxFps)
        bitrate = (w * h * fps * 0.07).toInt().coerceIn(800_000, 30_000_000)
        val cap = ScreenCapturerAndroid(permission, object : MediaProjection.Callback() { override fun onStop() { main.post { stopShare() } } })
        helper = SurfaceTextureHelper.create("capture", egl.eglBaseContext)
        source = factory.createVideoSource(true)
        cap.initialize(helper, getApplication(), source!!.capturerObserver)
        cap.startCapture(w, h, fps)
        capturer = cap
        track = factory.createVideoTrack("screen", source)
        sharing = true
        peerIds.filter { it != me }.forEach { offerTo(it) }
    }

    fun stopShare() {
        if (!sharing) return
        sharing = false
        links.keys.toList().forEach { signal(it, JSONObject().put("stop", true)) }
        closeLinks()
        runCatching { capturer?.stopCapture() }
        capturer?.dispose(); track?.dispose(); source?.dispose(); helper?.dispose()
        capturer = null; track = null; source = null; helper = null
        getApplication<Application>().stopService(Intent(getApplication(), ShareService::class.java))
    }

    private fun closeLinks() { links.values.forEach { it.pc.close() }; links.clear(); remote = null }

    override fun onCleared() { leave(); factory.dispose(); egl.release() }
}
