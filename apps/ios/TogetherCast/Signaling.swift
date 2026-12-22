import Foundation

/// Клієнт того самого JSON-протоколу, що й веб, Chrome і Android.
final class Signaling {
    private var task: URLSessionWebSocketTask?
    private let onMessage: ([String: Any]) -> Void
    private let onClosed: () -> Void
    private var active = true

    init(onMessage: @escaping ([String: Any]) -> Void, onClosed: @escaping () -> Void) {
        self.onMessage = onMessage
        self.onClosed = onClosed
    }

    func open(server: String, first: [String: Any]) -> Bool {
        guard var c = URLComponents(string: server.trimmingCharacters(in: .whitespaces)),
              let scheme = c.scheme, ["http", "https"].contains(scheme), c.host != nil else { return false }
        c.scheme = scheme == "https" ? "wss" : "ws"; c.path = "/ws"; c.query = nil; c.fragment = nil
        guard let url = c.url else { return false }
        let t = URLSession.shared.webSocketTask(with: url)
        task = t; t.resume()
        send(first); receive(t); ping(t)
        return true
    }

    func send(_ o: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return }
        task?.send(.string(s)) { _ in }
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            guard let self, self.active else { return }
            switch result {
            case .success(.string(let s)):
                if let d = s.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { self.onMessage(o) }
                self.receive(t)
            case .success: self.receive(t)
            case .failure: self.onClosed()
            }
        }
    }

    private func ping(_ t: URLSessionWebSocketTask) {
        DispatchQueue.global().asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, self.active else { return }
            t.sendPing { _ in }; self.ping(t)
        }
    }

    func close() { active = false; task?.cancel(with: .normalClosure, reason: nil); task = nil }
}
