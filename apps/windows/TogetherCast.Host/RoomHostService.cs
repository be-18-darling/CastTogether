// Файл компілюється й у WPF-проєкт (Desktop), де неявних using для ASP.NET Core та System.IO немає.
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using System.IO;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

public sealed record HostOptions(int Port = 8787, bool Lan = false, int? MaxPeers = null,
    string Stun = "stun:stun.l.google.com:19302", string? TurnUrl = null, string? TurnSecret = null, string? AccountSecret = null, string[]? AllowedOrigins = null);

// Локальний Room Host Service: той самий протокол, що й services/signaling-server (Node).
public sealed class RoomHostService(HostOptions o)
{
    sealed class Peer(WebSocket ws)
    {
        public string Id = "", Name = ""; public Room? Room; public double Tokens = 200; public long Last = Environment.TickCount64;
        readonly SemaphoreSlim gate = new(1, 1);
        public Task CloseOutput() => ws.State == WebSocketState.Open ? ws.CloseOutputAsync(WebSocketCloseStatus.PolicyViolation, "kicked", CancellationToken.None) : Task.CompletedTask;
        public async Task Send(object m)
        {
            if (ws.State != WebSocketState.Open) return;
            var bytes = JsonSerializer.SerializeToUtf8Bytes(m);
            await gate.WaitAsync();
            try { await ws.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None); } catch { } finally { gate.Release(); }
        }
    }
    sealed record Plan(int MaxPeers, int MaxHeight, int MaxFps, bool Voice);
    // Дзеркало packages/shared-types/plans.js
    static readonly Dictionary<string, Plan> Plans = new() { ["free"] = new(5, 2160, 60, false), ["plus"] = new(15, 1080, 30, true), ["pro"] = new(30, 2160, 60, true) };
    sealed record QueueItem(string Url, string By);
    sealed record SyncState(string Url, bool Playing, double Time, double Rate, long At);
    sealed class Room
    {
        public string Code = "", Token = ""; public readonly List<Peer> Peers = []; public readonly HashSet<string> Controllers = []; public readonly List<QueueItem> Queue = []; public int Seq; public string? Host; public SyncState? State; public bool Dead; public string Tier = "free"; public Plan Plan = Plans["free"]; public readonly object L = new();
    }

    const int MaxMessage = 64 * 1024;
    readonly Dictionary<string, Room> rooms = [];

    public static async Task<(WebApplication App, string Url)> StartAsync(HostOptions o)
    {
        var b = WebApplication.CreateSlimBuilder();
        b.Logging.ClearProviders();
        b.WebHost.UseUrls($"http://{(o.Lan ? "0.0.0.0" : "127.0.0.1")}:{o.Port}");
        var app = b.Build();
        var host = new RoomHostService(o);
        var web = Path.Combine(AppContext.BaseDirectory, "web");
        app.UseWebSockets();
        app.Map("/ws", (HttpContext c) => host.Socket(c));
        app.MapGet("/", () => Results.File(Path.Combine(web, "index.html"), "text/html; charset=utf-8"));
        app.MapGet("/quality.js", () => Results.File(Path.Combine(web, "quality.js"), "text/javascript; charset=utf-8"));
        await app.StartAsync();
        return (app, app.Urls.First().Replace("0.0.0.0", "localhost"));
    }

    static string? S(JsonNode? n, int max) => n is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 0 && s.Length <= max ? s : null;
    static bool Num(JsonNode? n, out double d) { d = 0; return n is JsonValue v && v.TryGetValue(out d) && double.IsFinite(d) && d >= 0; }
    static bool Url(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) && (s == "" || (s.Length <= 2000 &&
        (s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || s.StartsWith("https://", StringComparison.OrdinalIgnoreCase))));
    static string Pad(string s) { s = s.Replace('-', '+').Replace('_', '/'); return s.PadRight((s.Length + 3) / 4 * 4, '='); }
    // Токен акаунта: base64url(JSON).base64url(HMAC-SHA256), той самий формат, що в packages/authentication.
    static JsonObject? VerifyToken(string token, string secret)
    {
        var parts = token.Split('.');
        if (token.Length > 1000 || parts.Length != 2 || parts[0].Length == 0) return null;
        try
        {
            var want = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(parts[0]));
            if (!CryptographicOperations.FixedTimeEquals(Convert.FromBase64String(Pad(parts[1])), want)) return null;
            var c = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(Pad(parts[0])))) as JsonObject;
            return c?["exp"] is JsonValue e && e.TryGetValue<double>(out var exp) && exp * 1000 > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() ? c : null;
        }
        catch { return null; }
    }
    static bool Same(string a, string b) { var x = Encoding.UTF8.GetBytes(a); var y = Encoding.UTF8.GetBytes(b); return x.Length == y.Length && CryptographicOperations.FixedTimeEquals(x, y); }

    static JsonObject? Parse(string raw)
    {
        JsonObject? m;
        try { m = JsonNode.Parse(raw) as JsonObject; } catch { return null; }
        if (m is null || S(m["type"], 16) is not string t) return null;
        var ok = t switch
        {
            "ping" => true,
            "create" => S(m["name"], 32) is not null && (m["auth"] is null || S(m["auth"], 1000) is not null),
            "join" => S(m["name"], 32) is not null && S(m["code"], 12) is not null && S(m["token"], 64) is not null,
            "chat" => S(m["text"], 1000) is not null,
            "sync" => Url(m["url"]) && m["playing"] is JsonValue pv && pv.TryGetValue<bool>(out _) && Num(m["time"], out _) && Num(m["rate"], out var r) && r is >= 0.25 and <= 4,
            "signal" => S(m["to"], 16) is not null && m["data"] is JsonObject,
            "grant" => S(m["to"], 16) is not null && m["allow"] is JsonValue gv && gv.TryGetValue<bool>(out _),
            "kick" => S(m["to"], 16) is not null,
            "queue_add" => S(m["url"], 2000) is not null && Url(m["url"]),
            "queue_remove" => m["index"] is JsonValue iv && iv.TryGetValue<int>(out var idx) && idx is >= 0 and < 50,
            "queue_next" => true,
            _ => false,
        };
        return ok ? m : null;
    }

    object[] Ice(string id)
    {
        var l = new List<object> { new { urls = o.Stun } };
        if (o.TurnUrl is not null && o.TurnSecret is not null)
        {
            var user = $"{DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 3600}:{id}";
            var cred = Convert.ToBase64String(HMACSHA1.HashData(Encoding.UTF8.GetBytes(o.TurnSecret), Encoding.UTF8.GetBytes(user)));
            l.Add(new { urls = o.TurnUrl, username = user, credential = cred });
        }
        return [.. l];
    }
    string[] Lan() => !o.Lan ? [] : NetworkInterface.GetAllNetworkInterfaces()
        .SelectMany(i => i.GetIPProperties().UnicastAddresses).Select(a => a.Address)
        .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !System.Net.IPAddress.IsLoopback(a)).Select(a => a.ToString()).ToArray();

    async Task Socket(HttpContext ctx)
    {
        if (!ctx.WebSockets.IsWebSocketRequest) { ctx.Response.StatusCode = 400; return; }
        var origin = ctx.Request.Headers.Origin.ToString();
        if (origin.Length > 0 && !OriginOk(origin, ctx.Request.Host.Value)) { ctx.Response.StatusCode = 403; return; }
        using var ws = await ctx.WebSockets.AcceptWebSocketAsync();
        var p = new Peer(ws);
        var buf = new byte[4096]; using var ms = new MemoryStream();
        try
        {
            while (ws.State == WebSocketState.Open)
            {
                ms.SetLength(0); WebSocketReceiveResult r;
                do
                {
                    r = await ws.ReceiveAsync(buf, CancellationToken.None);
                    if (r.MessageType == WebSocketMessageType.Close) goto done;
                    ms.Write(buf, 0, r.Count);
                    if (ms.Length > MaxMessage) { await ws.CloseAsync(WebSocketCloseStatus.MessageTooBig, null, CancellationToken.None); goto done; }
                } while (!r.EndOfMessage);
                var now = Environment.TickCount64; // сплеск до 200 повідомлень, далі 50 на секунду
                p.Tokens = Math.Min(200, p.Tokens + (now - p.Last) / 1000.0 * 50); p.Last = now;
                if (p.Tokens < 1) { await ws.CloseAsync(WebSocketCloseStatus.PolicyViolation, "rate_limited", CancellationToken.None); goto done; }
                p.Tokens -= 1;
                await OnMessage(p, Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length));
            }
        }
        catch (Exception) { }
        done: await Leave(p);
    }

    bool OriginOk(string origin, string host) =>
        origin.StartsWith("chrome-extension://", StringComparison.Ordinal) || (o.AllowedOrigins?.Contains(origin) ?? false) ||
        (Uri.TryCreate(origin, UriKind.Absolute, out var u) && string.Equals(u.Authority, host, StringComparison.OrdinalIgnoreCase));

    static object QueueMsg(Room r) => new { type = "queue", items = r.Queue.Select(q => new { url = q.Url, by = q.By }).ToArray() };
    static Task Broadcast(Room r, object msg) { Peer[] ps; lock (r.L) ps = [.. r.Peers]; return Task.WhenAll(ps.Select(x => x.Send(msg))); }

    static Task Fail(Peer p, string error) => p.Send(new { type = "error", error });

    async Task OnMessage(Peer p, string raw)
    {
        var m = Parse(raw);
        if (m is null) { await Fail(p, "bad_message"); return; }
        var type = (string)m["type"]!;
        if (type == "ping") { await p.Send(new { type = "pong" }); return; }
        if (type is "create" or "join") { await Enter(p, type, m); return; }
        var room = p.Room;
        if (room is null) { await Fail(p, "not_in_room"); return; }
        switch (type)
        {
            case "chat":
                Peer[] all; lock (room.L) all = [.. room.Peers];
                var chat = new { type = "chat", from = p.Name, text = (string)m["text"]! };
                await Task.WhenAll(all.Select(x => x.Send(chat)));
                break;
            case "sync":
                Peer[] others; bool isHost;
                var st = new SyncState((string)m["url"]!, (bool)m["playing"]!, (double)m["time"]!, (double)m["rate"]!, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                lock (room.L) { isHost = p.Id == room.Host || room.Controllers.Contains(p.Id); if (isHost) room.State = st; others = [.. room.Peers.Where(x => x != p)]; }
                if (!isHost) { await Fail(p, "host_only"); break; }
                var sync = new { type = "sync", url = st.Url, playing = st.Playing, time = st.Time, rate = st.Rate, at = st.At };
                await Task.WhenAll(others.Select(x => x.Send(sync)));
                break;
            case "grant": case "kick":
                Peer? t; bool hostOnly;
                lock (room.L)
                {
                    hostOnly = p.Id == room.Host;
                    t = room.Peers.FirstOrDefault(x => x.Id == (string)m["to"]!);
                    if (hostOnly && t is not null && t.Id != room.Host && type == "grant")
                    { if ((bool)m["allow"]!) room.Controllers.Add(t.Id); else room.Controllers.Remove(t.Id); }
                }
                if (!hostOnly) { await Fail(p, "host_only"); break; }
                if (t is null || t.Id == room.Host) { await Fail(p, "bad_target"); break; }
                if (type == "kick") { await t.Send(new { type = "kicked" }); try { await t.CloseOutput(); } catch { } await Leave(t); }
                else await Roster(room);
                break;
            case "queue_add":
                bool added; object qmsg;
                lock (room.L) { added = room.Queue.Count < 50; if (added) room.Queue.Add(new QueueItem((string)m["url"]!, p.Name)); qmsg = QueueMsg(room); }
                if (!added) { await Fail(p, "queue_full"); break; }
                await Broadcast(room, qmsg);
                break;
            case "queue_remove": case "queue_next":
                string? err = null; object? nextSync = null; object qmsg2;
                lock (room.L)
                {
                    if (p.Id != room.Host && !room.Controllers.Contains(p.Id)) err = "not_allowed";
                    else if (type == "queue_remove") { var i = (int)m["index"]!; if (i >= room.Queue.Count) err = "bad_index"; else room.Queue.RemoveAt(i); }
                    else if (room.Queue.Count == 0) err = "queue_empty";
                    else
                    {
                        var n = room.Queue[0]; room.Queue.RemoveAt(0);
                        var at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        room.State = new SyncState(n.Url, false, 0, 1, at);
                        nextSync = new { type = "sync", url = n.Url, playing = false, time = 0.0, rate = 1.0, at };
                    }
                    qmsg2 = QueueMsg(room);
                }
                if (err is not null) { await Fail(p, err); break; }
                if (nextSync is not null) await Broadcast(room, nextSync);
                await Broadcast(room, qmsg2);
                break;
            case "signal":
                Peer? target; string? host;
                lock (room.L) { host = room.Host; target = room.Peers.FirstOrDefault(x => x.Id == (string)m["to"]!); }
                var voice = m["data"] is JsonObject vd && vd["voice"] is JsonValue vv && vv.TryGetValue<bool>(out var vb) && vb;
                if (voice && !room.Plan.Voice) { await Fail(p, "voice_not_allowed"); break; }
                if (target is null || target == p || (!voice && p.Id != host && target.Id != host)) { await Fail(p, "bad_target"); break; }
                await target.Send(new { type = "signal", from = p.Id, data = m["data"] });
                break;
        }
    }

    async Task Enter(Peer p, string type, JsonObject m)
    {
        if (p.Room is not null) { await Fail(p, "already_in_room"); return; }
        Room? room;
        if (type == "create")
        {
            var tier = "free";
            if (m["auth"] is not null)
            {
                var c = o.AccountSecret is null ? null : VerifyToken((string)m["auth"]!, o.AccountSecret);
                if (c is null) { await Fail(p, "bad_auth"); return; }
                if (c["until"] is JsonValue u && u.TryGetValue<double>(out var until) && until * 1000 > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                    && c["tier"] is JsonValue tv && tv.TryGetValue<string>(out var claimed) && Plans.ContainsKey(claimed)) tier = claimed;
            }
            lock (rooms)
            {
                if (rooms.Count >= 100) room = null;
                else
                {
                    room = new Room { Tier = tier, Plan = Plans[tier], Code = Convert.ToHexString(RandomNumberGenerator.GetBytes(4)), Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant() };
                    rooms[room.Code] = room;
                }
            }
            if (room is null) { await Fail(p, "server_full"); return; }
        }
        else
        {
            lock (rooms) rooms.TryGetValue((string)m["code"]!, out room);
            if (room is null || !Same(room.Token, (string)m["token"]!)) { await Fail(p, "bad_invite"); return; }
        }
        string? fail = null; object? hello = null;
        lock (room.L)
        {
            if (room.Dead) fail = "bad_invite";
            else if (type == "join" && room.Peers.Count >= (o.MaxPeers ?? room.Plan.MaxPeers)) fail = "room_full";
            else
            {
                p.Room = room; p.Name = (string)m["name"]!; p.Id = (++room.Seq).ToString();
                room.Peers.Add(p); room.Host ??= p.Id;
                var s = room.State; object? state = null;
                if (s is not null)
                {
                    var t = s.Playing ? s.Time + (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - s.At) / 1000.0 * s.Rate : s.Time;
                    state = new { url = s.Url, playing = s.Playing, time = t, rate = s.Rate, at = s.At };
                }
                hello = new { type = "joined", id = p.Id, code = room.Code, token = room.Token, lan = Lan(), ice = Ice(p.Id), tier = room.Tier, limits = new { maxPeers = room.Plan.MaxPeers, maxHeight = room.Plan.MaxHeight, maxFps = room.Plan.MaxFps, voice = room.Plan.Voice }, state };
            }
        }
        if (fail is not null) { await Fail(p, fail); return; }
        await p.Send(hello!);
        await Roster(room);
        object queue; lock (room.L) queue = QueueMsg(room);
        await p.Send(queue);
    }

    static async Task Roster(Room r)
    {
        Peer[] ps; string? host; string[] ctl;
        lock (r.L) { ps = [.. r.Peers]; host = r.Host; ctl = [.. r.Controllers]; }
        var msg = new { type = "roster", host, peers = ps.Select(x => new { id = x.Id, name = x.Name }).ToArray(), controllers = ctl };
        await Task.WhenAll(ps.Select(x => x.Send(msg)));
    }

    async Task Leave(Peer p)
    {
        var r = p.Room;
        if (r is null) return;
        p.Room = null;
        bool empty;
        lock (r.L)
        {
            r.Controllers.Remove(p.Id); r.Peers.Remove(p); empty = r.Peers.Count == 0;
            if (empty) r.Dead = true; else if (r.Host == p.Id) r.Host = r.Peers[0].Id;
        }
        if (empty) lock (rooms) rooms.Remove(r.Code); else await Roster(r);
    }
}
