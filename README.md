# Weihnachts-Hitster online

Ein Spiel für eine Schulklasse: Die Lehrperson steuert die Beamer-Ansicht; ein Handy pro Team beantwortet die Musikfragen. **40 Weihnachtslieder** sind vorbereitet. Eine Spielrunde endet, sobald ein Team **10 Punkte** erreicht.

## Ablauf

1. Lehrperson öffnet `/host` und gibt den Lehrperson-Schlüssel ein.
2. „Neue Spielrunde eröffnen“ zeigt einen Beitritts-QR-Code. Teams wählen einen Gruppennamen.
3. „Spiel starten“ zeigt den Spotify-QR-Code. Nur die Lehrperson scannt ihn und startet den Song über ihr Spotify-Konto.
4. Die Teams tippen beim ersten Song das Erscheinungsjahr ein. Später wählen sie die Stelle zwischen den sichtbaren Jahreskarten. Titel und Interpret sind freiwillig.
5. Die Lehrperson deckt auf, prüft die Antwortvorschläge und übernimmt die Wertung. Richtige Einordnung: **1 Punkt**; Titel **oder** Interpret: **1 Musik-Karte**; drei Musik-Karten: **1 Zusatzpunkt**. Nach der Runde, in der ein Team 10 Punkte erreicht, endet das Spiel.

Eine Antwort kann vor dem Aufdecken geändert werden. Die Schaltfläche „Letzte Aktion zurück“ nimmt auch eine Wertung zurück. Nach 10 Punkten wählt die Lehrperson, ob die nächste Runde mit denselben oder neuen Teams beginnt. Dieselben Teams bleiben auf ihren Handys angemeldet; Punkte, Musikkarten und Zeitleiste beginnen bei null. Bereits gehörte oder übersprungene Songs bleiben ausgeschlossen. Wenn alle ausgewählten Songs verbraucht sind, kann die Lehrperson ausdrücklich eine neue Serie mit allen Songs beginnen. Der Songvorrat bleibt auch nach einem Serverneustart erhalten.

Lehrpersonen können denselben Link und denselben Lehrperson-Schlüssel verwenden. Jeder Browser erhält einen eigenen Spielstand, der beim Neuladen erhalten bleibt. Die IP-Adresse wird nicht zur Unterscheidung benutzt: Mehrere Personen im Schulnetz können dieselbe öffentliche IP haben. „Runde neu starten“ behält die angemeldeten Teams und setzt Punkte, Antworten und Zeitleiste dieser Runde zurück; ihre Songs dürfen erneut vorkommen. „Alles neu starten“ löscht den Spielstand dieses Browsers einschliesslich Teams und bereits gespielter Songs. Andere Lehrpersonen bleiben davon unberührt.

## Lokal starten

Node.js 22 oder neuer installieren. Im Projektordner:

```bash
GAME_ADMIN_KEY='mein-langer-geheimer-spielschluessel' npm start
```

Dann `http://localhost:3000/host` öffnen. Zum Testen mit mehreren Handys reicht `localhost` **nicht**: Die Handys brauchen die öffentliche Railway-Adresse. Für lokale Tests im Schul-WLAN lässt sich alternativ die lokale IP des Rechners verwenden.

Tests: `npm test`. Es werden keine npm-Pakete benötigt.

## GitHub und Railway

1. Dieses Projekt in ein eigenes GitHub-Repository legen. `GAME_ADMIN_KEY` und `.data/` bleiben ausserhalb des Repositories.
2. In Railway ein **eigenes Projekt** erstellen und den GitHub-Branch `main` als Quelle verbinden. Ein Node-Dienst erkennt `npm start` aus `package.json`.
3. Ein Volume am Dienst unter `/data` einhängen. In Railway die Variablen `DATA_FILE=/data/game.json` und `GAME_ADMIN_KEY=<langer zufälliger Schlüssel>` setzen. Das Volume bewahrt den Spielstand bei Neustarts und neuen Deployments.
4. Eine öffentliche Railway-Domain erzeugen. Im Browser `https://<deine-domain>/host` öffnen; die Beitritts-QR-Codes verwenden automatisch dieselbe Domain.

**Vor der Lektion:** Auf dem Beamer eine Testrunde eröffnen, mit zwei Handys beitreten, einen Song-QR-Code mit Spotify öffnen und die Tonausgabe prüfen. Spotify öffnet den Song; je nach Gerät ist zusätzlich ein Tippen auf „Play“ nötig.

## Daten und Grenzen

- Teams nutzen frei gewählte Gruppennamen; es werden keine Schülerkonten, E-Mail-Adressen oder persönlichen Namen benötigt.
- Der Lehrperson-Schlüssel steht nur als Railway-Variable auf dem Server und wird im Browser der Lehrperson für die aktuelle Sitzung gespeichert. Auf dem Beamer sollte die Anmeldung vor Unterrichtsbeginn erfolgen.
- Pro Browser einer Lehrperson läuft eine aktive Spielrunde. Die nächste Runde übernimmt auf Wunsch die Teams, setzt aber Punkte, Musikkarten und Zeitleiste zurück; die Liste bereits verwendeter Songs bleibt erhalten. Durch ein Railway-Volume bleiben die Spielstände bei einem Neustart erhalten.
- Die zuvor gemeinsam gespeicherte Runde lässt sich keinem Browser sicher zuordnen und wird beim Wechsel auf getrennte Spiele nicht automatisch übernommen.
- Antworten werden automatisch bei exaktem Jahr oder korrekter Position geprüft. Titel und Interpreten werden nach einfacher Schreibweisen-Anpassung vorgeschlagen; die Lehrperson kann die Häkchen vor der Wertung ändern.
- Songs werden **nicht** von diesem Projekt gespeichert oder gestreamt. QR-Codes verlinken auf Spotify. Ein Spotify-Konto und Internetzugang sind für die Wiedergabe erforderlich.
- Der Server läuft als **eine** Railway-Instanz mit einem Volume. Für viele gleichzeitige Klassen oder mehrere Serverinstanzen wäre eine Datenbank sinnvoll.

Die Jahresangaben beziehen sich auf die erste Veröffentlichung der gespielten Fassung beziehungsweise des jeweiligen Songs, nicht auf das Veröffentlichungsjahr eines späteren Spotify-Albums. Bei „Mary's Boy Child / Oh My Lord“ gilt die Fassung von Boney M. aus 1978.
