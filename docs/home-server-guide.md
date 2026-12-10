# Управление RISОбраз Assistant на домашнем ПК

## Как открыть сайт

- [Ссылка для коллег](https://risobraz.tail719edb.ts.net/). Каждый преподаватель входит в свою учётную запись РИСОбраз. Для открытия ссылки достаточно браузера.
- [Локальная версия на твоём ПК](http://127.0.0.1:4179/). Она запускается отдельно командой `npm.cmd run api` из папки проекта.
- Публичный экземпляр работает на локальном порту 4188. Tailscale Funnel принимает внешние подключения по HTTPS и передаёт их приложению. HTTPS расшифровывается на твоём ПК. [Как работает Funnel](https://tailscale.com/docs/features/tailscale-funnel)
- При загрузке Windows фоновая задача «RISObraz Assistant - Tailscale» запустит приложение. ПК должен оставаться включённым, подключённым к интернету и бодрствовать. Если экран выключился, проверь, что сам ПК не перешёл в сон.
- Окна CMD, PowerShell и окно Tailscale можно закрывать. Служба Tailscale работает в фоне. Для публикации нужно оставаться подключённым к Tailscale. Команды **Disconnect** и **Log out** отключат доступ.

## Где посмотреть состояние и кто заходил

| Где смотреть | Что видно |
|---|---|
| [Tailscale → Machines](https://login.tailscale.com/admin/machines) | Устройства, добавленные в твою сеть Tailscale, и состояние твоего ПК. Коллеги, открывшие публичную ссылку, в этот список не попадают. |
| [Tailscale → Users](https://login.tailscale.com/admin/users) | Пользователи, подключённые к твоей сети Tailscale. Для входа в RISОбраз добавлять туда коллег не нужно. |
| `tailscale funnel status` | Включена ли публикация, какой у неё адрес и на какой локальный порт идут запросы. |
| [Проверка сайта](https://risobraz.tail719edb.ts.net/api/health) | Ответ с `"ok":true` означает, что приложение отвечает. Эта проверка не выполняет вход в настоящий журнал. |
| RISОбраз Assistant | В текущей версии нет панели со списком посетителей, активных пользователей или истории входов. |

Если понадобится именно именной список, его можно добавить в приложение. Полезно показывать время успешного входа, имя преподавателя из РИСОбраз и последнее действие на сайте. Просмотр такого журнала нужно ограничить администратором. Пароли, cookies, токены и содержимое учебного журнала в журнал входов записывать не нужно.

## Как проверить, перезапустить и временно закрыть доступ

Открой PowerShell от имени администратора. Эти команды показывают текущее состояние.

```powershell
$ts = 'C:/Program Files/Tailscale/tailscale.exe'
$task = 'RISObraz Assistant - Tailscale'
Get-Service Tailscale
Get-ScheduledTask -TaskName $task
& $ts funnel status
```

Для перезапуска приложения выполни команды ниже. Поскольку сессии хранятся в памяти, после перезапуска пользователям потребуется войти заново.

```powershell
Stop-ScheduledTask -TaskName $task
Start-ScheduledTask -TaskName $task
```

Чтобы остановить публичный доступ, оставив приложение на ПК, выполни первую команду. Вторая снова публикует текущий адрес.

```powershell
& $ts funnel --https=443 off
& $ts funnel --bg http://127.0.0.1:4188
```

Если страница не открывается, сначала проверь её с телефона через мобильный интернет. Затем посмотри, что служба Tailscale и задача запущены, а Funnel указывает на порт 4188. После смены имени публичная запись DNS может обновляться до 10 минут. [Документация Funnel](https://tailscale.com/docs/features/tailscale-funnel)

## Как переименовать адрес

Сейчас используется имя `risobraz`. Если понадобится поменять его ещё раз, выбери новое имя, например `edu-journal`, и подставь его в шаги ниже. У Windows останется прежнее имя. Коллегам потребуется новая ссылка. [Документация об именах устройств](https://tailscale.com/docs/concepts/machine-names)

1. В [Tailscale → Machines](https://login.tailscale.com/admin/machines) открой меню устройства `risobraz`, выбери **Edit machine name**, выключи **Auto-generate from OS hostname**, введи новое имя и сохрани.
2. В PowerShell от имени администратора выполни блок ниже. Он берёт имя из Tailscale и меняет только адрес в файле настроек приложения. Если Tailscale ещё показывает старое имя, повтори проверку после обновления имени.

```powershell
$ts = 'C:/Program Files/Tailscale/tailscale.exe'
$task = 'RISObraz Assistant - Tailscale'
$dns = ((& $ts status --json | ConvertFrom-Json).Self.DNSName).TrimEnd('.')
if ($dns -notlike 'edu-journal.*.ts.net') { throw "Tailscale пока показывает $dns. Проверь новое имя в команде." }
$config = 'E:\RISObraz-AssistantOpen\api\funnel.env'
(Get-Content $config) -replace '^RISOBRAZ_PUBLIC_ORIGIN=.*$', ("RISOBRAZ_PUBLIC_ORIGIN=https://" + $dns) | Set-Content -Encoding ascii $config
```

3. Перезапусти приложение способом из предыдущего раздела. Затем выполни `& $ts funnel status`. Если в списке только этот сайт, команда `& $ts funnel reset` очистит старые правила публикации. После этого снова запусти `& $ts funnel --bg http://127.0.0.1:4188`. Проверь новый адрес и его `/api/health` с телефона через мобильный интернет.

Если хочется адреса на собственном домене, для стандартного Tailscale Funnel потребуется другая схема публикации. Funnel выдаёт ссылки в домене сети `.ts.net`. [Ограничения Funnel](https://tailscale.com/docs/features/tailscale-funnel#requirements-and-limitations)
