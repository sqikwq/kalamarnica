# AGENTS.md — kontekst dla agentów

Bot Discord dla serwera Minecraft hostowanego na [exarotonie](https://exaroton.com).
Serwer stoi tylko wtedy, gdy ktoś go uruchomi (model „server sleeps when empty”),
więc bot musi umieć go obudzić, pokazać status i utrzymać czat Discord ↔ gra.

**Status projektu:** kod kompletny, 99 testów zielonych, `typecheck` i `build`
zielone, obraz/pył compose zweryfikowany statycznie. **Bot nie był jeszcze
uruchamiany na żywym API exarotonu ani na prawdziwym Discordzie** — brak
tokenów w środowisku deweloperskim. Ostatni commit: `7459b53`.

Ten plik jest kontraktem przekazania. Czytaj go przed zmianami w `src/`,
`test/`, `deploy/`, konfiguracji i README.

---

## 1. Środowisko pracy

- System: Debian 13, x86_64, **brak sudo**.
- `node`/`npm` **nie są w PATH**. Przed każdą komendą:

  ```bash
  export PATH=/home/house/.local/node/bin:$PATH
  node --version   # v22.14.0
  npm --version
  ```

- **Brak dostępu do demona Dockera.** Nie uruchamiaj `docker compose up`,
  `docker build` ani `docker ps`. Wolno (i trzeba) walidować statycznie:

  ```bash
  cp -a . /tmp/opencode/compose-check4
  cd /tmp/opencode/compose-check4
  cp .env.example .env        # tylko tymczasowo, do walidacji
  docker compose config -q
  rm -rf /tmp/opencode/compose-check4
  ```

- Bot docelowo działa **na HP terminalu 24/7** (Docker albo systemd), a nie na
  exarotonie. Exaroton to wyłącznie hosting Minecrafta.
- Nie commituj `.env`, `dist/`, `node_modules/` (są w `.gitignore`).

---

## 2. Twarde zasady

1. **Tylko publiczne API exarotonu.** Zero RCON, zero modów, zero dostępu do
   plików serwera. Serwer jest modowany (Forge) i zarządzany przez hosting —
   nie mamy do niego żadnego innego wejścia niż REST/WS exarotonu.
2. **Sekrety wyłącznie w `.env`.** Nigdy w kodzie, testach, README, logach,
   commitach. Logger redaguje tokeny i nagłówki `Authorization`.
3. **Offline-mode ⇒ nick nie jest tożsamością.** Każdy może wejść z dowolnym
   nickiem, więc nie przyznawaj uprawnień po nicku. Uprawnienia wynikają
   wyłącznie z ról/permisji Discorda.
4. **Kanały `#konsola` i `#audyt` tylko dla adminów.** Mogą zawierać błędy,
   adresy, logi i informacje o akcjach moderacyjnych.
5. **`allowedMentions: { parse: [] }`** w każdej wiadomości/odpowiedzi bota,
   żeby treść z gry nie pingowała `@everyone`, ról ani użytkowników.
6. **Każda poprawka błędu = test regresyjny.** Bez testu poprawka nie jest
   ukończona.

---

## 3. Architektura

```text
┌──────────────┐  MessageCreate   ┌───────────────────────────┐
│   Discord    │ ───────────────▶ │ chatBridge                │
│  #chat       │ ◀── webhook ──── │  (dedupe 5 s + queue 5/s) │
└──────────────┘                  └─────────────┬─────────────┘
                                                │ POST /servers/{id}/command/
                                                │ tellraw @a [...]
                                                ▼
                                     ┌──────────────────────┐
                                     │ exaroton REST        │
                                     └──────────┬───────────┘
                                                │
                                     ┌──────────▼───────────┐
                                     │ serwer Minecraft     │
                                     │ (Forge, offline-mode)│
                                     └──────────┬───────────┘
                                                │ WS: console/status/tick/stats
                                                ▼
                                     ┌──────────────────────┐
                                     │ ExarotonSocket       │
                                     └──────────┬───────────┘
                          parser + embeds       │
                     ┌──────────────────────────┴──────────────┐
                     ▼                                         ▼
            ┌─────────────────┐                      ┌──────────────────┐
            │ #chat webhook   │                      │ #feed / #konsola │
            │ (nick + avatar) │                      │ (embed / tekst)  │
            └─────────────────┘                      └──────────────────┘
```

### Przepływy

- **Discord → Minecraft:** `MessageCreate` na `CHAT_CHANNEL_ID` → sanityzacja
  (`sanitizeMinecraftText`), limit 256 znaków, dopisek o załącznikach →
  `buildTellrawCommand` → kolejka (5 zadań/s) → `POST /servers/{id}/command/`
  z `{"command":"tellraw @a ..."}`. Wiadomość ląduje w grze z prefiksem
  `MC_PREFIX` i nickiem autora.
- **Minecraft → Discord:** strumień WS `console` → `parseConsoleLine` →
  - `chat` → webhook `Minecraft` (username = nick, avatar z
    `AVATAR_URL_TEMPLATE`), fallback zwykła wiadomość;
  - `join`/`leave`/`death`/`advancement` → embed na `FEED_CHANNEL_ID`
    (jeśli `EVENT_FEED=true`);
  - linie z `ERROR|SEVERE|WARN|Exception|crash` lub `Done (` → `CONSOLE_CHANNEL_ID`
    (jeśli `CONSOLE_RELAY=true`).
- **Status/TPS/RAM:** WS `status` → `ServerState.updateInfo`, `tick` →
  `averageTickTime` → TPS = `min(20, 1000/max(mspt, 50))`, `stats` →
  `memory.percent/usage`. Obecność bota odświeżana co 60 s.
- **Health:** lokalny HTTP `GET /health` (JSON) i `GET /healthz` (`ok`).

---

## 4. Mapa plików

| Ścieżka | Odpowiedzialność |
| --- | --- |
| `src/index.ts` | Bootstrap: `.env`, config, logger, REST/WS, kolejka, bridge, interakcje, health, presence, graceful shutdown SIGTERM/SIGINT. |
| `src/config.ts` | Walidacja env przez zod v4; `loadConfig`, `ConfigError`; brakujące/niepoprawne zmienne zatrzymują start. |
| `src/types.ts` | `ServerStatusCode`, `SERVER_STATUS_NAMES`, `ServerInfo`, `ServerSnapshot`. |
| `src/state.ts` | Mutowalny snapshot serwera: status, TPS/MSPT, RAM, stan WS. |
| `src/logger.ts` | Pino + redakcja tokenów/nagłówków `Authorization`. |
| `src/health.ts` | Serwer HTTP `/health` i `/healthz`; zawsze 200, dopóki proces żyje. |
| `src/bridge/queue.ts` | FIFO + token bucket (domyślnie 5/s), `MAX_QUEUE_SIZE`, błąd zadania nie zatrzymuje kolejki. |
| `src/exaroton/rest.ts` | Klient REST: koperta `{success,error,data}`, Bearer, retry sieci/5xx, `Retry-After` na 429, fallback GET→POST na 405. |
| `src/exaroton/ws.ts` | Klient WS: reconnect z jitterem, heartbeat, subskrypcje `console`/`tick`/`stats`, `requested` vs `confirmed`, retry co 15 s. |
| `src/minecraft/consoleParser.ts` | Parser linii vanilla i Forge; typy `chat/join/leave/death/advancement/other`; `[Not Secure]`; heurystyki śmierci. |
| `src/minecraft/tellraw.ts` | `sanitizeMinecraftText`, `buildTellrawCommand` (`tellraw @a`), `buildSayCommand`, limit 256. |
| `src/discord/client.ts` | Intencje: `Guilds`, `GuildMessages`, `MessageContent`; bez `GuildMembers`. |
| `src/discord/chatBridge.ts` | Dwukierunkowy bridge, `DedupeCache` (TTL 5 s), webhook/fallback, feed, konsola, escapowanie markdownu. |
| `src/discord/webhook.ts` | Leniwe tworzenie/odnajdywanie webhooka `Minecraft`, cache i `invalidate()`. |
| `src/discord/embeds.ts` | Embedy: status, gracze, zdarzenia, audyt, panel. |
| `src/discord/permissions.ts` | `hasAdminRole`: rola `ADMIN_ROLE_ID` **lub** `Administrator`. |
| `src/discord/interactions.ts` | Routing slash commands i przycisku `mc:start`; sprawdzenie `adminOnly`; bezpieczne odpowiedzi błędów. |
| `src/discord/audit.ts` | `createAuditLogger`, `recordAudit` — embedy na `AUDIT_CHANNEL_ID` (opcjonalnie). |
| `src/discord/commands/types.ts` | `CommandDefinition`, `CommandContext`, `Cooldown`, `describeError`. |
| `src/discord/commands/index.ts` | Lista/rejestracja komend gildyjnych, `getCommand`, `commandData`. |
| `src/discord/commands/status.ts` | `/status` — publiczny status. |
| `src/discord/commands/players.ts` | `/gracze` — publiczna lista graczy online. |
| `src/discord/commands/start.ts` | `/start` + współdzielony handler przycisku; globalny cooldown 60 s, kredyty, audyt. |
| `src/discord/commands/stop.ts` | `/stop` z potwierdzeniem przyciskiem (30 s), audyt. |
| `src/discord/commands/whitelist.ts` | `/whitelist add\|remove`, walidacja nicku `[A-Za-z0-9_]{1,16}`, lista. |
| `src/discord/commands/say.ts` | `/say` — broadcast do gry przez kolejkę, timeout 10 s. |
| `src/discord/commands/log.ts` | `/log` — `logs/share/` → link mclo.gs. |
| `src/discord/commands/credits.ts` | `/kredyty` — saldo konta exaroton. |
| `src/discord/commands/panel.ts` | `/panel` — trwały panel z przyciskiem `mc:start`. |
| `test/*.test.ts` | Testy vitest: config, stan, kolejka, health, parser, tellraw, REST, helpery Discorda, bridge, integracyjny WS na lokalnym serwerze. |
| `deploy/mc-discord-bot.service` | Unit systemd z hardeningiem (`ProtectSystem=strict`, `NoNewPrivileges` itd.). |
| `deploy/healthchecks.md` | Instrukcja zewnętrznego watchdoga healthchecks.io. |
| `Dockerfile` | Multi-stage: build (`npm ci` + `tsc`) → runtime `node:22-alpine`, tylko deps prod, user `node`, `HEALTHCHECK`. |
| `docker-compose.yml` | Jeden serwis `bot`, `env_file: .env`, `TZ`, restart, port health na `127.0.0.1`, log rotation, healthcheck. |
| `Makefile` | Skróty: `install/dev/test/typecheck/build/up/down/logs/restart/ps/health/check`. |
| `README.md` | Instrukcja użytkownika (Discord, exaroton, Docker, systemd, troubleshooting). |
| `.env.example` | Wzór 18 zmiennych; bez prawdziwych sekretów. |

---

## 5. Kontrakty runtime

### 5.1 Zmienne środowiskowe (18)

Zgodne z `.env.example`. Wartości logiczne tylko `true`/`false`; błędna wartość
zatrzymuje start.

| Nazwa | Wymagana | Domyślna | Opis |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | tak | — | Token bota z Discord Developer Portal. |
| `DISCORD_GUILD_ID` | tak | — | ID serwera Discord (snowflake). |
| `CHAT_CHANNEL_ID` | tak | — | Kanał dwukierunkowego czatu. |
| `ADMIN_ROLE_ID` | tak | — | Rola uprawniona do komend administracyjnych. |
| `EXAROTON_TOKEN` | tak | — | Token API konta exaroton. |
| `EXAROTON_SERVER_ID` | tak | — | ID serwera exaroton. |
| `START_CHANNEL_ID` | nie | — | Kanał panelu start/stop. |
| `CONSOLE_CHANNEL_ID` | nie | — | Kanał na błędy/ostrzeżenia z konsoli. |
| `AUDIT_CHANNEL_ID` | nie | — | Kanał audytu akcji administracyjnych. |
| `FEED_CHANNEL_ID` | nie | — | Kanał feedu join/leave/death/advancement. |
| `HEALTH_PORT` | nie | `8080` | Port lokalnego HTTP health. |
| `LOG_LEVEL` | nie | `info` | `trace/debug/info/warn/error/fatal/silent`. |
| `HEALTHCHECKS_URL` | nie | — | URL pingu healthchecks.io; puste = wyłączone. |
| `MC_PREFIX` | nie | `[Discord]` | Prefiks wiadomości z Discorda w grze. |
| `AVATAR_URL_TEMPLATE` | nie | `https://mc-heads.net/avatar/{player}/64` | Szablon avatara; `{player}` → nick. |
| `CONSOLE_RELAY` | nie | `true` | Przekazywanie wybranych linii konsoli. |
| `EVENT_FEED` | nie | `true` | Publikowanie zdarzeń do feedu. |
| `MAX_QUEUE_SIZE` | nie | `100` | Maks. liczba zadań w kolejce wychodzącej. |

### 5.2 REST exarotonu

Baza: `https://api.exaroton.com/v1`. Nagłówki: `Authorization: Bearer <token>`,
`Accept: application/json`, a przy ciele `Content-Type: application/json`.
Każda odpowiedź to koperta `{ success, error, data }`; `success !== true` =
błąd. Klient ponawia błędy sieci i 5xx, respektuje `Retry-After` przy 429.

| Endpoint | Metoda | Uwagi |
| --- | --- | --- |
| `/servers/{id}/` | GET | `ServerInfo` (status, gracze, software). |
| `/servers/{id}/start/` | GET | Fallback `POST` przy HTTP 405. |
| `/servers/{id}/stop/` | GET | Fallback `POST` przy HTTP 405. |
| `/servers/{id}/restart/` | GET | Fallback `POST` przy HTTP 405. |
| `/servers/{id}/command/` | POST | Ciało `{"command":"..."}`; np. `tellraw @a [...]`. |
| `/servers/{id}/playerlists/{list}/` | GET/PUT/DELETE | `PUT`/`DELETE` z `{"entries":[...]}`; zwraca listę. |
| `/servers/{id}/logs/` | GET | `data.content` = ostatni log. |
| `/servers/{id}/logs/share/` | GET | `{ id, url, raw? }` — link mclo.gs. |
| `/account/` | GET | `{ id, name, credits, email? }`. |
| `/servers/{id}/extend-time/` | POST | Przedłużenie czasu serwera. |
| `/servers/{id}/options/ram/` | GET | `data.ram` w MB. |

### 5.3 WebSocket exarotonu

- URL: `wss://api.exaroton.com/v1/servers/{id}/websocket`.
- Uwierzytelnianie: nagłówek `Authorization: Bearer <token>`.
- Wiadomości transportowe: `ready`, `connected`, `disconnected`, `keep-alive`.
- Domyślny strumień: `status` (serwer wysyła go bez subskrypcji).
- Subskrybowane strumienie:
  - `console` — `start` z `{tail:0}`, potem `line`; potwierdzenia `started`/`stopped`;
  - `tick` — `{ averageTickTime }` w ms;
  - `stats` — `{ memory: { percent, usage } }`.
- `ready` **nie** subskrybuje. Subskrypcja wymaga statusu 1–4 i otwartego
  socketu; wejście w stan runnable czyści poprzednie subskrypcje i subskrybuje
  od nowa. `disconnected`/offline wysyła `stop` i czyści stan.
- `requested` = wysłano `start`; `confirmed` = przyszło `started`.
  `retrySubscriptions()` co 15 s ponawia tylko `requested && !confirmed`.

**Dlaczego to jest krytyczne:** exaroton ignoruje `start` wysłany, gdy serwer
jest OFFLINE. Wcześniejsza wersja subskrybowała na `ready`, więc po pierwszym
uruchomieniu serwera strumień `console` pozostawał martwy przez całą sesję —
czat z gry milczał, mimo że serwer działał. Dlatego subskrypcja czeka na
`status` 1–4, a `connected`/wejście w runnable czyści i odtwarza subskrypcje.

### 5.4 Statusy serwera (0–10)

| Kod | Nazwa |
| --- | --- |
| 0 | OFFLINE |
| 1 | ONLINE |
| 2 | STARTING |
| 3 | STOPPING |
| 4 | RESTARTING |
| 5 | SAVING |
| 6 | LOADING |
| 7 | CRASHED |
| 8 | PENDING |
| 9 | TRANSFERRING |
| 10 | PREPARING |

Subskrybowalne są wyłącznie 1–4. Obecność w Discordzie: OFFLINE → „⚫ Offline”,
ONLINE → „🟢 n/max online”, CRASHED → „🔴 Crash”, pozostałe → „🟠 Startuje”.

### 5.5 Parser konsoli

Obsługiwane prefiksy:

- vanilla: `[HH:MM:SS] [Thread/LEVEL]: body`
- Forge: `[HH:MM:SS] [Thread/LEVEL] [logger]: body`

Parser usuwa ANSI/control znaki, a następnie klasyfikuje:

- `chat` — `[Not Secure] <nick> treść` lub `<nick> treść`;
- `join` / `leave` — `nick joined the game` / `nick left the game`;
- `death` — heurystyki (`was slain by`, `drowned`, `fell from`, `died`, …,
  dopasowywane od najdłuższej frazy);
- `advancement` — `made the advancement` / `reached the goal` /
  `completed the challenge` / `discovered the recipe`;
- `other` — wszystko pozostałe.

### 5.6 Subskrypcje — szczegóły

- `requested` i `confirmed` to osobne zbiory; `started` dodaje do `confirmed`,
  `stopped` usuwa z `confirmed`, ale zostawia w `requested` (retry może
  ponowić).
- `ready` nie wysyła `start` — czekamy na pierwszy `status`.
- `connected` i przejście statusu z nierunnable w 1–4: `clearSubscriptions()`
  + `subscribeAll()`.
- `disconnected` i status poza 1–4: `stop` dla aktywnych strumieni +
  wyczyszczenie stanu.
- `retrySubscriptions()` co 15 s; nie częściej niż raz na strumień.
- Reconnect: backoff 1 s → 30 s z jitterem ±20%, heartbeat 10 s, ping po 30 s
  bezczynności, force reconnect po 60 s ciszy.

### 5.7 Chat bridge

- **Discord → MC:** tylko `CHAT_CHANNEL_ID`; ignoruje boty. Treść sanityzowana,
  przycinana do 256 znaków; załączniki → `[n załącznik/załączniki/załączników]`.
- **Echo:** wysłane linie trafiają do `DedupeCache` (TTL 5 s, max 200) jako
  `nick:treść`. Gdy strumień `console` odbije tę samą linię, jest pomijana.
  **Nie filtrujemy po prefiksie** — gracze mogą powtarzać te same wiadomości
  i muszą przechodzić.
- **MC → Discord:** webhook o nazwie `Minecraft` z `username = nick` i
  `avatarURL` z `AVATAR_URL_TEMPLATE`; przy błędzie webhooka fallback to zwykła
  wiadomość `**nick**: treść`. Markdown z nicku jest escapowany.
- `CONSOLE_RELAY` i `EVENT_FEED` sterują dodatkowymi kanałami.

### 5.8 Kolejka

- Token bucket: 5 zadań/s, pojemność 5.
- `MAX_QUEUE_SIZE` ogranicza oczekujące zadania; pełna kolejka odrzuca nowe
  (`enqueue` → `false`).
- Zadania wykonują się sekwencyjnie; wyjątek w zadaniu jest logowany i **nie**
  zatrzymuje kolejki.

### 5.9 Uprawnienia

- `hasAdminRole`: rola `ADMIN_ROLE_ID` **lub** uprawnienie `Administrator`.
- `adminOnly: true` na 7 komendach: `/start`, `/stop`, `/whitelist`, `/say`,
  `/log`, `/kredyty`, `/panel`.
- Publiczne: `/status`, `/gracze`.
- Oba wejścia uruchamiania (komenda `/start` i przycisk panelu `mc:start`)
  przechodzą przez tę samą kontrolę. Przyciski `/stop` (`mc:stop-confirm` /
  `mc:stop-cancel`) są dostępne wyłącznie w efemerycznej odpowiedzi po
  autoryzowanym `/stop`.
- Deny odpowiada „Brak uprawnień” (ephemeral), bez ujawniania szczegółów.

### 5.10 Health

- `GET /health` → JSON `{ ok, uptime, ws, mc: { status, players } }`.
- `GET /healthz` → `ok` (text).
- Zawsze HTTP 200, dopóki proces żyje; zatrzymany Minecraft to normalny stan.
- `HEALTH_PORT` (domyślnie 8080); compose binduje
  `127.0.0.1:${HEALTH_PORT}:${HEALTH_PORT}` — brak ekspozycji na LAN.
- `HEALTHCHECKS_URL` (opcjonalnie) pingowany co 60 s.

---

## 6. Zweryfikowane vs niezweryfikowane

### Zweryfikowane lokalnie

- `npm run typecheck` — `src/` i `test/` bez błędów.
- `npm test` — **99 testów** zielonych, w tym integracyjny test WS na lokalnym
  serwerze (subskrypcje, retry, reconnect, parser).
- `npm run build` — kompilacja do `dist/`.
- `docker compose config -q` — na kopii z tymczasowym `.env`.
- `npm audit --omit=dev` — 0 podatności produkcyjnych.

### Niezweryfikowane (wymaga tokenów i żywego serwera)

- Czy `start`/`stop`/`restart` rzeczywiście przyjmują `GET` (fallback POST na
  405 jest zabezpieczeniem, ale niepotwierdzonym na żywym API).
- Czy WS akceptuje `Authorization: Bearer` w nagłówku (test używa lokalnego
  serwera; nie potwierdzono z prawdziwym exarotonem).
- Czy `started` przychodzi osobno dla każdego strumienia i czy `tail:0` daje
  oczekiwany efekt.
- Rejestracja komend gildyjnych na prawdziwym Discordzie.
- Tworzenie i wysyłka webhooka `Minecraft` (wymaga `Manage Webhooks`).
- Prawdziwy format logu Forge i heurystyki śmierci na żywym serwerze.

### Procedura walidacji na żywo

1. `cp .env.example .env` i uzupełnij 6 wymaganych zmiennych (patrz §8).
2. Uruchom bota, gdy serwer exaroton jest **OFFLINE**.
3. Sprawdź log: `exaroton websocket ready`, potem `status` = 0; brak błędów
   subskrypcji.
4. Wywołaj `/start` (admin) → status przechodzi 2 → 1, a w logach pojawia się
   `started` dla `console`/`tick`/`stats`.
5. Napisz wiadomość na `#chat` → w grze pojawia się `[Discord] <nick>: treść`.
6. Napisz w grze → wiadomość trafia na `#chat` **w tej samej sesji** (to
   kryterium wykrywa regresję subskrypcji `console`).
7. Sprawdź, czy echo nie dubluje wiadomości, a powtórzona ta sama treść gracza
   nadal przechodzi.
8. Wywołaj `/status`, `/gracze`, `/stop` (potwierdź), `/log`, `/kredyty`;
   sprawdź wpisy na `#audyt` i brak pingów.
9. Uruchom ponownie `/start` po restarcie bota — czat musi działać od razu.

---

## 7. Decyzje i ryzyka

- **Publiczne API zamiast RCON/moda.** Serwer jest modowany i zarządzany przez
  hosting; nie mamy RCON ani dostępu do plików. Ogranicza to funkcje
  (np. ban/kick dopiero przez przyszły strumień `management`).
- **Offline-mode ⇒ brak zaufania do nicku.** Wszelkie uprawnienia wyłącznie po
  rolach Discord; `/link` może być najwyżej kosmetyczny.
- **zod v4.** v3 ma znaną podatność; nie cofaj do v3.
- **Dev-only advisories w `vitest`/`esbuild`.** Świadomie zaakceptowane; nie
  wpływają na runtime produkcyjny (`npm audit --omit=dev` = 0).
- **Health tylko na localhost w compose.** `HEALTH_PORT` nie jest wystawiany
  publicznie; healthcheck działa wewnątrz kontenera.
- **`/start` admin-only + cooldown 60 s.** Start zużywa kredyty exarotonu;
  cooldown chroni przed przypadkowym podwójnym uruchomieniem. Nieudany start
  zwalnia cooldown.
- **Zewnętrzny watchdog.** Terminal w domu nie ma UPS; healthchecks.io wykrywa
  zanik procesu/hosta, a nie stan Minecrafta.

---

## 8. Uruchomienie

### Instalacja

```bash
export PATH=/home/house/.local/node/bin:$PATH
npm ci
cp .env.example .env
chmod 600 .env
# uzupełnij .env
npm run build
npm start          # lub: make up (Docker), albo systemd
```

### 6 wymaganych zmiennych i skąd je wziąć

| Zmienna | Źródło |
| --- | --- |
| `DISCORD_TOKEN` | Discord Developer Portal → Bot → Token (po utworzeniu aplikacji). |
| `DISCORD_GUILD_ID` | PPM na serwerze Discord → „Kopiuj ID serwera” (tryb deweloperski). |
| `CHAT_CHANNEL_ID` | PPM na kanale `#chat` → „Kopiuj ID kanału”. |
| `ADMIN_ROLE_ID` | Ustawienia serwera → Role → PPM na roli → „Kopiuj ID roli”. |
| `EXAROTON_TOKEN` | <https://exaroton.com/account> → API token (najlepiej osobne konto + Share Access). |
| `EXAROTON_SERVER_ID` | Panel exarotonu / URL serwera / adres `.exaroton.me`. |

Wymagane intencje Discord: `Guilds`, `GuildMessages`, `MessageContent`
(privileged). Bot potrzebuje też `Manage Webhooks` na kanale czatu.

### Docker (docelowo na HP terminalu)

```bash
docker compose up -d --build
docker compose logs -f --tail=100
curl -fsS http://127.0.0.1:8080/healthz
```

### systemd (alternatywa)

```bash
sudo cp deploy/mc-discord-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mc-discord-bot
```

### Sprawdzenie jakości

```bash
make check    # typecheck + test + build
```

---

## 9. Roadmap

1. **Walidacja na żywo** — przejść procedurę z §6 na prawdziwych tokenach,
   potwierdzić GET/POST, Bearer WS, `started` per strumień, webhook i log Forge.
2. **Alert crashu → mclo.gs + ping** — wykryć CRASHED/nieoczekiwane
   zatrzymanie, pobrać log, udostępnić na mclo.gs i powiadomić adminów.
3. **`/backup` / `/restore`** — kopie świata przez API/panel exarotonu,
   retencja i raport wyniku.
4. **`/credits` + transakcje** — historia zużycia kredytów i alerty niskiego
   salda (obecnie jest tylko `/kredyty`).
5. **Checker modów** — file API + Modrinth, jeśli exaroton udostępni pliki;
   bez tego zakres ograniczony.
6. **`/link` kosmetyczny** — powiązanie Discord ↔ nick wyłącznie do wyświetlania
   i avatara; **nigdy** do autoryzacji w offline-mode.
7. **Strumień `management` (MC 1.21.9+)** — ban/kick/unban przez publiczne API,
   jeśli exaroton go udostępni.

---

## 10. Protokół zmian

- Zmieniasz kontrakt (env, REST, WS, parser, uprawnienia, health) → **aktualizuj
  ten plik w tym samym commicie**.
- Przed commitem: `make check` (albo `npm run typecheck && npm test && npm run build`).
- Nowa funkcja = nowe testy; poprawka błędu = test regresyjny.
- Nie commituj `.env`, tokenów, ID kanałów ani logów.
- Nie zmieniaj `src/`/`test/` poza zakresem zadania; nie usuwaj cudzej pracy.
- Commituj zwięźle, po polsku lub po angielsku, ale spójnie z historią.

---

## 11. Log sesji

- **2026-12-03:** fundament (config, REST, WS, parser, kolejka, health) →
  warstwa Discord (komendy, bridge, webhook, audyt) → deploy (Docker, compose,
  systemd, healthchecks) → poprawki po przeglądzie GLM 5.3.
- Testy: **78 → 99**. Naprawione blokery: subskrypcje WS (start ignorowany przy
  OFFLINE) oraz filtr prefiksu/dedupe (powtórzenia graczy i echo).
- Commit początkowy: `7459b53`.
- Następny krok: walidacja na żywo według §6; potem roadmapa pkt 2+.
