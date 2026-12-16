# PDF-Tool

Offline-Web-App (PWA) fürs technische Zeichnen auf PDFs – gebaut fürs iPad mit Apple Pencil.
Alles läuft lokal im Browser: PDFs und Zeichnungen werden nirgends hochgeladen.

## Installation aufs iPad
1. In **Safari** die GitHub-Pages-Adresse öffnen.
2. **Teilen → Zum Home-Bildschirm**.
3. App einmal öffnen – danach funktioniert sie komplett ohne Internet.

## Funktionen
- PDF öffnen, frei zoomen, verschieben, drehen (2 Finger; rastet bei 90° ein)
- Anpassbare Werkzeugleiste: beliebig viele Stifte (Linie, Strich, Strichpunkt, Marker), Farben, Reihenfolge
- Strichstärke 0,02–5 mm (logarithmischer Feinregler, ISO-Stärken, exakte Eingabe)
- Linie/Kreis/Bogen am Ende **halten** → wird begradigt bzw. perfekt; danach Länge/Radius weiter anpassbar, Winkel rasten auf 15°
- Lineal mit mm-Skala (1 Finger verschieben, 2 Finger drehen) – Stift zeichnet an der Kante
- Raster, das sich dem Zoom anpasst, optional mit Fang
- Radierer (teilweise oder ganzer Strich), Lasso (verschieben, skalieren, kopieren, Farbe/Stärke ändern)
- **Bereich kopieren**: PDF-Inhalt + Zeichnungen eines Ausschnitts kopieren und einfügen (bleibt Vektor) – oder als Bild in die Zwischenablage
- Export als PDF: Original bleibt unverändert, Zeichnungen werden als **Vektorpfade** eingefügt; optional bleiben sie beim erneuten Öffnen bearbeitbar
- Automatisches Speichern auf dem Gerät, Rückgängig/Wiederholen (2/3 Finger tippen)

## Entwicklung
Keine Build-Pipeline nötig. Nach Dateiänderungen `node tools/build-sw.mjs` ausführen (aktualisiert die Offline-Liste).

Bibliotheken (lokal in `vendor/`): [pdf.js](https://github.com/mozilla/pdf.js) (Apache 2.0), [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT).
