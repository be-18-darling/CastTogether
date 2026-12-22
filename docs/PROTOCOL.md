# Протокол кімнати (WebSocket `/ws`, JSON)
Повідомлення до 64 КБ; ліміт частоти: сплеск 200, далі 50 на секунду; Origin має збігатися з хостом (або бути розширенням чи відсутнім).
## Клієнт → сервер
| type | поля | хто може |
|---|---|---|
| `ping` | | будь-хто |
| `create` | `name`, `auth`? (токен акаунта) | до входу |
| `join` | `name`, `code`, `token` | до входу |
| `chat` | `text` ≤1000 | учасник |
| `sync` | `url` (http(s) або порожній), `playing`, `time`, `rate` 0.25–4 | хост, керівник |
| `signal` | `to`, `data` | хост↔учасник; голосові (`data.voice=true`) між будь-якими учасниками на тарифі з голосом |
| `grant` | `to`, `allow` | хост |
| `kick` | `to` | хост |
| `queue_add` | `url` | учасник (до 50 записів) |
| `queue_remove` | `index` | хост, керівник |
| `queue_next` | | хост, керівник |
## Сервер → клієнт
`pong`; `joined` {`id`, `code`, `token`, `lan`, `ice`, `tier`, `limits`{`maxPeers`,`maxHeight`,`maxFps`,`voice`}, `state`}; `roster` {`host`, `controllers`, `peers`[{`id`,`name`}]}; `chat` {`from`,`text`}; `sync` {`url`,`playing`,`time`,`rate`,`at`}; `queue` {`items`[{`url`,`by`}]}; `signal` {`from`,`data`}; `kicked`; `error` {`error`}.
## `signal.data`
`{description}` / `{candidate}` для екрана (хост пропонує, глядач відповідає); `{stop:true}` зупинка трансляції; голос: `{voice:true, join|reply|leave|description|candidate}`.
## Помилки
`bad_message`, `bad_invite`, `bad_auth`, `room_full`, `server_full`, `already_in_room`, `not_in_room`, `host_only`, `not_allowed`, `bad_target`, `voice_not_allowed`, `queue_full`, `queue_empty`, `bad_index`.
## Сервіс акаунтів (HTTP, JSON)
`POST /register`, `POST /login` → `{token, user}`; `GET /me`; `POST /me/password`; `POST /me/delete`; `POST /billing/grant` (лише службовий токен, для розробки). Деталі: `docs/ACCOUNTS.md`.
