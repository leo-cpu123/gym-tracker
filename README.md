# Gym Tracker

Deine Trainings-App fürs iPhone. Alle Daten bleiben auf deinem Gerät – kein Konto, kein Server.

## Inhalt dieses Ordners

| Datei | Wozu |
|---|---|
| `index.html` | Die App-Seite |
| `style.css` | Aussehen (hell/dunkel automatisch) |
| `app.js` | Die gesamte Logik |
| `db.js` | Speichern auf dem Gerät (IndexedDB) |
| `sw.js` | Offline-Funktion (Service Worker) |
| `manifest.json` | Angaben für „Zum Home-Bildschirm“ |
| `icons/` | App-Symbol (Hantel) |

## 1. Auf GitHub Pages veröffentlichen

1. Konto anlegen auf <https://github.com> (kostenlos), falls noch nicht vorhanden.
2. Oben rechts auf **＋ → New repository** klicken.
3. Bei **Repository name** genau `gym-tracker` eintragen.
   Auf **Public** lassen (GitHub Pages ist für private Repositories nur im Bezahl-Abo verfügbar).
   Auf **Create repository** klicken.
4. Auf der neuen Seite den Link **uploading an existing file** anklicken.
5. Den **Inhalt** dieses Ordners (alle Dateien und den Ordner `icons`) ins Browserfenster ziehen.
   Wichtig: nicht den Ordner `gym-tracker` selbst, sondern was darin liegt – `index.html` muss ganz oben im Repository liegen.
   Die `README.md` darf mit hoch.
6. Unten auf **Commit changes** klicken.
7. Im Repository auf **Settings → Pages** gehen.
   Bei **Source** „Deploy from a branch“ wählen, bei **Branch** `main` und `/ (root)` wählen, **Save**.
8. 1–2 Minuten warten und die Seite neu laden. Oben steht dann die Adresse:
   `https://DEIN-NAME.github.io/gym-tracker/`

## 2. Auf dem iPhone installieren

1. Die Adresse in **Safari** öffnen (nicht in Chrome o. Ä.).
2. Unten auf das **Teilen-Symbol** (Quadrat mit Pfeil nach oben) tippen.
3. **Zum Home-Bildschirm** wählen (ggf. etwas nach unten scrollen) → **Hinzufügen**.
4. Die App ab jetzt immer über das **Hantel-Symbol** auf dem Home-Bildschirm öffnen.
   Nur dort bleiben die Daten dauerhaft erhalten. Safari und Home-Bildschirm-App haben getrennte Speicher.

Nach dem ersten Öffnen funktioniert die App auch ohne Internet.

## 3. Daten sichern (wichtig!)

Die Daten liegen nur auf dem iPhone. Wenn du die App löschst oder das iPhone verlierst, sind sie weg.

- **In iCloud sichern:** Im Menü, das sich öffnet, **In Dateien sichern** wählen und einen Ordner in **iCloud Drive** aussuchen.
- **Aus Sicherung wiederherstellen:** Die gespeicherte `.json`-Datei auswählen. Die App fragt, ob deine aktuellen Daten ersetzt oder ergänzt werden sollen.
- Die App erinnert dich, wenn deine letzte Sicherung länger als 14 Tage her ist.

## 4. Später etwas ändern

Geänderte Dateien einfach erneut über **Add file → Upload files** ins Repository hochladen.
Die App lädt die neue Version im Hintergrund; sie ist beim **übernächsten** Öffnen aktiv.
Bei größeren Änderungen in `sw.js` die Zeile `const CACHE = 'gym-tracker-v1';` auf `v2`, `v3` … erhöhen.
