# Lokal ausgelieferte Schriften

Kein Abruf bei Google Fonts: Der Browser lädt alle Schriften vom eigenen Ursprung.

| Datei | Quelle | Bearbeitung |
|---|---|---|
| `Montserrat-700-900.woff2` | Google-Fonts-Repo `ofl/montserrat/Montserrat[wght].ttf`, SHA-256 `0f7b311b2f3279e4eef9b2f968bcdbab6e28f4daeb1f049f4f278a902bcd82f7` | `fonttools varLib.instancer wght=700:900`, Unterschnitt Latin/Latin-1 + Typografiezeichen, WOFF2 (745 KB → 42 KB) |
| `BebasNeue-Regular.woff2` | Google-Fonts-Repo `ofl/bebasneue/BebasNeue-Regular.ttf`, SHA-256 `08e4623805102d819f58601e46e345648846075e363b2ceb23313c2d1c83ec73` | gleicher Unterschnitt, WOFF2 |
| `CreatoDisplay-*.woff2` | aus den vorhandenen `CreatoDisplay-*.woff` (Markenschrift) | nur nach WOFF2 umverpackt; `.woff` bleibt als Rückfall |

Lizenzen: `OFL-Montserrat.txt`, `OFL-BebasNeue.txt` (SIL OFL 1.1), `LICENSE-CreatoDisplay.txt`.

Unicode-Bereich des Unterschnitts: `U+0020-007E, U+00A0-00FF, U+0131, U+0152-0153, U+02C6, U+02DA, U+02DC, U+2013-2014, U+2018-201E, U+2022, U+2026, U+2039-203A, U+20AC, U+2122, U+2190-2193, U+00B7`. Fehlt ein Zeichen, fällt der Browser auf die nächste Schrift im Stapel zurück.

Galerie-Typografie (29.12.2026): Anton Regular aus vorhandener lokaler @fontsource/anton-Distribution (Latin WOFF2, SIL OFL 1.1, Lizenzdatei mitkopiert). Bodoni Moda WOFF2 aus bestehendem lokalem Crystal-Cutz-Fontbestand (identische variable Datei für 400–900), Originalprojekt Google Fonts https://github.com/google/fonts/tree/main/ofl/bodonimoda, OFL-Text aus dem offiziellen Repo. Keine neuen Abhängigkeiten, kein Browser-Fremdabruf. Montserrat 900 und Creato Display sind bereits lokal vorhanden. Die Auswahl ist eine visuell passende echte Schriftbibliothek, keine Behauptung, dass KI-rasterisierte Galerie-Schriften exakt identifizierbar sind.
