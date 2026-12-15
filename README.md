# Weihnachts-Hitster online

Ein Spiel für eine Schulklasse: Die Lehrperson steuert die Beamer-Ansicht; ein Handy pro Team beantwortet die Musikfragen. Die 30 Weihnachtslieder sind vorbereitet. Ein Team gewinnt mit **10 Punkten**.

## Ablauf

1. Lehrperson öffnet `/host` und gibt den Lehrperson-Schlüssel ein.
2. „Neue Spielrunde eröffnen“ zeigt einen Beitritts-QR-Code. Teams wählen einen Gruppennamen.
3. „Spiel starten“ zeigt den Spotify-QR-Code. Nur die Lehrperson scannt ihn und startet den Song über ihr Spotify-Konto.
4. Die Teams tippen in Runde 1 das Erscheinungsjahr ein. Später wählen sie die Stelle zwischen den sichtbaren Jahreskarten. Titel und Interpret sind freiwillig.
5. Die Lehrperson deckt auf, prüft die Antwortvorschläge und übernimmt die Wertung. Richtige Einordnung: **1 Punkt**; Titel **oder** Interpret: **1 Musik-Karte**; drei Musik-Karten: **1 Zusatzpunkt**. Nach der Runde, in der ein Team 10 Punkte erreicht, endet das Spiel.

Eine Antwort kann vor dem Aufdecken geändert werden. Die Schaltfläche „Letzte Aktion zurück“ nimmt auch eine Wertung zurück. Gruppen und Antworten werden nur für diese Spielrunde gespeichert.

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
- Eine Spielrunde pro Dienst. „Neue Spielrunde eröffnen“ ersetzt den bisherigen Spielstand. Durch ein Railway-Volume bleibt der aktive Spielstand bei einem Neustart erhalten.
- Antworten werden automatisch bei exaktem Jahr oder korrekter Position geprüft. Titel und Interpreten werden nach einfacher Schreibweisen-Anpassung vorgeschlagen; die Lehrperson kann die Häkchen vor der Wertung ändern.
- Songs werden **nicht** von diesem Projekt gespeichert oder gestreamt. QR-Codes verlinken auf Spotify. Ein Spotify-Konto und Internetzugang sind für die Wiedergabe erforderlich.
- Der Server ist für eine einzelne Schulklasse ausgelegt und läuft als **eine** Railway-Instanz. Für mehrere gleichzeitige Klassen oder Instanzen wäre eine Datenbank sinnvoll.

Die Jahresangaben beziehen sich auf die erste Veröffentlichung des jeweiligen Songs, nicht auf das Veröffentlichungsjahr eines späteren Spotify-Albums.
