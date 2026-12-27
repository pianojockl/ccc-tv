# CCC TV — media.ccc.de für TizenBrew

Ein TizenBrew-App-Modul für media.ccc.de: Live-Streams, Aufzeichnungen, Suche,
Verlauf und Weiterschauen an der zuletzt gesehenen Stelle.

**Status:** ongoing — v0.3.0, am 2026-12-28 im lokalen Chromium 159 getestet;
auf dem Samsung-TV noch zu prüfen (insbesondere HLS-Wiedergabe und
Remote-Tasten).

## Dateien

| Datei | Inhalt |
|---|---|
| `package.json` | TizenBrew-App-Modul (`packageType: "app"`, `appPath: "app/index.html"`, Media-Tasten) |
| `LICENSE` | MIT-Lizenz für dieses Modul |
| `.gitignore` | lokale Artefakte |
| [`app/index.html`](app/index.html) | Oberfläche: Kopfzeile, Ansichten, Vollbild-Player |
| [`app/app.js`](app/app.js) | API-Zugriffe, Live-Rooms, Suche, Verlauf, Resume-Logik, HLS/MP4-Player, D-Pad-Navigation |
| [`app/style.css`](app/style.css) | dunkles TV-Layout mit Fokusrahmen |
| [`app/hls.min.js`](app/hls.min.js) | gebündeltes hls.js 1.5.20 (Apache-2.0) für HLS-Live-Streams |
| [`app/hls.LICENSE.txt`](app/hls.LICENSE.txt) | Apache-2.0-Lizenz von hls.js |

## Funktionen

- **Live:** findet die aktuelle Streaming-Konferenz über
  `streaming.media.ccc.de`, listet die Rooms und spielt den jeweiligen
  HLS-Stream (`cdn.c3voc.de/hls/<stream>/native_hd.m3u8`); „Aktualisieren“
  lädt die Room-Liste neu.
- **Suche:** Volltextsuche über `media.ccc.de/public/events/search?q=…`.
- **Neueste:** die zuletzt veröffentlichten Aufzeichnungen
  (`/public/events/recent`, 100 Einträge pro Seite), mit „Mehr laden“ und
  „Aktualisieren“ (lädt Seite 1 neu; die bisherige Liste bleibt bis zur
  Antwort sichtbar). Über „Veranstaltung“ lässt sich eine der 30 zuletzt
  aktiven Veranstaltungen aus `/public/conferences/recent` auswählen (z. B.
  40C3); dann kommt die vollständige Event-Liste aus
  `/public/conferences/<slug>` ohne „Mehr laden“. Sortierung: „Neueste“ und
  „Älteste“ nach Vortragsdatum (`date`), „A–Z“ nach Titel.
- **Datum, Uhrzeit und Saal:** Karten in „Neueste“ und Suche sowie die
  Event-Detailansicht zeigen den Vortragsbeginn aus `date` (z. B.
  `27.12.2026, 11:00`) und – wo erkennbar – den Saal (z. B.
  `Saal: access`). Bei 40C3 kommen die Räume aus den Room-Tags
  (`access`, `distribute`, `fork`, `inspect`, `modify`) bzw. der
  Streaming-Raumliste; bei anderen Konferenzen ist der Saal Best-Effort aus
  den Tags.
- **Event-Detail:** Video-Aufzeichnungen nach Sprache/Qualität; direkte
  MP4-Wiedergabe über `<video>`.
- **Verlauf:** localStorage unter `ccc-tv.history.v1` (maximal 150 Einträge).
  Gespeichert werden Titel, Slug, Sprache/Label, URL, Position, Dauer,
  Abschlussstatus und Zeitpunkt. Fortschritt wird während der Wiedergabe alle
  3 s sowie bei Pause, Zurück, Seitenwechsel und Beenden gesichert. Ab 95 %
  oder bei `ended` gilt eine Aufzeichnung als „Gesehen“; ein erneuter Start
  beginnt dann von vorn. Teilweise gesehene Einträge starten an der zuletzt
  gespeicherten Stelle.
- **Bedienung:** Pfeiltasten bewegen den Fokus, OK/Enter wählt aus. Im Player:
  OK/Enter/MediaPlayPause = Play/Pause, Links = 10 s zurück, Rechts = 30 s vor,
  Zurück = Player schließen. Die Media-Tasten sind in `package.json` registriert.
- **Deutsch:** Oberfläche und Statusmeldungen sind deutsch.

## In TizenBrew einbinden

Das Modul liegt im GitHub-Repository
[`pianojockl/ccc-tv`](https://github.com/pianojockl/ccc-tv) und wird von
TizenBrew über jsDelivr geladen.

1. Auf dem TV: TizenBrew öffnen → Module → **GitHub-Modul hinzufügen**.
2. `pianojockl/ccc-tv` eingeben (TizenBrew ergänzt `gh/` selbst; kein
   vollständiger URL, kein Tizen-SDK und kein Signieren nötig).
3. Modul starten; TizenBrew 2.0.5 und TizenTube 1.15.2 laufen auf dem TV
   bereits.

Bei jsDelivr-Caching nach Änderungen ggf. einen Branch/Tag/Commit anhängen
(`pianojockl/ccc-tv@main`) oder die Cache-Leerung abwarten.
Für eine stabile Veröffentlichung kann daraus später ein npm-Paket werden
(`NPM-Modul hinzufügen`); für die Entwicklung reicht das GitHub-Modul.

## Lokal testen

```sh
cd ccc-tv
python3 -m http.server 8080
# http://localhost:8080/app/index.html im Browser öffnen
```

Die media.ccc.de-APIs und `streaming.media.ccc.de` senden
`Access-Control-Allow-Origin: *`; die App braucht keinen Proxy. Im Browser
lassen sich Suche, Verlauf, Resume und MP4-Wiedergabe testen; HLS wird über
das gebündelte hls.js abgespielt (falls der Browser H.264/AAC unterstützt).

## Getestet

Am 2026-12-27/28 in Chromium 159 (headless, Fenster 1920×1080, gegen die
echten CCC-Endpunkte):

- Live-Ansicht: 10 Rooms der 40C3, HLS-Wiedergabe eines Streams mit
  1920×1080, `currentTime` läuft.
- Suche „40c3“: 50 Treffer; Event-Detail „40C3: Opening Ceremony“ mit fünf
  MP4-Varianten (deu/eng/fra, 1080p/576p).
- MP4-Wiedergabe: 1920×1080, Dauer 23:21.
- Verlauf/Resume: Schließen bei 0:34 speichert die Position; erneutes Öffnen
  springt auf 0:34 und zeigt „Fortgesetzt bei 0:33“; Verlauf bleibt nach
  Reload erhalten.
- Abschluss: Schließen bei 96 % markiert als „Gesehen“ und setzt die Position
  auf 0; Trefferliste zeigt danach das Badge „Gesehen“.
- Fokus: Start auf der ersten Live-Karte, Pfeil rechts wechselt zur nächsten,
  Enter öffnet den Player, Zurück schließt ihn und setzt den Fokus auf eine
  Karte zurück; Tab-Wechsel per Enter funktioniert.
- Refresh: In „Neueste“ bleibt die Liste während des Ladens sichtbar
  („Aktualisiere …“), die neue Antwort ersetzt sie danach und der Fokus
  landet auf der ersten Karte; die Live-Liste lädt per „Aktualisieren“ neu
  (10 Rooms).
- Veranstaltung/Sortierung: „Veranstaltung“ öffnet die Auswahl mit „Alle“ und
  30 Veranstaltungen (40C3 an zweiter Stelle); 40C3 liefert 40 Videos, alle
  mit Vortragsdatum/-uhrzeit und Saal. „Neueste“, „Älteste“ und „A–Z“ sortieren
  korrekt; Filter, Sortierung und Fokus bleiben beim Öffnen eines Events,
  Zurückgehen und Aktualisieren erhalten. „Aktualisieren“ ruft bei 40C3
  `/public/conferences/40c3` erneut ab.
- Metadaten: Karten in „Neueste“ und Suche sowie Event-Detail zeigen
  `TT.MM.JJJJ, HH:MM · Saal: …`; bei 40C3 hatten alle 40 Karten einen Saal,
  in der allgemeinen „Neueste“-Liste vom 2026-12-28 89 von 100 (andere
  Konferenzen sind Best-Effort).
- `node --check app/app.js` und `npx --yes es-check@7 es2017 app/app.js
  app/hls.min.js`: keine Syntaxfehler (ES2017-kompatibel).

Auf dem TV noch **nicht** getestet: HLS-Decoding auf Tizen 5.5, echte
Fernbedienungstasten (insbesondere Zurück und Media-Tasten) und Persistenz von
`localStorage` über einen TizenBrew-Neustart.

## Technische Hinweise

- Ziel-TV: Samsung GU43TU7199UXZG (Modellcode `20_KANTSU2_UHD_BASIC`,
  Firmware `T-KTSU2DEUC-2743.0` laut „About This TV“ am 2026-12-27; 2020er
  TU7-Serie). Tizen-Version nicht vom TV abgelesen; erwartet wird
  Tizen 5.5 / Chromium M69 (❓). Deshalb bewusst ES2017-kompatibles
  JavaScript (kein `?.`, kein `??`, keine modernen CSS-Funktionen), keine
  Build-Tools, keine Frameworks.
- Live-Room-Erkennung: Die Streaming-Seite hat keine JSON-API; die App liest
  die Room-Links aus `streaming.media.ccc.de/<konferenz>` und pro Room
  `window.room.stream` sowie die `<h1>`-Überschrift. Als Konferenz wird die
  erste verlinkte Veranstaltung auf `streaming.media.ccc.de/` genommen
  (Fallback `40c3`).
- Aufzeichnungen: `media.ccc.de/public/events/<slug>` liefert `recordings`;
  es werden `video/mp4`-Einträge angeboten, `deu` vor `eng` sortiert, danach
  höhere Auflösung zuerst. hls.js wird nur für Live-HLS geladen.
- Sortierung und Saal: Die öffentliche API ignoriert `sort`-Parameter; die
  Sortierung erfolgt daher in der App. Ein strukturiertes Room-Feld gibt es
  weder im JSON noch im GraphQL; der Saal wird aus `tags` abgeleitet (bei 40C3
  zuverlässig über die bekannten Room-Slugs, sonst über Ortsschlüsselwörter
  oder eindeutige Kandidaten). Fehlt ein eindeutiger Saal, wird nichts
  angezeigt statt zu raten.
- Bei „Alle“ bezieht sich die Sortierung auf die geladenen Einträge; bei
  einer ausgewählten Veranstaltung auf deren vollständige Event-Liste.
- HLS-Fallback: Falls hls.js nicht unterstützt wird oder einen fatalen Fehler
  meldet, versucht der Player native HLS-Wiedergabe (`canPlayType`).
- Verlauf: `localStorage` ist im TizenBrew-WebView normalerweise persistent;
  die App kapselt Speicherzugriffe in `try/catch`, damit ein blockierter
  Speicher die Wiedergabe nicht verhindert. Falls der TV-Speicher beim Test
  nicht über Neustarts hält, wäre ein kleiner `serviceFile`-JSON-Speicher im
  TizenBrew-Service der nächste Schritt.

## Offene Punkte / nächste Schritte

- Auf dem TV testen: HLS-Wiedergabe (hls.js vs. native), Remote-Tasten
  (insbesondere Zurück und Media-Tasten), Fokus-Navigation und Verlauf über
  einen TizenBrew-Neustart.
- Optional: Live-Sendung mit aktuellem Talk aus dem Schedule-XML anreichern;
  Saal auch bei weiteren Konferenzen flächendeckend über Schedule-XML
  ermitteln; Favoriten; Löschen einzelner Verlaufseinträge;
  Audio-only-Aufzeichnungen.
- Optional: npm-Veröffentlichung statt GitHub-Modul.

## Quellen

- [TizenBrew — Create modules](https://github.com/reisxd/TizenBrew/blob/main/docs/MODULES.md)
- [media.ccc.de public API](https://media.ccc.de/public/events/recent)
- [C3VOC Streaming](https://streaming.media.ccc.de/40c3)
- [c3voc HLS](https://cdn.c3voc.de/hls/s1/native_hd.m3u8)
- [Samsung Web Engine Specifications (Tizen 5.5 / M69)](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
