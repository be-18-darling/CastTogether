import AVFoundation
import Foundation
import WebRTC

private let errors = ["bad_invite": "Запрошення недійсне.", "room_full": "Кімната заповнена.", "host_only": "Лише хост керує відео."]

final class PcDelegate: NSObject, RTCPeerConnectionDelegate {
    var onCandidate: (RTCIceCandidate) -> Void = { _ in }
    var onTrack: (RTCVideoTrack) -> Void = { _ in }
    var onState: (RTCPeerConnectionState) -> Void = { _ in }
    func peerConnection(_ p: RTCPeerConnection, didChange s: RTCSignalingState) {}
    func peerConnection(_ p: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ p: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ p: RTCPeerConnection) {}
    func peerConnection(_ p: RTCPeerConnection, didChange s: RTCIceConnectionState) {}
    func peerConnection(_ p: RTCPeerConnection, didChange s: RTCIceGatheringState) {}
    func peerConnection(_ p: RTCPeerConnection, didGenerate c: RTCIceCandidate) { onCandidate(c) }
    func peerConnection(_ p: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ p: RTCPeerConnection, didOpen d: RTCDataChannel) {}
    func peerConnection(_ p: RTCPeerConnection, didStartReceivingOn t: RTCRtpTransceiver) {
        if let v = t.receiver.track as? RTCVideoTrack { onTrack(v) }
    }
    func peerConnection(_ p: RTCPeerConnection, didChange s: RTCPeerConnectionState) { onState(s) }
}

final class Link {
    let pc: RTCPeerConnection
    let delegate: PcDelegate
    var ready = false
    var pending: [RTCIceCandidate] = []
    init(pc: RTCPeerConnection, delegate: PcDelegate) { self.pc = pc; self.delegate = delegate }
}

@MainActor
final class RoomModel: ObservableObject {
    @Published var status = ""
    @Published var inRoom = false
    @Published var invite = ""
    @Published var isHost = false
    @Published var people = ""
    @Published var nowPlaying = ""
    @Published var chat: [String] = []
    @Published var remote: RTCVideoTrack?
    @Published var local: RTCVideoTrack?
    @Published var sharing = false

    private static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        // Кодування H.264 апаратне, через VideoToolbox.
        return RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(), decoderFactory: RTCDefaultVideoDecoderFactory())
    }()
    private var signaling: Signaling?
    private var links: [String: Link] = [:]
    private var me = "", host = "", peerIds: [String] = []
    private var ice: [RTCIceServer] = []
    private var maxH = 720, maxFps = 30, bitrate = 2_500_000
    private var capturer: RTCCameraVideoCapturer?
    private var source: RTCVideoSource?

    func create(server: String, name: String) { connect(server, ["type": "create", "name": name]) }

    func join(server: String, name: String, invite: String) {
        let p = (invite.components(separatedBy: "#").last ?? "").trimmingCharacters(in: .whitespaces).components(separatedBy: ".")
        guard p.count == 2, !p[0].isEmpty, !p[1].isEmpty else { status = "Вставте запрошення повністю."; return }
        connect(server, ["type": "join", "name": name, "code": p[0], "token": p[1]])
    }

    private func connect(_ server: String, _ first: [String: Any]) {
        leave()
        let s = Signaling(onMessage: { [weak self] m in Task { @MainActor in self?.handle(m) } },
                          onClosed: { [weak self] in Task { @MainActor in
                              guard let self else { return }
                              self.status = self.inRoom ? "З’єднання закрито." : "Не вдалося підключитися."; self.teardown() } })
        guard s.open(server: server, first: first) else { status = "Некоректна адреса сервера."; return }
        status = ""; signaling = s
    }

    func leave() { teardown(); signaling?.close(); signaling = nil }

    private func teardown() {
        stopShare(); closeLinks()
        inRoom = false; isHost = false; people = ""; invite = ""; nowPlaying = ""; host = ""; me = ""; peerIds = []; chat = []
    }

    func sendChat(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespaces)
        if !t.isEmpty { signaling?.send(["type": "chat", "text": String(t.prefix(1000))]) }
    }

    private func handle(_ m: [String: Any]) {
        switch m["type"] as? String {
        case "joined":
            me = m["id"] as? String ?? ""
            invite = "\(m["code"] ?? "").\(m["token"] ?? "")"
            ice = (m["ice"] as? [[String: Any]] ?? []).compactMap { o in
                guard let u = o["urls"] as? String else { return nil }
                return RTCIceServer(urlStrings: [u], username: o["username"] as? String, credential: o["credential"] as? String)
            }
            if let l = m["limits"] as? [String: Any] { maxH = l["maxHeight"] as? Int ?? 720; maxFps = l["maxFps"] as? Int ?? 30 }
            if let s = m["state"] as? [String: Any] { nowPlaying = s["url"] as? String ?? "" }
            inRoom = true; status = "Кімната \(m["code"] ?? "")"
        case "roster": onRoster(m)
        case "chat":
            chat.append("\(m["from"] ?? ""): \(m["text"] ?? "")")
            if chat.count > 200 { chat.removeFirst() }
        case "sync": nowPlaying = m["url"] as? String ?? ""
        case "signal": if let f = m["from"] as? String, let d = m["data"] as? [String: Any] { onSignal(f, d) }
        case "error": let e = m["error"] as? String ?? ""; status = errors[e] ?? "Помилка: \(e)"
        default: break
        }
    }

    private func onRoster(_ m: [String: Any]) {
        let peers = m["peers"] as? [[String: Any]] ?? []
        peerIds = peers.compactMap { $0["id"] as? String }
        let newHost = m["host"] as? String ?? ""
        if host != newHost { stopShare(); closeLinks() }
        host = newHost; isHost = me == host
        people = peers.compactMap { $0["name"] as? String }.joined(separator: ", ")
        for id in links.keys where !peerIds.contains(id) { links[id]?.pc.close(); links[id] = nil }
        if sharing { for id in peerIds where id != me && links[id] == nil { offerTo(id) } }
    }

    private func newLink(_ id: String) -> Link {
        let cfg = RTCConfiguration()
        cfg.iceServers = ice; cfg.sdpSemantics = .unifiedPlan
        let d = PcDelegate()
        let pc = Self.factory.peerConnection(with: cfg, constraints: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil), delegate: d)!
        d.onCandidate = { [weak self] c in Task { @MainActor in self?.sendCandidate(id, c) } }
        d.onTrack = { [weak self] v in Task { @MainActor in self?.remote = v } }
        d.onState = { [weak self] s in Task { @MainActor in
            if s == .failed, let self, self.isHost, self.sharing { self.offer(id, restart: true) } } }
        let l = Link(pc: pc, delegate: d); links[id] = l
        return l
    }

    private func onSignal(_ from: String, _ data: [String: Any]) {
        if data["stop"] as? Bool == true { closeLinks(); return }
        let link: Link
        if let l = links[from] { link = l } else if from == host && !isHost { link = newLink(from) } else { return }
        if let c = data["candidate"] as? [String: Any], let sdp = c["candidate"] as? String {
            let ic = RTCIceCandidate(sdp: sdp, sdpMLineIndex: Int32(c["sdpMLineIndex"] as? Int ?? 0), sdpMid: c["sdpMid"] as? String)
            if link.ready { link.pc.add(ic) { _ in } } else { link.pending.append(ic) }
            return
        }
        guard let d = data["description"] as? [String: Any], let t = d["type"] as? String, let sdp = d["sdp"] as? String,
              t == "offer" || t == "answer" else { return }
        let type: RTCSdpType = t == "offer" ? .offer : .answer
        link.pc.setRemoteDescription(RTCSessionDescription(type: type, sdp: sdp)) { [weak self] err in
            Task { @MainActor in
                guard let self, err == nil else { return }
                link.ready = true
                link.pending.forEach { link.pc.add($0) { _ in } }; link.pending.removeAll()
                if type == .offer { self.answer(from, link) }
            }
        }
    }

    private func answer(_ to: String, _ link: Link) {
        link.pc.answer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { [weak self] d, _ in
            guard let d else { return }
            link.pc.setLocalDescription(d) { _ in Task { @MainActor in self?.sendDesc(to, d) } }
        }
    }

    private func offerTo(_ id: String) {
        let l = newLink(id)
        if let t = local {
            l.pc.add(t, streamIds: ["tc"])
            if let s = l.pc.senders.first { let p = s.parameters; p.encodings.first?.maxBitrateBps = NSNumber(value: bitrate); s.parameters = p }
        }
        offer(id, restart: false)
    }

    private func offer(_ id: String, restart: Bool) {
        guard let l = links[id] else { return }
        let c = RTCMediaConstraints(mandatoryConstraints: restart ? ["IceRestart": "true"] : nil, optionalConstraints: nil)
        l.pc.offer(for: c) { [weak self] d, _ in
            guard let d else { return }
            l.pc.setLocalDescription(d) { _ in Task { @MainActor in self?.sendDesc(id, d) } }
        }
    }

    private func signal(_ to: String, _ data: [String: Any]) { signaling?.send(["type": "signal", "to": to, "data": data]) }
    private func sendDesc(_ to: String, _ d: RTCSessionDescription) {
        signal(to, ["description": ["type": d.type == .offer ? "offer" : "answer", "sdp": d.sdp]])
    }
    private func sendCandidate(_ to: String, _ c: RTCIceCandidate) {
        signal(to, ["candidate": ["candidate": c.sdp, "sdpMid": c.sdpMid ?? "", "sdpMLineIndex": Int(c.sdpMLineIndex)]])
    }

    /// Трансляція камери. Системну трансляцію екрана (ReplayKit Broadcast Extension) ще не реалізовано.
    func startCamera() {
        guard isHost, !sharing else { return }
        AVCaptureDevice.requestAccess(for: .video) { ok in Task { @MainActor in self.beginCamera(ok) } }
    }

    private func beginCamera(_ ok: Bool) {
        guard ok else { status = "Немає доступу до камери."; return }
        let devices = RTCCameraVideoCapturer.captureDevices()
        guard let dev = devices.first(where: { $0.position == .front }) ?? devices.first,
              let fmt = RTCCameraVideoCapturer.supportedFormats(for: dev)
                .filter({ CMVideoFormatDescriptionGetDimensions($0.formatDescription).height <= Int32(maxH) }).last
        else { status = "Камеру не знайдено."; return }
        let dim = CMVideoFormatDescriptionGetDimensions(fmt.formatDescription)
        let fps = min(min(30, maxFps), Int(fmt.videoSupportedFrameRateRanges.first?.maxFrameRate ?? 30))
        bitrate = min(max(Int(Double(dim.width) * Double(dim.height) * Double(fps) * 0.07), 800_000), 30_000_000)
        let src = Self.factory.videoSource()
        let cap = RTCCameraVideoCapturer(delegate: src)
        cap.startCapture(with: dev, format: fmt, fps: fps)
        source = src; capturer = cap
        local = Self.factory.videoTrack(with: src, trackId: "camera")
        sharing = true
        for id in peerIds where id != me { offerTo(id) }
    }

    func stopShare() {
        guard sharing else { return }
        sharing = false
        for id in links.keys { signal(id, ["stop": true]) }
        closeLinks()
        capturer?.stopCapture(); capturer = nil; source = nil; local = nil
    }

    private func closeLinks() { links.values.forEach { $0.pc.close() }; links.removeAll(); remote = nil }
}
