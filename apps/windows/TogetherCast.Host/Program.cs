string? env(string k) => Environment.GetEnvironmentVariable(k);
var (app, url) = await RoomHostService.StartAsync(new HostOptions(
    Port: int.TryParse(env("PORT"), out var port) ? port : 8787,
    Lan: args.Contains("--lan"),
    Stun: env("STUN_URL") ?? "stun:stun.l.google.com:19302",
    TurnUrl: env("TURN_URL"), TurnSecret: env("TURN_SECRET"), AccountSecret: env("ACCOUNT_SECRET"),
    AllowedOrigins: env("ALLOWED_ORIGINS")?.Split(',', StringSplitOptions.RemoveEmptyEntries)));
Console.WriteLine($"TogetherCast: {url}");
await app.WaitForShutdownAsync();
