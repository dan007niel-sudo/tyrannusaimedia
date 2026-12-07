# CLAUDE.md

## Was ist das Projekt

Tyrannus AI Media — KI-gestütztes visuelles Studio für cineastische Bildgenerierung basierend auf biblischen Themen.

## Stack

| Schicht       | Technologie                                  |
| ------------- | -------------------------------------------- |
| Frontend      | React + TypeScript + Tailwind CSS (Vite)     |
| Backend       | FastAPI (Python 3.14, Render), Gunicorn/Uvicorn |
| KI            | Google Gemini API (Text + Imagen)            |
| Persistenz    | Supabase (Projekt-Historie, Storage)         |
| Deployment    | Render Web Service                           |

## Wichtigste Dateien

- `App.tsx` — Frontend Root, App-Shell, Header, View-Routing
- `server.py` — FastAPI Backend, Gemini-Proxy, History-Endpoints
- `CODEX.md` — Detaillierte Arbeitsregeln und Lessons Learned
- `.env.example` — Vollständige Liste der ENV-Vars

## Wichtige ENV-Vars

Namen (Werte siehe `.env.example`):

- `GEMINI_API_KEY`
- `HISTORY_ADMIN_TOKEN`
- `SUPABASE_URL`
- `SUPABASE_KEY`
- `TEXT_MODEL` / `IMAGE_MODEL` — optional, ueberschreiben die Modellvorgaben aus
  `server.py`. Da, um einen Modellwechsel ohne Deploy pruefen und ohne Rollback
  zurueckdrehen zu koennen.

## Modelle

Die IDs stehen zentral in `server.py` (Abschnitt „Modelle"), nicht im
Funktionsrumpf — bei der naechsten Abkuendigung soll an einer Stelle stehen, was
betroffen ist.

**Nur stabile IDs, nie Preview.** Am 10.09.2026 stand die App genau deswegen
unter Zugzwang: `gemini-2.5-flash-image` (Bildgenerierung **und** -bearbeitung)
hatte Abschaltung am **02.10.2026**, `gemini-3-flash-preview` (Brainstorm) war
bereits deprecated. Migriert auf `gemini-3.1-flash-image` und `gemini-3.6-flash`.

Vor jedem Modellwechsel Googles Deprecations-Seite lesen, nicht das Gedaechtnis
fragen — und danach jeden der drei Pfade (Brainstorm, Generierung, Bearbeitung)
einmal echt aufrufen. Ein `/api/health` mit `api_configured: true` beweist nur,
dass ein Schluessel gesetzt ist, nicht dass das Modell existiert.

## Deploy-Workflow

Zwei Render-Dienste aus `render.yaml` (Blueprint), beide mit Auto-Deploy bei Push auf `main`:

| Dienst | Typ | Adresse | Zweck |
|---|---|---|---|
| `tyrannusaimedia-app` | Static Site (CDN, schläft nie) | `https://tyrannusaimedia-app.onrender.com` | **Die Adresse fürs Team.** Frontend, gebaut mit `VITE_API_BASE` |
| `tyrannusaimedia` | Web Service, Free | `https://tyrannusaimedia-ga98.onrender.com` | API (`/api/*`). Seitenaufrufe leitet sie per `FRONTEND_URL` aufs Frontend um |

Warum getrennt (07.12.2026): Gemessen 48,5 s Kaltstart — und weil die Startseite vom schlafenden Python-Prozess kam, sah das Team so lange eine leere Seite. Jetzt öffnet die Oberfläche sofort, und `/api/health` beim Laden weckt die API, während das Team tippt. Nur wer direkt nach dem Öffnen eine KI-Aktion startet, wartet noch auf den Rest des Kaltstarts.

Rollback: auf Render den vorherigen Deploy des jeweiligen Dienstes wiederherstellen; Code mit `git revert` + Push. Die alte Adresse liefert das Frontend weiterhin selbst aus, sobald `FRONTEND_URL` leer ist.

Zugangsschutz: `TEAM_ACCESS_TOKEN` setzt **Daniel** im Render-Dashboard (Environment des Web Service, nicht in `render.yaml`). Mindestens 16 Zeichen, nur ASCII; jede Ablehnung kostet 1 s. Ohne Wert stehen die drei KI-Routen offen (bewusst fail open, damit die Auslieferung nicht von diesem Handgriff abhängt); `/api/health` → `team_access_required` zeigt den Zustand.

Messpunkte: `/api/generate-images` und `/api/brainstorm` senden `Server-Timing` (Gemini je Format, Upload je Format, gesamt) und loggen `⏱`-Zeilen im Render-Log.

> Die alte Adresse `tyrannusaimedia.onrender.com` gehört zum am 30.06.2026 wegen offener Rechnung gesperrten Workspace und ist tot. Free-Plan: **kein** 24/7-Uptime-Ping auf diesen Service — das frisst das 750-Stunden-Kontingent und führt zur erneuten Sperre. Cold Start (~30–60 s) ist bewusst akzeptiert.

## Bewegtbild (Flyer → Video)

Läuft **im Browser**, nicht auf dem Server: `services/motionRenderer.ts` (Canvas + WebCodecs + `mp4-muxer`). Kein API-Aufruf, keine Serverlast, kein Upload — das Video entsteht auf dem Gerät und bleibt dort, bis es heruntergeladen wird.

Der serverseitige Renderer (`motion_render.py`, `/api/motion/*`) bleibt als Referenzimplementierung und für die spätere generative Stufe im Repo, ist aber per `MOTION_ENABLED=0` abgeschaltet. **Nicht wieder einschalten**, solange die App auf Render Free läuft: gemessen am 01.08.2026 überlebt die Instanz schon den kleinstmöglichen Auftrag (480p, 3 s, ein Format) nicht — nach ~25 s 502 und Prozess-Neustart. `/api/health` → `server_motion_available` bezieht sich nur auf diesen Pfad.

Qualitätstor: `measureSeam()` misst die Schleife auf den **rohen** Frames, nie am fertigen Video (Keyframe gegen P-Frame verfälscht jede Messung). Aufrufbar über `?selftest=1` → `window.__motion`. Grenze ist das Verhältnis Naht zu Nachbarschritt ≤ 1,3, **nicht** „bit-genau null" — siehe `SEAM_RATIO_LIMIT`.

## Hinweis

Detaillierte Arbeitsregeln, 3-Agent-Workflow und Lessons Learned: siehe `CODEX.md`.

Einrichtung und Vertrauensgrenzen der geschätzten KI-Reserve: siehe
`docs/credit-estimate-setup.md`. Die dortige Supabase-Migration wird nie
automatisch aus einer lokalen Entwicklungssitzung gegen Produktion ausgeführt.
