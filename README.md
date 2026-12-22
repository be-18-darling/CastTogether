# TogetherCast 0.1
Потрібен Node.js 20+.

    npm install
    npm test
    npm start        # лише цей комп’ютер: http://localhost:8787
    npm run lan      # друзі у вашій локальній мережі

Хост відкриває `http://localhost:8787` (інакше браузер не дозволить захоплення екрана).
Для доступу через інтернет потрібен HTTPS (reverse proxy або тунель). HTTP не шифрує чат і токен: використовуйте лише в довіреній мережі.

## TURN (резервний маршрут)
    cd infrastructure && cp .env.example .env   # задайте TURN_SECRET і домен
    docker compose --env-file .env up -d
    # сигнальний сервер: TURN_URL, TURN_SECRET, STUN_URL у середовищі (див. .env.example)
Відкрийте UDP/TCP 3478 і діапазон релей-портів coturn (за замовчуванням 49152–65535 UDP).
У панелі під відео «TURN» означає, що трафік іде через relay.

## Розгортання для інтернету (HTTPS/WSS)
    cd infrastructure && cp .env.example .env     # заповніть секрети й домен
    docker compose --env-file .env up -d --build
Caddy сам отримає сертифікат. Веб-клієнт відкривається за `https://ДОМЕН`, сервіс акаунтів доступний за `/api`. Відкрийте порти 80, 443 і 3478 (UDP/TCP) та діапазон relay-портів coturn. Конфігурацію Docker я не запускав (немає Docker у середовищі).
