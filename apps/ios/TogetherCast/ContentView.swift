import SwiftUI
import WebRTC

struct VideoView: UIViewRepresentable {
    let track: RTCVideoTrack?
    final class Coordinator { var current: RTCVideoTrack? }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> RTCMTLVideoView {
        let v = RTCMTLVideoView(); v.videoContentMode = .scaleAspectFit; return v
    }
    func updateUIView(_ v: RTCMTLVideoView, context: Context) {
        context.coordinator.current?.remove(v); track?.add(v); context.coordinator.current = track
    }
    static func dismantleUIView(_ v: RTCMTLVideoView, coordinator: Coordinator) { coordinator.current?.remove(v) }
}

struct ContentView: View {
    @StateObject private var model = RoomModel()
    @State private var server = "http://192.168.0.10:8787"
    @State private var name = ""
    @State private var inviteText = ""
    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("TogetherCast").font(.title2.bold())
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.yellow) }
            if model.inRoom { room } else { lobby }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(red: 0.08, green: 0.09, blue: 0.17).ignoresSafeArea())
        .preferredColorScheme(.dark)
    }

    private var lobby: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Адреса сервера кімнати", text: $server).textInputAutocapitalization(.never).autocorrectionDisabled().textFieldStyle(.roundedBorder)
            TextField("Ваше ім’я", text: $name).textFieldStyle(.roundedBorder)
            Button("Створити кімнату") { model.create(server: server, name: name.trimmingCharacters(in: .whitespaces)) }
                .buttonStyle(.borderedProminent).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            TextField("Запрошення КОД.токен", text: $inviteText).textInputAutocapitalization(.never).autocorrectionDisabled().textFieldStyle(.roundedBorder)
            Button("Приєднатися") { model.join(server: server, name: name.trimmingCharacters(in: .whitespaces), invite: inviteText) }
                .buttonStyle(.bordered).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    private var room: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack { Color.black; VideoView(track: model.remote ?? model.local) }.aspectRatio(16 / 9, contentMode: .fit)
            Text("Учасники: \(model.people)" + (model.isHost ? " (ви хост)" : ""))
            if !model.nowPlaying.isEmpty { Text("Відео хоста: \(model.nowPlaying)") }
            Text("Запрошення: \(model.invite)").textSelection(.enabled)
            HStack {
                if model.isHost {
                    Button(model.sharing ? "Зупинити камеру" : "Транслювати камеру") { model.sharing ? model.stopShare() : model.startCamera() }
                        .buttonStyle(.borderedProminent)
                }
                Button("Вийти") { model.leave() }.buttonStyle(.bordered)
            }
            ScrollView { LazyVStack(alignment: .leading) { ForEach(Array(model.chat.enumerated()), id: \.offset) { Text($0.element) } } }
            HStack {
                TextField("Повідомлення", text: $text).textFieldStyle(.roundedBorder).onSubmit(send)
                Button("OK", action: send).buttonStyle(.borderedProminent)
            }
        }
    }

    private func send() { model.sendChat(text); text = "" }
}
