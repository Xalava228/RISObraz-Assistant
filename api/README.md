# RISОбраз Assistant API prototype

This is a separate local website and API client. It does not depend on the Chrome extension or a third-party RISОбраз library. The portal transport uses Node.js built-ins and the platform `fetch` implementation. Login applies the same SHA-256 plus Base64 transformation used by the portal's public frontend source.

## Run

From the project directory:

```powershell
npm.cmd run api
```

Open `http://127.0.0.1:4179`. The server binds to loopback only. Portal cookies and the local session are kept in process memory and disappear when the server stops. The portal password is sent to the portal login endpoint and is not retained or logged by this server.

## Запуск на домашнем ПК с внешним HTTPS

Для прямого доступа привяжите домен к публичному адресу подключения. При IPv4 с роутером направьте TCP-порты 80 и 443 на ПК с Caddy. Порт 4179 оставьте локальным. Укажите один и тот же HTTPS-адрес для Node и Caddy. В двух окнах PowerShell из корня проекта запустите следующие команды.

```powershell
$env:RISOBRAZ_PUBLIC_ORIGIN = 'https://journal.example.com'
node api/server.mjs
```

```powershell
$env:RISOBRAZ_PUBLIC_ORIGIN = 'https://journal.example.com'
caddy run --config Caddyfile --adapter caddyfile
```

Для публичного адреса сервер устанавливает cookie с флагом Secure, сверяет источник запросов на изменение данных и ограничивает частоту входа. Caddy подставляет адрес входящего подключения в `X-Real-IP`. Эти настройки рассчитаны на прямой доступ через Caddy. После запуска проверьте HTTPS и `/api/health` из другой сети и вход на тестовой учётной записи.

### Подключение за CGNAT через Tailscale Funnel

Войдите в Tailscale на ПК и разрешите Funnel в своей сети Tailscale. Для отдельного процесса приложения укажите адрес, который выдаёт Funnel, и локальный порт. Из корня проекта запустите в PowerShell:

```powershell
$env:RISOBRAZ_PUBLIC_ORIGIN = 'https://your-device.your-tailnet.ts.net'
$env:RISOBRAZ_PUBLIC_PROXY = 'tailscale'
$env:RISOBRAZ_API_PORT = '4188'
node api/server.mjs
```

Для публикации этого процесса из PowerShell с правами администратора выполните:

```powershell
& 'C:/Program Files/Tailscale/tailscale.exe' funnel --bg http://127.0.0.1:4188
```

Проверяйте внешний адрес командой `tailscale funnel status`, а готовность приложения по пути `/api/health`. Для этого режима Caddy не требуется. Отдельный локальный процесс на порту 4179 можно продолжать использовать.

## Current API surface

- `PUT /api/gradebook/grade` — одна оценка либо посещаемость студента
- `POST /api/gradebook/task` — первое задание на сформированном занятии
- `PUT /api/gradebook/topic` — выдача работы КТП с повторным чтением
- `GET /api/health`
- `POST /api/session` — portal login, with `isRemember: false`
- `GET /api/session`
- `DELETE /api/session` — portal logout
- `GET /api/schedule/teachers`
- `GET /api/schedule/timetable?teacherId=...&from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/gradebook/settings`
- `GET /api/gradebook/groups`
- `GET /api/gradebook/groups/:groupId/entries`
- `GET /api/gradebook/entries/:entryId/subjects/:subjectId`

Сайт открывает таблицу студентов и занятий для выбранного предмета. При переходе из расписания дата пары должна попадать ровно в один период с этим предметом. В разделе «Темы КТП» выданные часы работы суммируются по занятиям. Раздел открывается и сворачивается повторным нажатием. Для доступной ячейки кнопка с карандашом открывает выбор задания и оценки. PUT /api/gradebook/grade сверяет исходную ячейку, меняет одну оценку и проверяет результат чтением. Проверено на искусственном журнале. Изменения в рабочем журнале при разработке не выполнялись.
