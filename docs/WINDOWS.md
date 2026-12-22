# Windows (0.1)
- `apps/windows/TogetherCast.Host`: Room Host Service на C#/.NET 8 (той самий протокол, що й Node-сервер). Запуск: `dotnet run` (змінні PORT, STUN_URL, TURN_URL, TURN_SECRET; `--lan` відкриває порт для локальної мережі).
- `apps/windows/TogetherCast.Desktop`: оболонка WPF + WebView2. Запускає Host усередині процесу й показує веб-клієнт. Порт для локальної мережі відкривається лише після вашої згоди.

## Збірка (Windows 10/11, .NET 8 SDK, WebView2 Runtime)
    dotnet run --project apps/windows/TogetherCast.Desktop
    dotnet publish apps/windows/TogetherCast.Desktop -c Release -r win-x64 --self-contained

## Перевірка протоколу
    node tests/conformance.mjs ws://127.0.0.1:8787/ws   # проти будь-якого сервера
