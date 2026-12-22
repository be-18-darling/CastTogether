# Встановлення й збірка
| Що | Як |
|---|---|
| Усі перевірки без пристроїв | `npm install && npm test`; наскрізні тести: `docs/TESTING.md` |
| Автоматична збірка Windows, Android, iOS | завантажте репозиторій на GitHub: `.github/workflows/ci.yml` збере всі клієнти й покаже помилки в Actions (не запускалось) |
| Інсталятор Windows | `powershell -File installer\build-windows.ps1` (потрібні .NET 8 SDK та Inno Setup 6) → `dist\installer\TogetherCast-Setup-*.exe`; потрібен WebView2 Runtime (є у Windows 11 і в сучасних Windows 10) |
| Android | `docs/ANDROID.md` |
| iOS | `docs/IOS.md` |
| Розширення Chrome | `docs/CHROME.md`; перед збіркою інсталятора пропишіть ID розширення з Chrome Web Store у `apps/native-host/allowed-origin.txt` (формат `chrome-extension://ID/`) |
| Сервери в інтернеті | `README.md`, розділ «Розгортання» |
| Вимір 4K 60 FPS | `docs/BENCHMARK.md` |
## Чого в інсталяторі немає
Підпису коду (потрібен сертифікат, без нього SmartScreen попередить користувача), автооновлення, обробки відсутнього WebView2 Runtime.
