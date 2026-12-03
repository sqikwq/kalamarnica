# Zewnętrzny watchdog (healthchecks.io)

## Po co

Terminal w domu zwykle nie ma UPS-a. Po zaniku prądu, restarcie routera albo
awarii hosta bot po prostu przestaje działać — nikt się o tym nie dowie, dopóki
ktoś nie zajrzy na serwer. Healthchecks.io to darmowy zewnętrzny serwis, który
czeka na regularne „pingi” z bota i alarmuje, gdy ich zabraknie.

To nie jest monitoring samego serwera Minecraft (ten na exarotonie i tak staje,
gdy jest pusty). To monitoring **procesu bota i hosta**, na którym działa.

## Konfiguracja

1. Załóż konto na <https://healthchecks.io> (darmowy plan wystarcza).
2. Utwórz nowy check:
   - **Name:** `kalamarnica-bot`
   - **Period:** `1 minute`
   - **Grace time:** `3–5 minutes` (więcej niż `RestartSec=5` z systemd)
3. Skopiuj URL pingu, np. `https://hc-ping.com/00000000-0000-0000-0000-000000000000`.
4. Wpisz go do `.env`:

   ```dotenv
   HEALTHCHECKS_URL=https://hc-ping.com/00000000-0000-0000-0000-000000000000
   ```

5. Zrestartuj bota:

   ```bash
   docker compose up -d
   # albo: sudo systemctl restart mc-discord-bot
   ```

6. W healthchecks.io sprawdź, czy status zmienił się na **up** po pierwszym
   pingu.

## Co oznacza alarm

| Sytuacja | Znaczenie |
| --- | --- |
| Brak pingów | Proces bota nie żyje, host jest wyłączony albo nie ma internetu. |
| Pingi są, ale serwer MC offline | Normalne — exaroton zatrzymuje serwer, gdy jest pusty. |
| Pingi są, bot nie odpowiada na Discordzie | Sprawdź logi (`docker compose logs -f` / `journalctl -u mc-discord-bot`); możliwy problem z Discordem lub tokenem. |

Ping nie powinien zależeć od stanu serwera Minecraft. Serwer offline to
prawidłowy stan i nie może wywoływać alarmu.

## Test

Zatrzymaj bota na czas dłuższy niż `Period + Grace`, np.:

```bash
docker compose stop bot
```

Po kilku minutach powinien przyjść alert. Następnie uruchom go ponownie i
sprawdź, czy healthchecks wraca do stanu **up**.

## Wskazówki

- W healthchecks.io podłącz powiadomienia e-mail, Telegram lub SMS.
- Nie ustawiaj zbyt krótkiego okresu — pojedynczy restart bota nie powinien
  generować fałszywego alarmu.
- Jeśli nie chcesz healthchecks.io, działa też Uptime Kuma lub inny zewnętrzny
  watchdog; zasada jest ta sama: regularny ping z bota i alert przy ciszy.
