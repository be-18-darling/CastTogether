// Native Messaging host для Chrome/Edge: 4 байти довжини (LE) + JSON. Не потребує Node.js.
using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Nodes;

const int Max = 64 * 1024;
const string Version = "0.1.0";
var allowed = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "allowed-origin.txt")).Trim();
if (args.Length == 0 || args[0] != allowed) { Console.Error.WriteLine("origin not allowed"); return 2; }

var stdin = Console.OpenStandardInput();
var stdout = Console.OpenStandardOutput();

void Reply(JsonObject m)
{
    m["v"] = 1;
    var body = Encoding.UTF8.GetBytes(m.ToJsonString());
    var header = new byte[4];
    BinaryPrimitives.WriteUInt32LittleEndian(header, (uint)body.Length);
    stdout.Write(header); stdout.Write(body); stdout.Flush();
}

void Handle(string raw)
{
    JsonObject? m;
    try { m = JsonNode.Parse(raw) as JsonObject; }
    catch { Reply(new JsonObject { ["type"] = "error", ["error"] = "bad_json" }); return; }
    var id = m?["id"] is JsonValue iv && iv.TryGetValue<string>(out var idText) && idText.Length <= 64 ? idText : null;
    var type = m?["type"] is JsonValue tv && tv.TryGetValue<string>(out var typeText) ? typeText : null;
    var v1 = m?["v"] is JsonValue vv && vv.TryGetValue<int>(out var ver) && ver == 1;
    if (!v1 || id is null || type is not ("hello" or "ping"))
    {
        Reply(new JsonObject { ["id"] = id, ["type"] = "error", ["error"] = "bad_message" });
        return;
    }
    Reply(type == "hello"
        ? new JsonObject { ["id"] = id, ["type"] = "hello_ok", ["app"] = "TogetherCast Native Host", ["version"] = Version }
        : new JsonObject { ["id"] = id, ["type"] = "pong" });
}

var head = new byte[4];
try
{
    while (true)
    {
        stdin.ReadExactly(head);
        var n = BinaryPrimitives.ReadUInt32LittleEndian(head);
        if (n > Max) { Console.Error.WriteLine("message too large"); return 3; }
        var body = new byte[n];
        stdin.ReadExactly(body);
        Handle(Encoding.UTF8.GetString(body));
    }
}
catch (EndOfStreamException) { return 0; }
