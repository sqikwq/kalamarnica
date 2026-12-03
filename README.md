# Kalamarnica — bot Discord dla serwera Minecraft na exarotonie

Bot łączy czat Discorda z serwerem Minecraft hostowanym na [exarotonie](https://exaroton.com)
i pozwala zarządzać serwerem z Discorda. Działa wyłącznie przez publiczne API
exaroton (REST + WebSocket): **bez RCON, bez modów i bez dostępu do plików
serwera**. Działa z vanilla Minecraftem, także w trybie offline.

> **Kontekst dla agentów:** [`AGENTS.md`](AGENTS.md) — kontrakty runtime,
> mapa plików, zasady bezpieczeństwa i protokół zmian.

## Spis treści

- [Co potrafi](#co-potrafi)
- [Architektura](#architektura)
- [Wymagania](#wymagania)
- [Konfiguracja Discorda](#konfiguracja-discorda)
- [Konfiguracja exarotonu](#konfiguracja-exarotonu)
- [Instalacja na HP terminalu (Docker)](#instalacja-na-hp-terminalu-docker)
- [Alternatywa bez Dockera (systemd)](#alternatywa-bez-dockera-systemd)
- [Zmienne środowiskowe](#zmienne-środowiskowe)
- [Bezpieczeństwo](#bezpieczeństwo)
- [Rozwiązywanie problemów](#rozwiązywanie-problemów)
- [Roadmap](#roadmap)

## Co potrafi

| Komenda | Kto może użyć | Działanie |
| --- | --- | --- |
| `/status` | wszyscy | Status serwera, lista graczy, wersja, TPS, zużycie RAM |
| `/gracze` | wszyscy | Lista graczy aktualnie online |
| `/start` | rola `ADMIN_ROLE_ID` | Uruchamia serwer (zużywa kredyty exarotonu) |
| `/stop` | rola `ADMIN_ROLE_ID` | Zatrzymuje serwer |
| `/whitelist akcja:<add\|remove> nick:<nick>` | rola `ADMIN_ROLE_ID` | Dodaje gracza do whitelisty lub usuwa go z niej |
| `/say tekst:<tekst>` | rola `ADMIN_ROLE_ID` | Wysyła tekst na czat w grze |
| `/log` | rola `ADMIN_ROLE_ID` | Publikuje link do logu serwera na mclo.gs |
| `/kredyty` | rola `ADMIN_ROLE_ID` | Pokazuje stan kredytów exarotonu |
| `/panel` | rola `ADMIN_ROLE_ID` | Publikuje panel z przyciskiem „▶️ Uruchom serwer” |

Poza komendami bot obsługuje kanały:

- **Czat dwukierunkowy** (`CHAT_CHANNEL_ID`) — wiadomości z Discorda trafiają do
  gry jako `[Discord] nick: tekst`, a czat z gry trafia na Discorda jako
  wiadomość webhooka z avatarem gracza.
- **Feed zdarzeń** (`FEED_CHANNEL_ID`) — wejścia na serwer, śmierci,
  advancementy.
- **Konsola** (`CONSOLE_CHANNEL_ID`) — tylko błędy i ostrzeżenia z konsoli
  serwera (bez zalewu każdej linii).
- **Audyt** (`AUDIT_CHANNEL_ID`) — każda akcja administracyjna wykonana z
  Discorda.

Panel z przyciskiem „▶️ Uruchom serwer” jest wygodnym zastępstwem `/start`.
Przycisk jest objęty tą samą kontrolą uprawnień co komenda: kod **zawsze**
wymaga roli `ADMIN_ROLE_ID` lub uprawnienia **Administrator** na serwerze.
Sam dostęp do kanału, na którym opublikowano panel, nie wystarcza.

## Architektura

```
Discord ◄──► bot (Node/TS, kontener)
               ├─ REST exaroton  → command, playerlists, logs, options, account
               └─ WebSocket      → status | console | tick | stats
                                     └─ "line" → parser          (gra → Discord)
```

Bot to jeden proces Node.js, który utrzymuje dwa niezależne połączenia:

1. **Discord Gateway** — odbiera komendy slash, wiadomości z kanału czatu i
   kliknięcia przycisków; wysyła wiadomości, embedy i webhooki.
2. **exaroton WebSocket** — subskrybuje zdarzenia serwera:
   - `status` — start/stop, zmiana stanu serwera,
   - `console` — linie konsoli (`line`),
   - `tick` — TPS i obciążenie,
   - `stats` — RAM i inne metryki.

Dodatkowo bot używa **REST API exarotonu** do wysyłania komend
(`POST /servers/{id}/command/`) oraz pobrania listy graczy, logów, opcji
serwera i stanu konta (kredyty).

Przepływ wiadomości:

- **Discord → gra:** komenda lub wiadomość z `CHAT_CHANNEL_ID` →
  REST `POST /servers/{id}/command/` → `tellraw @a {"text":"[Discord] nick: tekst"}`.
- **Gra → Discord:** linia konsoli `line` → parser (czat, joiny, śmierci,
  advancementy) → webhook na kanale czatu lub wpis w feedzie.

Parser konsoli obsługuje zarówno format vanilla
(`[14:20:56] [Server thread/INFO]: ...`), jak i Forge z dodatkowymi grupami
`[...]` przed dwukropkiem
(`[14:20:56] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: ...`).

Ponieważ komunikacja odbywa się przez publiczne API, **nie trzeba instalować
żadnego moda ani pluginu** na serwerze. Nie jest też potrzebny RCON. Bot działa
z dowolnym vanilla serwerem, w tym w trybie offline. Gdy serwer jest zatrzymany
(exaroton nie pobiera opłat za pusty serwer), WebSocket jest rozłączony — to
normalny stan, a bot ponawia połączenie po uruchomieniu serwera.

## Wymagania

- **Node.js 22 LTS** — jeśli uruchamiasz bez Dockera.
- **Docker Engine 24+ z Compose v2** — jeśli uruchamiasz w kontenerze
  (rekomendowane).
- **Konto exaroton** i serwer Minecraft na tej platformie (serwer zużywa
  kredyty, gdy działa).
- **Uprawnienia do serwera Discord**, na którym ma działać bot (możliwość
  dodawania botów i zarządzania kanałami).
- Host: Debian 12/13 na HP terminalu, Raspberry Pi lub dowolnym małym Linuksie.
  Bot jest lekki — wystarczy 256–512 MB RAM.

### Praca lokalna (development)

```bash
npm ci               # instalacja zależności z package-lock.json
npm run dev          # uruchomienie w trybie watch (tsx)
npm test             # testy jednostkowe (vitest)
npm run typecheck    # sprawdzenie typów w src/ i test/
npm run build        # kompilacja do dist/
```

Do uruchomienia bota potrzebny jest plik `.env` — skopiuj `.env.example`
i uzupełnij wartości. Ten sam zestaw poleceń jest dostępny przez `make`
(`make install`, `make dev`, `make test`, `make typecheck`, `make build`).
Pełna weryfikacja przed commitem: `make check` (typecheck + test + build).

## Konfiguracja Discorda

### 1. Utwórz aplikację i bota

1. Wejdź na <https://discord.com/developers/applications>.
2. **New Application** → nadaj nazwę (np. `Kalamarnica`) → **Create**.
3. W menu po lewej wybierz **Bot**.
4. Kliknij **Reset Token** → **Copy**. To jest `DISCORD_TOKEN`. Token pokazuje
   się tylko raz — zapisz go od razu w `.env`, nigdy nie wklejaj do czatu ani
   repozytorium.

### 2. Włącz Message Content Intent

W sekcji **Bot → Privileged Gateway Intents** włącz:

- ✅ **Message Content Intent**

Zapisz zmiany (**Save Changes**). *Server Members Intent* nie jest wymagany —
rolę administratora bot sprawdza na podstawie uprawnień w interakcji.

**Message Content Intent jest obowiązkowy** dla dwukierunkowego czatu. Bez
niego bot widzi treść wiadomości jako pustą i nie przekaże czatu z Discorda do
gry (komendy slash nadal będą działać). Bot jest prywatny, więc nie potrzebujesz
weryfikacji Discorda.

### 3. Zaproś bota na serwer

W **OAuth2 → URL Generator** zaznacz:

- **Scopes:** `bot`, `applications.commands`
- **Bot Permissions:**
  - View Channels
  - Send Messages
  - Manage Webhooks
  - Embed Links
  - Read Message History
  - Use Slash Commands (w niektórych wersjach UI: *Use Application Commands*)

 `Manage Webhooks` jest potrzebne, bo bot tworzy webhooki, aby wiadomości z gry
 miały nick i avatar gracza. `Read Message History` jest potrzebne do czytania
 czatu. Nie przyznawaj uprawnienia **Administrator**.

Gotowy URL (podmień `YOUR_CLIENT_ID` na ID aplikacji z zakładki **General
Information**):

```text
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot%20applications.commands&permissions=2684439552
```

Liczba `2684439552` odpowiada dokładnie wymienionym wyżej uprawnieniom. Otwórz
URL, wybierz swój serwer i zaakceptuj.

### 4. Pobierz ID serwera, kanałów i roli

1. W Discordzie włącz **Ustawienia użytkownika → Zaawansowane → Tryb
   deweloperski**.
2. Kliknij prawym przyciskiem na serwer → **Kopiuj ID serwera** →
   `DISCORD_GUILD_ID`.
3. Kliknij prawym przyciskiem na kanał → **Kopiuj ID kanału**:
   - kanał czatu → `CHAT_CHANNEL_ID` (wymagany),
   - kanał start/stop → `START_CHANNEL_ID` (opcjonalny),
   - kanał konsoli → `CONSOLE_CHANNEL_ID` (opcjonalny),
   - kanał audytu → `AUDIT_CHANNEL_ID` (opcjonalny),
   - kanał feedu → `FEED_CHANNEL_ID` (opcjonalny).
4. Utwórz rolę administratora bota (np. `Bot Admin`), przypisz ją zaufanym
   osobom i skopiuj jej ID → `ADMIN_ROLE_ID`.

### 5. Przygotuj kanały

| Kanał | Zmienna | Widoczność |
| --- | --- | --- |
| `#czat` | `CHAT_CHANNEL_ID` | wszyscy członkowie |
| `#start` | `START_CHANNEL_ID` | wszyscy lub zaufani |
| `#konsola` | `CONSOLE_CHANNEL_ID` | tylko admini |
| `#audyt` | `AUDIT_CHANNEL_ID` | tylko admini |
| `#feed` | `FEED_CHANNEL_ID` | wszyscy |

Bot musi mieć **View Channels** i **Send Messages** w każdym używanym kanale.
Jeśli kanał jest prywatny, dodaj bota lub jego rolę do listy uprawnień kanału.
`CHAT_CHANNEL_ID` musi być zwykłym kanałem tekstowym (nie forum/ogłoszenia).

Komendy slash są rejestrowane dla serwera `DISCORD_GUILD_ID`, więc pojawiają się
od razu po starcie bota.

## Konfiguracja exarotonu

### 1. Utwórz osobne konto

Nie używaj głównego konta exarotonu. Utwórz **drugie, osobne konto** przeznaczone
wyłącznie dla bota. Token API exarotonu ma dostęp do całego konta — jeśli
wycieknie, osobne konto ogranicza szkody do serwerów, do których ma dostęp.

### 2. Udostępnij serwer przez Share Access

Na koncie głównym:

1. Otwórz swój serwer w panelu exarotonu.
2. Przejdź do **Access / Share Access**.
3. Dodaj drugie konto (e-mail).
4. Przyznaj **minimalne uprawnienia**:
   - sterowanie serwerem (*control*) — start/stop,
   - zarządzanie graczami (*players*) — whitelist, lista graczy,
   - podgląd logów (*logs*) — `/log`, konsola.
5. Nie przyznawaj dostępu do plików, kopii zapasowych ani ustawień, jeśli nie
   jest potrzebny. Jeśli panel oferuje dodatkowo tylko odczyt statusu/opcji,
   wystarczy on do `/status`.
6. Zaakceptuj udostępnienie na drugim koncie, jeśli exaroton o to poprosi.

### 3. Wygeneruj token API

Zaloguj się na **drugie konto**:

1. Wejdź na <https://exaroton.com/account> (sekcja API).
2. Utwórz nowy token, np. o nazwie `kalamarnica-bot`.
3. Skopiuj go od razu → `EXAROTON_TOKEN`.

### 4. Znajdź ID serwera

`EXAROTON_SERVER_ID` to identyfikator serwera, nie jego nazwa. Znajdziesz go:

- w URL panelu: `https://exaroton.com/servers/<EXAROTON_SERVER_ID>`,
- albo jako prefiks adresu serwera: `<EXAROTON_SERVER_ID>.exaroton.me`.

### 5. Kredyty

Serwer na exarotonie działa na kredyty. `/start` uruchomi serwer tylko wtedy,
gdy konto ma wystarczający stan kredytów. Stan sprawdzisz komendą `/kredyty`
albo w panelu exarotonu. Zatrzymany serwer nie zużywa kredytów.

## Instalacja na HP terminalu (Docker)

Poniższe kroki zakładają świeży **Debian 12 (bookworm)** lub **Debian 13
(trixie)** z kontem sudo.

### 1. Zainstaluj Docker + Compose

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git

sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg \
  -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin

sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

**Wyloguj się i zaloguj ponownie** (albo uruchom `newgrp docker`), żeby grupa
`docker` zaczęła działać. Sprawdź:

```bash
docker run --rm hello-world
docker compose version
```

### 2. Umieść projekt na terminalu

Opcja A — repozytorium git:

```bash
sudo mkdir -p /opt/kalamarnica
sudo chown "$USER":"$USER" /opt/kalamarnica
git clone REPO_URL /opt/kalamarnica
```

Opcja B — kopiowanie z komputera, na którym masz źródła:

```bash
rsync -av --exclude node_modules --exclude dist --exclude .env \
  ./ user@TERMINAL_IP:/opt/kalamarnica/
```

Następnie na terminalu:

```bash
cd /opt/kalamarnica
```

### 3. Skonfiguruj `.env`

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Uzupełnij co najmniej sześć zmiennych wymaganych:

```dotenv
DISCORD_TOKEN=...
DISCORD_GUILD_ID=...
EXAROTON_TOKEN=...
EXAROTON_SERVER_ID=...
CHAT_CHANNEL_ID=...
ADMIN_ROLE_ID=...
```

Opcjonalne kanały pozostaw puste, jeśli ich nie używasz. Szybka kontrola, czy
wszystkie wymagane zmienne mają wartość (nie wypisuje sekretów):

```bash
for v in DISCORD_TOKEN DISCORD_GUILD_ID EXAROTON_TOKEN EXAROTON_SERVER_ID CHAT_CHANNEL_ID ADMIN_ROLE_ID; do
  grep -qE "^${v}=.+" .env || echo "BRAK: $v"
done
```

Pełny opis zmiennych znajdziesz w [tabeli](#zmienne-środowiskowe).

### 4. Zbuduj i uruchom

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f --tail=100
```

W logach powinno pojawić się połączenie z Discordem i brak błędów
konfiguracji. Jeśli aplikacja wypisze `ConfigError`, wróć do `.env` — brakuje
którejś wymaganej zmiennej albo wartość jest nieprawidłowa.

### 5. Sprawdź healthcheck

```bash
curl -fsS http://127.0.0.1:8080/healthz && echo " OK"
```

Docker sam sprawdza ten endpoint co 30 s. Stan kontenera:

```bash
docker inspect --format '{{.State.Health.Status}}' kalamarnica-bot
```

### 6. Autostart po restarcie

Docker jest włączony jako usługa systemowa, a kontener ma
`restart: unless-stopped`, więc po restarcie hosta bot wstanie sam. Po
reboocie zweryfikuj:

```bash
docker compose ps
```

### 7. Aktualizacja

```bash
cd /opt/kalamarnica
git pull
docker compose up -d --build
```

Zrób kopię `.env` przed aktualizacją. Nie nadpisuj jej plikiem
`.env.example`.

### Uwagi do sieci i portu

- Domyślnie port `8080` jest mapowany jako `8080:8080`. Jeśli nie potrzebujesz
  dostępu z sieci, zmień w `docker-compose.yml` na `127.0.0.1:8080:8080` i nie
  otwieraj portu w firewallu.
- Jeśli zmieniasz `HEALTH_PORT` w `.env`, zmień również mapowanie portu oraz
  adres w `healthcheck` w `docker-compose.yml` (domyślnie wpisane jest `8080`).
- Nie wystawiaj portu health na internet. Zewnętrzny healthchecks.io działa
  przez ping wychodzący, więc nie wymaga żadnego portu na zewnątrz.

## Alternatywa bez Dockera (systemd)

### 1. Zainstaluj Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version   # powinno być v22.x
```

### 2. Przygotuj katalog i użytkownika

```bash
sudo mkdir -p /opt/kalamarnica
sudo useradd --system --home-dir /opt/kalamarnica \
  --shell /usr/sbin/nologin kalamarnica
sudo chown -R kalamarnica:kalamarnica /opt/kalamarnica
```

Umieść pliki projektu w `/opt/kalamarnica` (git clone lub rsync, jak wyżej),
następnie:

```bash
sudo chown -R kalamarnica:kalamarnica /opt/kalamarnica
```

### 3. Zainstaluj zależności i zbuduj

```bash
sudo -u kalamarnica -H bash -c 'cd /opt/kalamarnica && npm ci && npm run build'
```

### 4. Skonfiguruj `.env`

```bash
sudo -u kalamarnica -H bash -c 'cd /opt/kalamarnica && cp .env.example .env && chmod 600 .env'
sudo -u kalamarnica -H nano /opt/kalamarnica/.env
```

Plik `.env` musi być czytelny dla użytkownika `kalamarnica` (systemd wczytuje
go jako root i przekazuje zmienne procesowi).

### 5. Zainstaluj unit systemd

```bash
sudo cp deploy/mc-discord-bot.service /etc/systemd/system/
sudo nano /etc/systemd/system/mc-discord-bot.service   # jeśli zmieniasz ścieżki/użytkownika
sudo systemctl daemon-reload
sudo systemctl enable --now mc-discord-bot
systemctl status mc-discord-bot
journalctl -u mc-discord-bot -f
```

Unit zakłada:

- użytkownika `kalamarnica`,
- katalog `/opt/kalamarnica`,
- plik `/opt/kalamarnica/.env`,
- Node w `/usr/bin/node`.

Jeśli którakolwiek ścieżka jest inna, popraw `User`, `WorkingDirectory`,
`EnvironmentFile` i `ExecStart`.

### 6. Healthcheck i aktualizacja

```bash
curl -fsS http://127.0.0.1:8080/healthz && echo " OK"
```

Aktualizacja:

```bash
sudo systemctl stop mc-discord-bot
sudo -u kalamarnica -H bash -c 'cd /opt/kalamarnica && npm ci && npm run build && npm prune --omit=dev'
sudo systemctl start mc-discord-bot
```

### Uwagi do hardeningu

Unit używa m.in. `ProtectSystem=strict` i `ProtectHome=read-only`. Oznacza to,
że **projekt nie może leżeć w `/home`** — używaj `/opt/kalamarnica`. Aplikacja
nie zapisuje plików; gdyby w przyszłości miała to robić, dodaj w unicie
`ReadWritePaths=/opt/kalamarnica/data` i utwórz ten katalog.

## Zmienne środowiskowe

Wzór znajduje się w `.env.example`. Wartości logiczne akceptują wyłącznie
`true` / `false`; błędna wartość zatrzymuje start bota.

| Nazwa | Wymagana | Domyślna | Opis |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | tak | — | Token bota z Discord Developer Portal |
| `DISCORD_GUILD_ID` | tak | — | ID serwera Discord, na którym działa bot |
| `EXAROTON_TOKEN` | tak | — | Token API osobnego konta exarotonu |
| `EXAROTON_SERVER_ID` | tak | — | ID serwera exaroton (z URL lub adresu `.exaroton.me`) |
| `CHAT_CHANNEL_ID` | tak | — | Kanał dwukierunkowego czatu Discord ↔ gra |
| `ADMIN_ROLE_ID` | tak | — | Rola uprawniona do komend administracyjnych |
| `START_CHANNEL_ID` | nie | — | Kanał panelu start/stop (opcjonalny) |
| `CONSOLE_CHANNEL_ID` | nie | — | Kanał na błędy i ostrzeżenia z konsoli |
| `AUDIT_CHANNEL_ID` | nie | — | Kanał audytu akcji administracyjnych |
| `FEED_CHANNEL_ID` | nie | — | Kanał feedu: joiny, śmierci, advancementy |
| `HEALTH_PORT` | nie | `8080` | Port lokalnego endpointu `/healthz` |
| `LOG_LEVEL` | nie | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal`, `silent` |
| `MC_PREFIX` | nie | `[Discord]` | Prefiks wiadomości przekazywanych do gry |
| `AVATAR_URL_TEMPLATE` | nie | `https://mc-heads.net/avatar/{player}/64` | Szablon avatara; `{player}` → nick |
| `HEALTHCHECKS_URL` | nie | — | URL pingu zewnętrznego watchdoga; puste = wyłączone |
| `CONSOLE_RELAY` | nie | `true` | Przekazywanie konsoli do `CONSOLE_CHANNEL_ID` |
| `EVENT_FEED` | nie | `true` | Publikowanie zdarzeń do `FEED_CHANNEL_ID` |
| `MAX_QUEUE_SIZE` | nie | `100` | Maks. liczba zadań w kolejce wychodzącej |

Uwagi:

- ID Discorda to tzw. snowflake — ciąg 17–20 cyfr, nie nazwa kanału.
- Puste opcjonalne ID wyłącza daną funkcję (np. brak `FEED_CHANNEL_ID` = brak
  feedu).
- W Dockerze `TZ=Europe/Warsaw` jest ustawione w `docker-compose.yml`, a obraz
  zawiera `tzdata`. W systemd strefa jest ustawiona w unicie.

## Bezpieczeństwo

- **Tokeny tylko w `.env`.** Ustaw `chmod 600 .env` i nigdy nie commituj tego
  pliku (`.gitignore` już go wyklucza, `.dockerignore` nie wrzuca go do obrazu).
- **Osobne konto exarotonu** z minimalnym dostępem przez Share Access. Token
  API jest przypisany do konta, nie do pojedynczego serwera.
- **Kanały `#konsola` i `#audyt` tylko dla adminów.** Mogą zawierać adresy,
  błędy i informacje o akcjach; zwykli członkowie nie powinni ich widzieć.
- **Tryb offline = brak zaufania do nicku.** W offline-mode każdy może wejść z
  dowolnym nickiem. Nick w grze **nie jest dowodem tożsamości** — nigdy nie
  przyznawaj ról Discord ani whitelisty automatycznie po nicku. Whitelistę
  zmieniaj wyłącznie ręcznie, komendą admina.
- **`/start` zużywa kredyty.** Ogranicz dostęp do `/start` i panelu z
  przyciskiem do zaufanych osób/kanałów.
- **Nie dawaj botowi uprawnienia Administrator.** Wystarczą uprawnienia z
  sekcji konfiguracji. `Manage Webhooks` jest wrażliwe — pozwala tworzyć
  webhooki podszywające się pod inne osoby; nie przyznawaj go zbędnym rolom.
- **Obrót tokenów.** Jeśli token Discorda wycieknie, zrób **Reset Token** w
  portalu. Jeśli wycieknie token exarotonu, unieważnij go i utwórz nowy.
- **Port health tylko lokalnie.** Nie wystawiaj `8080` na internet; użyj
  firewalla lub bindowania do `127.0.0.1`.
- **Logi mogą zawierać czat graczy.** Traktuj je jak dane prywatne; nie
  publikuj bez zgody.
- **Nie montuj gniazda Dockera do kontenera bota.** Bot go nie potrzebuje.
- Regularnie aktualizuj host, Dockera i zależności (`npm audit`).

## Rozwiązywanie problemów

### Bot jest online, ale nie czyta czatu z Discorda

1. Sprawdź, czy w Developer Portal włączony jest **Message Content Intent**
   (Bot → Privileged Gateway Intents) i czy zmiany zapisano.
2. Sprawdź, czy bot ma **View Channels** i **Read Message History** na kanale
   `CHAT_CHANNEL_ID`.
3. Upewnij się, że `CHAT_CHANNEL_ID` to ID właściwego kanału (tryb
   deweloperski → Kopiuj ID kanału), a nie nazwa.
4. Bot obsługuje tylko kanały na serwerze `DISCORD_GUILD_ID`; wiadomości
   prywatne i kanały z innych serwerów są ignorowane.

### Webhook nie powstaje / wiadomości z gry nie mają avatara

- Brakuje uprawnienia **Manage Webhooks** na kanale czatu.
- Kanał osiągnął limit **10 webhooków**. Wejdź w ustawienia kanału →
  Integracje i usuń stare webhooki.
- `CHAT_CHANNEL_ID` nie jest zwykłym kanałem tekstowym (forum/ogłoszenia mogą
  nie obsługiwać webhooków w oczekiwany sposób).

### Brak połączenia WebSocket z exarotonem

- Sprawdź `EXAROTON_TOKEN` i `EXAROTON_SERVER_ID` — najczęstsza przyczyna to
  token z innego konta lub literówka w ID.
- Upewnij się, że drugie konto ma **zaakceptowany Share Access** do serwera.
- Jeśli serwer jest zatrzymany, WebSocket jest rozłączony — **to normalne**.
  Bot połączy się ponownie po `/start`.
- W logach szukaj `401`/`403`; oznaczają zły token lub brak uprawnień.

### Discord zwraca 429 (rate limit)

- Bot ma kolejkę wychodzącą (`MAX_QUEUE_SIZE`), ale przy dużym ruchu nadal może
  trafić na limit.
- Zmniejsz liczbę zdarzeń: wyłącz `EVENT_FEED` lub `CONSOLE_RELAY`, jeśli feed
  jest zbyt głośny.
- Nie spamuj `/say` i nie wysyłaj wielu wiadomości w krótkim czasie.
- Sprawdź, czy na kanale nie ma zaległych webhooków i czy bot nie próbuje
  tworzyć nowego webhooka dla każdej wiadomości.

### „Serwer offline” przy wysyłaniu na czat

- Serwer Minecraft jest zatrzymany, więc nie ma gdzie dostarczyć wiadomości.
  To oczekiwane zachowanie — wiadomości wysłane w tym czasie nie trafią do gry.
- Uruchom serwer (`/start` lub przycisk) i wyślij wiadomość ponownie.

### Komendy slash się nie pojawiają

- Sprawdź, czy bot został zaproszony z scope `applications.commands`.
- Sprawdź, czy `DISCORD_GUILD_ID` jest poprawny — komendy są rejestrowane dla
  tego serwera.
- Po zmianie uprawnień/scope zaproś bota ponownie lub poczekaj na
  propagację; w razie potrzeby zrestartuj bota.

### Kontener jest `unhealthy`

- Sprawdź `docker compose logs --tail=200`.
- Sprawdź, czy aplikacja nasłuchuje na `HEALTH_PORT` (domyślnie 8080) i czy
  mapowanie portu w `docker-compose.yml` jest zgodne.
- Upewnij się, że w obrazie działa `wget` (obraz `node:22-alpine` go ma).
- Jeśli zmieniłeś `HEALTH_PORT`, popraw też `healthcheck` w compose.

### Bot kończy pracę zaraz po starcie

- W logach będzie `ConfigError` z listą problemów. Uzupełnij brakujące zmienne
  w `.env`.
- Wartości `CONSOLE_RELAY`, `EVENT_FEED` muszą być dokładnie `true` lub `false`.
- `HEALTH_PORT` i `MAX_QUEUE_SIZE` muszą być liczbami całkowitymi większymi od
  zera.

### `docker: permission denied`

- Dodaj użytkownika do grupy `docker` (`sudo usermod -aG docker "$USER"`) i
  **wyloguj się/zaloguj ponownie**. Alternatywnie używaj `sudo docker ...`.

### Zły czas w logach

- W Dockerze upewnij się, że w `docker-compose.yml` jest
  `TZ=Europe/Warsaw`; obraz zawiera `tzdata`.
- W systemd sprawdź `Environment=TZ=Europe/Warsaw` w unicie i uruchom
  `timedatectl` na hoście.

## Roadmap

- **Alerty o crashu + mclo.gs** — wykrywanie nieoczekiwanego zatrzymania
  serwera, pobranie ostatnich linii logu i wrzucenie ich na mclo.gs, a następnie
  post z linkiem na kanale administracyjnym. Ułatwia diagnozę bez wchodzenia do
  panelu exarotonu.
- **Backupy** — automatyczne kopie zapasowe świata (przez API/panel exarotonu),
  retencja i powiadomienie o wyniku.
- **`/link` (kosmetyczny)** — powiązanie konta Discord z nickiem w grze wyłącznie
  do wyświetlania/avatara. **Nie** służy do autoryzacji, szczególnie w trybie
  offline.
- **Checker modów** — weryfikacja, czy gracze mają dozwolone mody, jeśli API
  exarotonu lub serwer udostępni takie informacje. Bez dostępu do plików
  serwera zakres może być ograniczony.

## Licencja

MIT — szczegóły w `package.json`.
