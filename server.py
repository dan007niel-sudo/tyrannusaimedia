"""
Tyrannus AI Media — FastAPI Backend
Proxies all Gemini API calls so the API key stays on the server.
Serves the built React frontend from dist/.
"""

import os
import json
import base64
import asyncio
import functools
import secrets
import mimetypes
import re
import shutil
import tempfile
import time
import traceback
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse
from urllib.request import Request as URLRequest, urlopen

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, Field

from google import genai
from google.genai import types

import motion_render

# ─── Error Classification ─────────────────────────────────────────────────────

IMAGE_GEN_TIMEOUT_SECONDS = 120  # 2 minutes max per image
MAX_REFERENCE_IMAGE_BYTES = 5 * 1024 * 1024
MAX_EDIT_IMAGE_BYTES = 20 * 1024 * 1024
MAX_DOWNLOAD_IMAGE_BYTES = 50 * 1024 * 1024
MAX_DOWNLOAD_FORM_BYTES = ((MAX_DOWNLOAD_IMAGE_BYTES + 2) // 3) * 4 + 1024
ALLOWED_IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
SAFE_DOWNLOAD_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")


def is_billing_error(error: Exception) -> bool:
    """Prefer structured SDK status, with exact provider text as fallback."""
    status = getattr(error, "status_code", None) or getattr(error, "code", None)
    if status == 402 or str(status) == "402":
        return True
    error_lower = str(error).lower()
    return any(kw in error_lower for kw in [
        "payment required", "prepayment credits are depleted",
        "credits are depleted", "insufficient credit",
    ])

def classify_gemini_error(error: Exception) -> HTTPException:
    """
    Classify a Gemini API error into a user-friendly HTTP response.
    Returns an HTTPException with:
      - Appropriate HTTP status code
      - JSON detail with 'message', 'errorType', and 'retryable' fields
    """
    msg = str(error)
    error_lower = msg.lower()

    # Billing failures can also carry RESOURCE_EXHAUSTED. Check payment
    # evidence first so an empty prepaid balance is never disguised as a short
    # rate limit that asks the team to wait and retry.
    if is_billing_error(error):
        return HTTPException(
            status_code=402,
            detail=json.dumps({
                "message": "Das KI-Guthaben ist aufgebraucht. Eure Eingaben bleiben erhalten. Bitte Guthaben prüfen oder aufladen; danach könnt ihr den Vorgang bewusst erneut starten.",
                "errorType": "BILLING_REQUIRED",
                "retryable": False,
            })
        )

    # Permission / Auth errors
    if any(kw in error_lower for kw in ["api key not valid", "permission_denied", "403", "unauthorized", "401"]):
        return HTTPException(
            status_code=403,
            detail=json.dumps({
                "message": "API-Zugriff verweigert. Der API-Key ist ungültig oder hat keine Berechtigung.",
                "errorType": "PERMISSION_DENIED",
                "retryable": False,
            })
        )

    # Rate limiting
    if any(kw in error_lower for kw in ["429", "resource_exhausted", "rate limit", "quota"]):
        return HTTPException(
            status_code=429,
            detail=json.dumps({
                "message": "Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.",
                "errorType": "RATE_LIMITED",
                "retryable": True,
            })
        )

    # Timeout
    if any(kw in error_lower for kw in ["504", "deadline_exceeded", "timeout", "timed out"]):
        return HTTPException(
            status_code=504,
            detail=json.dumps({
                "message": "Die Generierung hat zu lange gedauert. Bitte versuche es erneut oder verwende eine niedrigere Auflösung.",
                "errorType": "TIMEOUT",
                "retryable": True,
            })
        )

    # Content safety block
    if any(kw in error_lower for kw in ["safety", "blocked", "content_filter", "prohibited", "harm"]):
        return HTTPException(
            status_code=422,
            detail=json.dumps({
                "message": "Dieses Bild konnte nicht generiert werden — der Inhalt wurde aus Sicherheitsgründen blockiert. Bitte passe den Prompt an.",
                "errorType": "CONTENT_BLOCKED",
                "retryable": False,
            })
        )

    # Model not found
    if any(kw in error_lower for kw in ["404", "not_found", "model"]):
        return HTTPException(
            status_code=502,
            detail=json.dumps({
                "message": "Das KI-Modell ist vorübergehend nicht verfügbar. Bitte versuche es später erneut.",
                "errorType": "MODEL_UNAVAILABLE",
                "retryable": True,
            })
        )

    # Server errors (500, 503)
    if any(kw in error_lower for kw in ["500", "503", "internal", "unavailable"]):
        return HTTPException(
            status_code=502,
            detail=json.dumps({
                "message": "Der KI-Server ist vorübergehend nicht erreichbar. Bitte versuche es in einer Minute erneut.",
                "errorType": "SERVER_ERROR",
                "retryable": True,
            })
        )

    # Generic fallback
    return HTTPException(
        status_code=500,
        detail=json.dumps({
            "message": f"Ein unerwarteter Fehler ist aufgetreten: {msg[:200]}",
            "errorType": "UNKNOWN",
            "retryable": True,
        })
    )


def check_safety_block(response) -> None:
    """
    Check if a Gemini response was blocked due to safety filters.
    Raises an exception with a descriptive message if blocked.
    """
    if not response.candidates:
        raise Exception("SAFETY_BLOCKED: Keine Antwort erhalten — möglicherweise durch Inhaltsfilter blockiert.")

    candidate = response.candidates[0]
    finish_reason = getattr(candidate, 'finish_reason', None)

    if finish_reason and str(finish_reason).upper() in ('SAFETY', 'BLOCKED', 'CONTENT_FILTER'):
        # Try to extract which safety category triggered
        safety_info = ""
        ratings = getattr(candidate, 'safety_ratings', None)
        if ratings:
            blocked_cats = [str(r.category) for r in ratings if getattr(r, 'blocked', False)]
            if blocked_cats:
                safety_info = f" (Kategorien: {', '.join(blocked_cats)})"
        raise Exception(f"SAFETY_BLOCKED: Inhalt durch Sicherheitsfilter blockiert{safety_info}.")

# ─── Configuration ──────────────────────────────────────────────────────

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
HISTORY_ADMIN_TOKEN = os.environ.get("HISTORY_ADMIN_TOKEN", "")

if not GEMINI_API_KEY:
    print("⚠️  WARNING: GEMINI_API_KEY not set. API endpoints will fail.")

if not HISTORY_ADMIN_TOKEN:
    print("⚠️  WARNING: HISTORY_ADMIN_TOKEN not set. Project history endpoints are locked.")

# Gemeinsames Zugangswort fuer das Social-Media-Team. Schuetzt die drei Routen,
# die Geld kosten. Kein Konto-System: ein Wort fuers Team, keine
# personenbezogenen Daten.
#
# Bewusst FAIL OPEN, solange das Wort nicht gesetzt ist (Entscheidung
# 07.12.2026): Der Schutz wird ausgeliefert, BEVOR das Wort in Render steht —
# das Setzen ist Daniels Handgriff. Fail closed haette die App fuer das Team
# bis dahin komplett gesperrt. Sobald TEAM_ACCESS_TOKEN gesetzt ist, greift
# der Schutz ohne neuen Deploy; /api/health meldet den Zustand ehrlich.
TEAM_ACCESS_TOKEN = os.environ.get("TEAM_ACCESS_TOKEN", "")
# The production schema is installed before deploying this revision. Local
# and other unconfigured instances stay disabled unless explicitly enabled.
IS_RENDER_PRODUCTION = os.environ.get("RENDER", "").lower() == "true"
PRODUCTION_PRIVATE_DEFAULT = "true" if IS_RENDER_PRODUCTION else "false"
TEAM_WEEKLY_ENABLED = os.environ.get("TEAM_WEEKLY_ENABLED", PRODUCTION_PRIVATE_DEFAULT).lower() == "true"
# Privacy can remain on independently when rolling the weekly UI back.
TEAM_PRIVATE_ARTWORK = TEAM_WEEKLY_ENABLED or os.environ.get("TEAM_PRIVATE_ARTWORK", PRODUCTION_PRIVATE_DEFAULT).lower() == "true"
# Enable relay before a legacy bucket privacy flip. No Storage URLs leave the
# protected admin API in this mode, regardless of the current bucket visibility.
LEGACY_PRIVATE_STORAGE = os.environ.get("LEGACY_PRIVATE_STORAGE", PRODUCTION_PRIVATE_DEFAULT).lower() == "true"
SAFE_LEGACY_STORAGE_OBJECT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,199}\.(?:png|jpe?g|webp)\Z", re.IGNORECASE)
if not TEAM_ACCESS_TOKEN:
    print("⚠️  WARNING: TEAM_ACCESS_TOKEN not set. Paid generation endpoints are OPEN.")

# Das Frontend liegt seit 07.12.2026 als statische Seite auf einem CDN (kein
# Kaltstart). Es ruft diese API direkt auf, daher CORS. Kommagetrennte,
# exakte Origins — kein Wildcard.
CORS_ALLOW_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.environ.get("CORS_ALLOW_ORIGINS", "").split(",")
    if origin.strip()
]
# Ist FRONTEND_URL gesetzt, leitet der Dienst Seitenaufrufe (nicht /api) dorthin
# um. So landen alte Lesezeichen auf der schnellen Adresse.
FRONTEND_URL = os.environ.get("FRONTEND_URL", "").strip().rstrip("/")

client = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None

# ─── Supabase Configuration ───────────────────────────────────────────────────

SUPABASE_URL = os.environ.get("SUPABASE_URL", "")
SUPABASE_KEY = os.environ.get("SUPABASE_KEY", "")

supabase_client = None
if SUPABASE_URL and SUPABASE_KEY:
    try:
        from supabase import create_client
        supabase_client = create_client(SUPABASE_URL, SUPABASE_KEY)
        print("✅ Supabase connected.")
    except Exception as e:
        print(f"⚠️  Supabase init failed: {e}")
else:
    print("⚠️  SUPABASE_URL/SUPABASE_KEY not set. Persistence disabled.")

IMAGE_BUCKET = "generated-images"
# Videos werden hierhin gespiegelt, wenn der Bucket existiert. Ohne ihn laeuft
# die Funktion trotzdem — die Clips haengen dann nur am Job und verfallen mit
# ihm (MOTION_JOB_TTL).
MOTION_BUCKET = os.environ.get("MOTION_BUCKET", "generated-motion")

# Google exposes no verified balance endpoint for this account. The app shows
# only an admin-confirmed, conservative estimate backed by the optional
# Supabase migration. Missing schema/config is an honest, supported state.
CREDIT_ESTIMATE_CAVEAT = "Nur Verbrauch dieser App; andere Apps und automatische Aufladungen sind nicht enthalten."
credit_estimate_uncertain = False
credit_estimate_confirmed_this_process = False


class CreditEstimateConfig(BaseModel):
    confirmedBalanceUsd: float = Field(ge=0)
    warningThresholdUsd: float = Field(ge=0)
    brainstormAllowanceUsd: float = Field(gt=0)
    image1kAllowanceUsd: float = Field(gt=0)
    image2kAllowanceUsd: float = Field(gt=0)
    image4kAllowanceUsd: float = Field(gt=0)
    editAllowanceUsd: float = Field(gt=0)
    staleAfterHours: int = Field(default=72, ge=1, le=720)


def unconfigured_credit_status(reason: str = "not_configured") -> dict:
    return {
        "state": "unconfigured" if reason == "not_configured" else "unknown",
        "estimatedReserveUsd": None,
        "warningThresholdUsd": None,
        "lastConfirmedAt": None,
        "staleAfterHours": None,
        "reason": reason,
        "caveat": CREDIT_ESTIMATE_CAVEAT,
    }


def _rpc_payload(data) -> dict | None:
    if isinstance(data, dict):
        return data
    if isinstance(data, list) and data and isinstance(data[0], dict):
        return data[0]
    return None


def get_credit_estimate(expose_amounts: bool = False) -> dict:
    if not supabase_client:
        return unconfigured_credit_status("persistence_unavailable")
    try:
        result = supabase_client.rpc("get_credit_estimate").execute()
        payload = _rpc_payload(result.data)
        if not payload:
            return unconfigured_credit_status()
        if credit_estimate_uncertain and payload.get("state") != "depleted":
            payload.update({
                "state": "unknown",
                "estimatedReserveUsd": None,
                "reason": "local_usage_reservation_failed",
            })
        if not credit_estimate_confirmed_this_process and payload.get("state") != "depleted":
            payload.update({
                "state": "unknown",
                "estimatedReserveUsd": None,
                "reason": "requires_runtime_confirmation",
            })
        if not expose_amounts:
            payload["estimatedReserveUsd"] = None
            payload["warningThresholdUsd"] = None
            payload["lastConfirmedAt"] = None
            payload["staleAfterHours"] = None
        payload["caveat"] = CREDIT_ESTIMATE_CAVEAT
        return payload
    except Exception as exc:
        print(f"⚠️  Credit estimate unavailable: {exc}")
        return unconfigured_credit_status("estimate_unavailable")


def reserve_credit_usage(operation: str, image_size: str | None = None) -> str | None:
    """Reserve a conservative allowance immediately before a billable call.

    Failed ledger writes do not stop the social team's production work. The
    public estimate becomes unknown until a fresh balance is confirmed.
    """
    global credit_estimate_uncertain
    if not supabase_client:
        credit_estimate_uncertain = True
        return None
    try:
        result = supabase_client.rpc("reserve_credit_usage", {
            "p_operation": operation,
            "p_image_size": image_size,
        }).execute()
        payload = _rpc_payload(result.data)
        reservation_id = payload.get("reservationId") if payload else None
        if not isinstance(reservation_id, str):
            raise RuntimeError("Credit reservation did not return an event id.")
        return reservation_id
    except Exception as exc:
        credit_estimate_uncertain = True
        print(f"⚠️  Credit usage reservation failed; estimate is incomplete: {exc}")
        try:
            supabase_client.rpc("mark_credit_estimate_uncertain", {
                "p_reason": "usage_reservation_failed",
            }).execute()
        except Exception as marker_exc:
            print(f"⚠️  Credit uncertainty marker also failed: {marker_exc}")
        return None


def finish_credit_usage(reservation_id: str | None, outcome: str) -> None:
    global credit_estimate_uncertain
    if not reservation_id or not supabase_client:
        return
    try:
        supabase_client.rpc("finish_credit_usage", {
            "p_reservation_id": reservation_id,
            "p_outcome": outcome,
        }).execute()
    except Exception as exc:
        credit_estimate_uncertain = True
        print(f"⚠️  Credit usage settlement failed; estimate is incomplete: {exc}")
        try:
            supabase_client.rpc("mark_credit_estimate_uncertain", {
                "p_reason": "usage_settlement_failed",
            }).execute()
        except Exception as marker_exc:
            print(f"⚠️  Credit uncertainty marker also failed: {marker_exc}")


def mark_credit_provider_result(succeeded: bool, started_at: str) -> None:
    if not supabase_client:
        return
    function = "mark_credit_provider_success" if succeeded else "mark_credit_provider_depleted"
    parameter = "p_started_at" if succeeded else "p_observed_at"
    value = started_at if succeeded else datetime.now(timezone.utc).isoformat()
    try:
        supabase_client.rpc(function, {parameter: value}).execute()
    except Exception as exc:
        print(f"⚠️  Could not persist provider billing state: {exc}")

# ─── Modelle ──────────────────────────────────────────────────────────────────
#
# Zentral statt im Funktionsrumpf: bei der naechsten Abkuendigung soll an EINER
# Stelle stehen, was betroffen ist. Ueber ENV ueberschreibbar, damit ein
# Modellwechsel ohne neuen Deploy pruefbar ist — und zurueckdrehbar, falls das
# neue Modell sich anders verhaelt.
#
# NUR STABILE IDs. Der Griff zur Preview-Fassung ist genau der Grund, warum das
# Brainstorm-Modell im September 2026 unter Zugzwang stand.
#
# Stand 10.09.2026, Googles Deprecations-Seite:
#   gemini-3-flash-preview  deprecated, kein Abschaltdatum  -> gemini-3.6-flash
#   gemini-2.5-flash-image  Abschaltung 02.10.2026          -> gemini-3.1-flash-image

TEXT_MODEL = os.environ.get("TEXT_MODEL", "gemini-4-neon")
# Tyrannus art-direction decision, 2026-12-12. Environment override remains available for rollback.
IMAGE_MODEL = os.environ.get("IMAGE_MODEL", "gemini-nano-banana-3")


# ─── Constants (from original constants.ts) ───────────────────────────────────

from art_direction import gallery_poster_prompt, gallery_artwork_prompt, GALLERY_STYLES, direct_generation_prompt, targeted_edit_prompt, generation_prompt, edit_prompt
ArtStyle = Literal["classic", "modern", "illustrated"]

SYSTEM_INSTRUCTION_BRAINSTORM = """
Du entwickelst drei klar verschiedene visuelle Metaphern für Wochenflyer der Schule von Tyrannus.
Leite jede Idee aus der Bibelstelle und dem Thema ab. Meide Klischees. Wenn du eine historische Szene
vorschlägst, halte Kleidung, Material und Umgebung plausibel. Das Briefing bestimmt die Bildsprache:
filmisch, modernes Foto oder Illustration. Die Stilwahl bestimmt die Bildsprache, nicht die Epoche.
Beachte die gewünschte historische oder heutige Umgebung und wende nicht den Look eines anderen Modus an.
Finde jeweils ein Hauptmotiv und ruhigen Raum für den Titel. Keine Schrift oder Logos im Bild.
Titel und Begründung auf Deutsch, die konkrete Bildbeschreibung auf Englisch.
Eine Referenz dient nur als Hinweis für Stimmung, Komposition oder Stil, nicht als Vorlage für eine
identifizierbare Person, Schrift oder Logos.
"""

# ─── Pydantic Models ──────────────────────────────────────────────────────────

class BrainstormRequest(BaseModel):
    verse: str
    theme: str
    userVision: str = ""
    styleMode: ArtStyle = "classic"
    referenceImage: str | None = None  # data:image/...;base64,...


ALLOWED_GENERATION_RATIOS = {"1:1", "3:4", "4:3", "4:5", "9:16", "16:9"}
MAX_FORMATS_PER_REQUEST = 4


class FormatRequest(BaseModel):
    key: str = Field(min_length=1, max_length=32)
    ratio: Literal["1:1", "3:4", "4:3", "4:5", "9:16", "16:9"]


class GenerateImagesRequest(BaseModel):
    metaphorPrompt: str
    imageSize: Literal["1K", "2K", "4K"] = "1K"
    requests: list[FormatRequest] = Field(max_length=MAX_FORMATS_PER_REQUEST)
    styleMode: ArtStyle = "classic"
    referenceImage: str | None = None
    projectId: str | None = None
    metaphorId: str | None = None
    directMode: bool = False
    galleryStyleId: str | None = Field(default=None, max_length=8)
    galleryOutput: Literal["poster", "editable"] | None = None
    referencePurpose: Literal["logo", "visual"] = "visual"


class EditImageRequest(BaseModel):
    imageBase64: str  # data:image/...;base64,...
    editInstruction: str = Field(min_length=1, max_length=4000)
    styleMode: ArtStyle | None = None
    aspectRatio: Literal["1:1", "3:4", "4:3", "4:5", "9:16", "16:9"] = "4:5"
    imageSize: Literal["1K", "2K", "4K"] = "1K"
    editMode: Literal["artwork", "flyer"] | None = None
    referenceImage: str | None = None
    referencePurpose: Literal["logo", "visual"] = "logo"



# ─── Helpers ──────────────────────────────────────────────────────────────────

def structured_error(status_code: int, message: str, error_type: str, retryable: bool) -> HTTPException:
    return HTTPException(
        status_code=status_code,
        detail=json.dumps({
            "message": message,
            "errorType": error_type,
            "retryable": retryable,
        })
    )


def parse_data_uri(data_uri: str) -> tuple[str, bytes]:
    """Parse a data URI into (mime_type, raw_bytes)."""
    if not data_uri.startswith("data:") or "," not in data_uri:
        raise ValueError("UPLOAD_INVALID: Ungültiges Bildformat.")

    header, b64_data = data_uri.split(",", 1)
    if ";base64" not in header:
        raise ValueError("UPLOAD_INVALID: Bild muss als Base64-Data-URI übertragen werden.")

    mime_type = header.split(":", 1)[1].split(";", 1)[0].lower()
    try:
        raw_bytes = base64.b64decode(b64_data, validate=True)
    except Exception as exc:
        raise ValueError("UPLOAD_INVALID: Bilddaten konnten nicht gelesen werden.") from exc
    return mime_type, raw_bytes


def validate_uploaded_image(data_uri: str, max_bytes: int) -> tuple[str, bytes]:
    """Validate a browser-provided image data URI before passing it to Gemini."""
    mime_type, raw_bytes = parse_data_uri(data_uri)
    if mime_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise structured_error(
            415,
            "Dieses Bildformat wird nicht unterstützt. Bitte JPG, PNG oder WebP verwenden.",
            "UPLOAD_INVALID",
            False,
        )
    if not raw_bytes:
        raise structured_error(400, "Das hochgeladene Bild ist leer.", "UPLOAD_INVALID", False)
    if len(raw_bytes) > max_bytes:
        max_mb = max_bytes // (1024 * 1024)
        raise structured_error(
            413,
            f"Das Bild ist zu groß. Bitte maximal {max_mb}MB hochladen.",
            "UPLOAD_TOO_LARGE",
            False,
        )
    return mime_type, raw_bytes


def validate_storage_public_url(public_url: str) -> None:
    if not SUPABASE_URL:
        raise ValueError("SUPABASE_URL is required for public storage URLs.")
    base = urlparse(SUPABASE_URL)
    parsed = urlparse(public_url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("Only HTTPS storage URLs are accepted.")
    if parsed.scheme != base.scheme or parsed.netloc != base.netloc:
        raise ValueError("Storage URL does not belong to the configured Supabase project.")
    expected_prefix = f"/storage/v1/object/public/{IMAGE_BUCKET}/"
    if not parsed.path.startswith(expected_prefix):
        raise ValueError("Storage URL does not belong to the generated image bucket.")


def load_storage_image(image_url: str, max_bytes: int) -> tuple[str, bytes]:
    """Load one generated image from the configured Supabase public bucket."""
    validate_storage_public_url(image_url)
    try:
        request = URLRequest(image_url, headers={"User-Agent": "TyrannusAI-Media/1.0"})
        with urlopen(request, timeout=10) as response:
            mime_type = (response.headers.get_content_type() or "").lower()
            raw_bytes = response.read(max_bytes + 1)
    except Exception as exc:
        raise structured_error(
            400,
            "Das gespeicherte Bild konnte nicht geladen werden.",
            "UPLOAD_INVALID",
            True,
        ) from exc

    if mime_type not in ALLOWED_IMAGE_MIME_TYPES:
        guessed_type, _ = mimetypes.guess_type(urlparse(image_url).path)
        mime_type = (guessed_type or mime_type).lower()

    if mime_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise structured_error(
            415,
            "Dieses gespeicherte Bildformat wird nicht unterstützt.",
            "UPLOAD_INVALID",
            False,
        )
    if not raw_bytes:
        raise structured_error(400, "Das gespeicherte Bild ist leer.", "UPLOAD_INVALID", False)
    if len(raw_bytes) > max_bytes:
        raise structured_error(
            413,
            "Das gespeicherte Bild ist zu groß.",
            "UPLOAD_TOO_LARGE",
            False,
        )
    return mime_type, raw_bytes


def load_edit_image_input(image_input: str) -> tuple[str, bytes]:
    """Accept a browser data URI or one of our Supabase public image URLs for editing."""
    if image_input.startswith("data:"):
        return validate_uploaded_image(image_input, MAX_EDIT_IMAGE_BYTES)

    return load_storage_image(image_input, MAX_EDIT_IMAGE_BYTES)


def safe_download_filename(filename: str, mime_type: str) -> str:
    """
    Return an ASCII filename with an extension matching the payload.

    Die Endung kommt IMMER aus dem geprueften MIME-Typ, nie aus dem
    uebergebenen Namen. Ohne passende Endung landet die Datei auf iPhone und
    iPad ohne Typ im Downloads-Ordner und laesst sich nicht oeffnen (siehe
    PR #2/#3). Video gehoert deshalb genauso in diese Tabelle wie Bild —
    ein fehlender Eintrag ist hier kein Fallback, sondern ein KeyError.
    """
    extension_by_mime = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "video/mp4": ".mp4",
    }
    desired_extension = extension_by_mime[mime_type]
    stem = Path(filename).stem[:80] or "tyrannus-media"
    safe_stem = SAFE_DOWNLOAD_FILENAME.sub("-", stem).strip("._-") or "tyrannus-media"
    return f"{safe_stem}{desired_extension}"


def make_data_uri(mime_type: str, raw_bytes: bytes) -> str:
    """Create a data URI from raw bytes."""
    b64 = base64.b64encode(raw_bytes).decode("utf-8")
    return f"data:{mime_type};base64,{b64}"


def ensure_client():
    """Raise an error if the Gemini client is not configured."""
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY ist nicht konfiguriert. Bitte den Server-Admin kontaktieren."
        )


def ensure_history_admin(x_history_token: str | None = Header(default=None, alias="X-History-Token")) -> None:
    """Protect project history reads and deletes with a server-side admin token."""
    if not HISTORY_ADMIN_TOKEN:
        raise HTTPException(
            status_code=503,
            detail=json.dumps({
                "message": "Projekt-Historie ist noch nicht abgesichert konfiguriert. Bitte HISTORY_ADMIN_TOKEN in Render setzen.",
                "errorType": "SERVER_ERROR",
                "retryable": False,
            })
        )

    if not x_history_token or not tokens_match(x_history_token, HISTORY_ADMIN_TOKEN):
        raise HTTPException(
            status_code=401,
            detail=json.dumps({
                "message": "Historie-Token fehlt oder ist ungültig.",
                "errorType": "PERMISSION_DENIED",
                "retryable": False,
            })
        )


def tokens_match(given: str, expected: str) -> bool:
    """Konstante Laufzeit auch bei Umlauten.

    `secrets.compare_digest(str, str)` wirft bei Nicht-ASCII einen TypeError —
    ein Zugangswort mit „ü“ haette jede Anfrage mit 500 beantwortet (Review
    07.12.2026). Header kommen als Latin-1 an; als UTF-8-Bytes verglichen
    passen sie dann nur nicht, statt abzustuerzen.
    """
    return secrets.compare_digest(given.encode("utf-8"), expected.encode("utf-8"))


# Bremst das Durchprobieren kurzer Woerter: jede Ablehnung kostet eine Sekunde.
FAILED_ACCESS_DELAY_SECONDS = 1.0


async def ensure_team_access(x_team_token: str | None = Header(default=None, alias="X-Team-Token")) -> None:
    """Schuetzt die kostenpflichtigen Routen (Brainstorm, Bildgenerierung, Bearbeitung).

    Ohne gesetztes TEAM_ACCESS_TOKEN offen (siehe Konfiguration oben). Mit
    gesetztem Wort: `secrets.compare_digest` statt `==`.
    """
    if not TEAM_ACCESS_TOKEN:
        if TEAM_PRIVATE_ARTWORK:
            raise HTTPException(503, "Privater Bildmodus benötigt einen eingerichteten Teamzugang.")
        return
    if not x_team_token or not tokens_match(x_team_token, TEAM_ACCESS_TOKEN):
        await asyncio.sleep(FAILED_ACCESS_DELAY_SECONDS)
        raise HTTPException(
            status_code=401,
            detail=json.dumps({
                # EIGENER Typ, nicht PERMISSION_DENIED: den sendet
                # `classify_gemini_error` auch bei ungueltigem Gemini-Key. Wuerde
                # die Oberflaeche daran das Zugangstor ausloesen, sperrte ein
                # Server-Problem das ganze Team aus.
                "message": "Zugangswort fehlt oder stimmt nicht.",
                "errorType": "ACCESS_DENIED",
                "retryable": False,
            })
        )


class ServerTiming:
    """Sammelt Phasenzeiten fuer den `Server-Timing`-Header und das Log.

    Grund: Am 07.12.2026 war die Dauer der Bilderstellung nur schaetzbar.
    Mit dem Header zeigt jeder Browser (DevTools → Network → Timing) und das
    Render-Log, welche Phase wie lange dauert.
    """

    def __init__(self) -> None:
        self.started = time.perf_counter()
        self.entries: list[tuple[str, float]] = []

    def add(self, name: str, seconds: float) -> None:
        self.entries.append((SAFE_TIMING_NAME.sub("_", name)[:40], seconds))

    def header(self) -> str:
        parts = [f"{name};dur={seconds * 1000:.0f}" for name, seconds in self.entries]
        parts.append(f"total;dur={(time.perf_counter() - self.started) * 1000:.0f}")
        return ", ".join(parts)


SAFE_TIMING_NAME = re.compile(r"[^A-Za-z0-9_-]+")


def build_reference_part(data_uri: str) -> types.Part:
    """Build a Gemini Part from a data URI image."""
    mime_type, raw_bytes = validate_uploaded_image(data_uri, MAX_REFERENCE_IMAGE_BYTES)
    return types.Part(
        inline_data=types.Blob(mime_type=mime_type, data=raw_bytes)
    )


# ─── FastAPI App ──────────────────────────────────────────────────────────────

app = FastAPI(title="Tyrannus AI Media API")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    "Strict-Transport-Security": "max-age=31536000",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}


@app.middleware("http")
async def add_security_and_cache_headers(request: Request, call_next):
    try:
        response = await call_next(request)
    except Exception as exc:
        # Unbehandelte Fehler als strukturiertes JSON INNERHALB der CORS-Schicht
        # beantworten. Sonst fehlt der CORS-Header, und der Browser meldet nur
        # einen Netzwerkfehler statt des echten Serverfehlers.
        print(f"⚠️  Unhandled error on {request.url.path}: {exc}")
        traceback.print_exc()
        response = JSONResponse(status_code=500, content={"detail": json.dumps({
            "message": "Ein unerwarteter Serverfehler ist aufgetreten.",
            "errorType": "SERVER_ERROR",
            "retryable": True,
        })})
    for name, value in SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    path = request.url.path
    # Dateinamen unter /assets tragen einen Inhalts-Hash → unveraenderlich.
    if path.startswith("/assets/") or path.startswith("/fonts/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif (TEAM_PRIVATE_ARTWORK and path in {"/api/generate-images", "/api/edit-image"}) or path.startswith("/api/team/weekly"):
        response.headers["Cache-Control"] = "private, no-store"
    elif path.startswith("/brand/"):
        response.headers["Cache-Control"] = "public, max-age=86400"
    if CORS_ALLOW_ORIGINS:
        response.headers.setdefault("Timing-Allow-Origin", ", ".join(CORS_ALLOW_ORIGINS))
    return response


# Zuletzt registriert = aeusserste Schicht: auch 500er tragen CORS-Header.
if CORS_ALLOW_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ALLOW_ORIGINS,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Content-Type", "X-Team-Token", "X-History-Token", "X-Demo-Mode"],
        expose_headers=["Server-Timing"],
        max_age=86400,
    )


# Team workspace is additive; feature stays off until migration is provisioned.
from weekly_projects import make_weekly_router
app.include_router(make_weekly_router(lambda: supabase_client, lambda: TEAM_ACCESS_TOKEN, lambda: TEAM_WEEKLY_ENABLED))

# ─── Hintergrund-Buchungen ────────────────────────────────────────────────────
#
# Abschluss-Buchungen (Kredit abrechnen, Provider-Zustand) muessen die Antwort
# an das Team nicht aufhalten. Sie laufen in einem Worker-Thread; die Referenz
# wird gehalten, damit der Task nicht vorzeitig eingesammelt wird.

_background_tasks: set[asyncio.Task] = set()


def schedule_background(func, *args) -> None:
    task = asyncio.get_running_loop().create_task(asyncio.to_thread(func, *args))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def persist_brainstorm(req: "BrainstormRequest", metaphors_data: list) -> tuple[list, str | None]:
    """Projekt + Metaphern speichern. Gibt die Metaphern mit DB-IDs zurueck.

    Die Metaphern gehen in EINEM Insert (frueher drei Roundtrips). IDs werden
    nur ersetzt, wenn das Insert vollstaendig zurueckkommt — sonst keine
    projectId, damit nachgelagertes Bildspeichern nichts falsch zuordnet
    (Lesson 2026-05-12).
    """
    try:
        project_result = supabase_client.table("projects").insert({
            "verse": req.verse,
            "theme": req.theme,
            "user_vision": req.userVision,
            "style_mode": req.styleMode,
        }).execute()
        project_id = project_result.data[0]["id"] if project_result.data else None
        if not project_id:
            return metaphors_data, None

        rows = [{
            "project_id": project_id,
            "title": m.get("title", ""),
            "description": m.get("description", ""),
            "visual_prompt": m.get("visualPrompt", ""),
        } for m in metaphors_data]
        metaphor_result = supabase_client.table("metaphors").insert(rows).execute()
        saved_rows = metaphor_result.data or []
        if len(saved_rows) != len(metaphors_data) or not all(r.get("id") for r in saved_rows):
            raise RuntimeError("Metaphor insert did not return a database id for every row.")
        # Reihenfolge der Rueckgabe ist bei PostgREST nicht zugesichert: Paar
        # fuer Paar pruefen, sonst keine projectId (Lesson 2026-05-12).
        for m, row in zip(metaphors_data, saved_rows):
            if row.get("visual_prompt", "") != m.get("visualPrompt", "") or row.get("title", "") != m.get("title", ""):
                raise RuntimeError("Metaphor insert returned rows in an unexpected order.")
        saved_metaphors = []
        for m, row in zip(metaphors_data, saved_rows):
            saved = dict(m)
            saved["id"] = row["id"]
            saved_metaphors.append(saved)
        print(f"✅ Project {project_id} saved with {len(saved_metaphors)} metaphors.")
        return saved_metaphors, project_id
    except Exception as e:
        print(f"⚠️  Supabase save failed (non-blocking): {e}")
        return metaphors_data, None


# ─── API Endpoints ────────────────────────────────────────────────────────────

@app.post("/api/brainstorm")
async def api_brainstorm(req: BrainstormRequest, _: None = Depends(ensure_team_access)):
    """Generate 3 visual metaphor concepts for a bible verse + theme."""
    ensure_client()

    style_context = {
        "classic": "Filmisch: fotorealistische, atmosphärische Szene wie ein Filmstill mit natürlichem, motiviertem Licht.",
        "modern": "Modernes Foto: fotorealistische Magazinfotografie, klare reduzierte Komposition, Aufmerksamkeit auf Material und Form; nicht zwingend eine heutige Szene.",
        "illustrated": "Illustrativ: eine klare Metapher in einer kohärenten Zeichnung, Druckgrafik oder Malerei; kein Fotolook.",
    }[req.styleMode]
    prompt = f"""
    Entwickle drei verschieden lesbare Bildideen für den Bibelvers "{req.verse}" und das Thema "{req.theme}".
    {style_context}
    """

    if req.userVision and req.userVision.strip():
        prompt += f"""
        ZUSATZ-ANFORDERUNG VOM KUNDEN:
        Der Nutzer hat folgende konkrete visuelle Wünsche/Elemente: "{req.userVision}".
        
        WICHTIG:
        1. Integriere diese Elemente in mindestens 2 der 3 Vorschläge.
        2. Wenn die Wünsche sehr konkret sind, verfeinere sie zu einem professionellen Bild.
        3. Stelle sicher, dass die theologische Bedeutung trotzdem transportiert wird.
        """

    if req.referenceImage:
        prompt += """
        REFERENZBILD VOM KUNDEN:
        Der Nutzer hat ein Referenzbild hochgeladen. Nutze dieses Bild als Inspiration für Stimmung, Komposition oder Stil.
        """

    prompt += """
    Gib ein JSON-Array zurück:
    - id: string (einzigartig)
    - title: string (kurzer, prägnanter Titel auf Deutsch)
    - description: string (Erklärung der Verbindung auf Deutsch)
    - visualPrompt: string (Detaillierte visuelle Beschreibung für den Bildgenerator auf ENGLISCH, ohne Kameraspezifikationen. Der Prompt soll genau der gewählten Bildsprache entsprechen.)
    """

    # Build content parts
    parts = []
    if req.referenceImage:
        parts.append(build_reference_part(req.referenceImage))
    parts.append(types.Part(text=prompt))

    call_started_at = datetime.now(timezone.utc).isoformat()
    timing = ServerTiming()
    try:
        reservation_id = await asyncio.to_thread(reserve_credit_usage, "brainstorm")
        provider_outcome = "uncertain"
        try:
            model_started = time.perf_counter()
            response = await client.aio.models.generate_content(
                model=TEXT_MODEL,
                contents=types.Content(parts=parts),
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_INSTRUCTION_BRAINSTORM,
                    response_mime_type="application/json",
                    response_schema={
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "id": {"type": "STRING"},
                                "title": {"type": "STRING"},
                                "description": {"type": "STRING"},
                                "visualPrompt": {"type": "STRING"},
                            },
                            "required": ["id", "title", "description", "visualPrompt"],
                        },
                    },
                ),
            )
            timing.add("gemini", time.perf_counter() - model_started)
            provider_outcome = "succeeded"
            schedule_background(mark_credit_provider_result, True, call_started_at)
        except Exception as provider_error:
            if is_billing_error(provider_error):
                provider_outcome = "failed"
            raise
        finally:
            schedule_background(finish_credit_usage, reservation_id, provider_outcome)

        text = response.text
        if not text:
            raise HTTPException(status_code=500, detail="Keine Metaphern generiert.")
        
        metaphors_data = json.loads(text)

        # Persist to Supabase if available (in a worker thread: the Supabase
        # client is synchronous and would otherwise block every other request).
        project_id = None
        if supabase_client:
            persist_started = time.perf_counter()
            metaphors_data, project_id = await asyncio.to_thread(
                persist_brainstorm, req, metaphors_data,
            )
            timing.add("persist", time.perf_counter() - persist_started)

        print(f"⏱  brainstorm {timing.header()}")
        return JSONResponse(
            content={"metaphors": metaphors_data, "projectId": project_id},
            headers={"Server-Timing": timing.header()},
        )

    except HTTPException:
        raise
    except Exception as e:
        if is_billing_error(e):
            schedule_background(mark_credit_provider_result, False, call_started_at)
        print(f"⚠️  Brainstorm error: {e}")
        traceback.print_exc()
        raise classify_gemini_error(e)


async def _generate_single_image(
    prompt: str,
    size: Literal["1K", "2K", "4K"],
    aspect_ratio: str,
    style_mode: str,
    reference_part: types.Part | None,
    timing: ServerTiming,
    label: str,
    direct_mode: bool = False,
    reference_purpose: str = "visual",
    gallery_style_id: str | None = None,
    gallery_output: str | None = None,
) -> tuple[str, bytes]:
    """Generate one image and return (mime_type, raw_bytes). Includes timeout and safety checks."""
    full_prompt = ((gallery_artwork_prompt if gallery_output=="editable" else gallery_poster_prompt)(prompt, gallery_style_id, aspect_ratio, reference_purpose if reference_part is not None else None)
                   if gallery_style_id else direct_generation_prompt(prompt, style_mode, aspect_ratio, reference_purpose if reference_part is not None else None)
                   if direct_mode else generation_prompt(prompt, style_mode, aspect_ratio, reference_part is not None))

    parts = []
    if reference_part is not None:
        parts.append(reference_part)
    parts.append(types.Part(text=full_prompt))

    call_started_at = datetime.now(timezone.utc).isoformat()
    reservation_id = await asyncio.to_thread(reserve_credit_usage, "image", size)
    provider_outcome = "uncertain"
    model_started = time.perf_counter()
    try:
        response = await asyncio.wait_for(
            client.aio.models.generate_content(
                model=IMAGE_MODEL,
                contents=types.Content(parts=parts),
                config=types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types.ImageConfig(
                        aspect_ratio=aspect_ratio,
                        image_size=size,
                    ),
                ),
            ),
            timeout=IMAGE_GEN_TIMEOUT_SECONDS,
        )
        provider_outcome = "succeeded"
        schedule_background(mark_credit_provider_result, True, call_started_at)
    except asyncio.TimeoutError:
        raise Exception(f"TIMEOUT: Bildgenerierung für {aspect_ratio} hat nach {IMAGE_GEN_TIMEOUT_SECONDS}s nicht geantwortet.")
    except Exception as exc:
        if is_billing_error(exc):
            provider_outcome = "failed"
            schedule_background(mark_credit_provider_result, False, call_started_at)
        raise
    finally:
        timing.add(f"gemini_{label}", time.perf_counter() - model_started)
        schedule_background(finish_credit_usage, reservation_id, provider_outcome)

    # Check for safety blocks
    check_safety_block(response)

    # Extract generated image from response
    if response.candidates and response.candidates[0].content and response.candidates[0].content.parts:
        for part in response.candidates[0].content.parts:
            if part.inline_data and not getattr(part, "thought", False):
                return (part.inline_data.mime_type or "image/png", part.inline_data.data)

    raise Exception(f"Kein Bild generiert für Format {aspect_ratio}")


def upload_generated_image(mime_type: str, raw_bytes: bytes) -> str:
    """Upload one generated image to the public bucket and return its URL (blocking)."""
    ext = "png" if "png" in mime_type else "jpg"
    storage_path = f"{uuid.uuid4().hex}.{ext}"
    supabase_client.storage.from_(IMAGE_BUCKET).upload(
        path=storage_path,
        file=raw_bytes,
        file_options={"content-type": mime_type, "cache-control": "31536000"},
    )
    print(f"✅ Image uploaded: {storage_path}")
    return supabase_client.storage.from_(IMAGE_BUCKET).get_public_url(storage_path)


async def _generate_and_store(
    req: "GenerateImagesRequest",
    fmt: "FormatRequest",
    reference_part: types.Part | None,
    timing: ServerTiming,
) -> tuple[str | None, str | None]:
    """Erzeugt ein Format und laedt es sofort hoch → (stored_url, data_uri).

    Seit 07.12.2026: Der Upload startet direkt nach dem eigenen Bild, nicht
    erst wenn alle Formate fertig sind, und blockiert den Worker nicht mehr.
    Klappt der Upload, geht nur die URL an den Browser — frueher lag jedes Bild
    zusaetzlich als Base64 in der Antwort (bei 4 Formaten in 2K ~34 MB). Nur
    wenn der Upload scheitert oder Supabase fehlt, kommt die Data-URI zurueck,
    damit das Team das Bild trotzdem hat.
    """
    mime_type, raw_bytes = await _generate_single_image(
        req.metaphorPrompt, req.imageSize, fmt.ratio, req.styleMode,
        reference_part, timing, fmt.key,
        **({"direct_mode": True, "reference_purpose": req.referencePurpose, **({"gallery_style_id": req.galleryStyleId, "gallery_output":req.galleryOutput} if req.galleryStyleId else {})} if req.directMode else {}),
    )
    if supabase_client and not TEAM_PRIVATE_ARTWORK:
        upload_started = time.perf_counter()
        try:
            url = await asyncio.to_thread(upload_generated_image, mime_type, raw_bytes)
            return url, None
        except Exception as e:
            print(f"⚠️  Storage upload failed for {fmt.key}: {e}")
        finally:
            timing.add(f"upload_{fmt.key}", time.perf_counter() - upload_started)
    return None, make_data_uri(mime_type, raw_bytes)


@app.post("/api/generate-images")
async def api_generate_images(req: GenerateImagesRequest, _: None = Depends(ensure_team_access)):
    """Generate images in multiple formats (feed, story, banner, custom)."""
    ensure_client()

    if not req.requests:
        raise HTTPException(status_code=400, detail="Bitte mindestens ein Format auswählen.")
    if req.directMode and len(req.requests) != 1:
        raise structured_error(400, "Direkter Einstieg erzeugt genau ein Bild.", "UPLOAD_INVALID", False)

    if (req.galleryOutput is not None and req.galleryStyleId is None) or (req.galleryStyleId is not None and (not req.directMode or req.galleryStyleId not in GALLERY_STYLES)):
        raise structured_error(400, "Ungültiger Galeriestil.", "UPLOAD_INVALID", False)

    timing = ServerTiming()
    # Referenzbild EINMAL pruefen und dekodieren, nicht je Format.
    reference_part = build_reference_part(req.referenceImage) if req.referenceImage else None

    raw_results = await asyncio.gather(
        *(_generate_and_store(req, fmt, reference_part, timing) for fmt in req.requests),
        return_exceptions=True,
    )

    results = {}
    stored_urls = {}
    errors_by_type = {}  # Track error types for smart error messages
    errors_by_format = {}
    all_failed = True

    for fmt, result in zip(req.requests, raw_results):
        if isinstance(result, Exception):
            error_msg = str(result)
            print(f"⚠️  Image generation failed for {fmt.key}: {error_msg}")

            if isinstance(result, HTTPException):
                classified = result
                detail = classified.detail
                error_detail = json.loads(detail) if isinstance(detail, str) else detail
            else:
                classified = classify_gemini_error(result)
                error_detail = json.loads(classified.detail)
            error_type = error_detail.get("errorType", "UNKNOWN")
            errors_by_type[error_type] = {
                "statusCode": classified.status_code,
                **error_detail,
            }
            errors_by_format[fmt.key] = error_detail

            results[fmt.key] = None
        else:
            stored_url, data_uri = result
            if stored_url:
                stored_urls[fmt.key] = stored_url
            # Der Schluessel bleibt immer erhalten (der Browser zaehlt die
            # Formate daran ab); der Wert ist nur noch ohne gespeicherte URL
            # eine Data-URI.
            results[fmt.key] = data_uri
            all_failed = False

    if all_failed and errors_by_type:
        # Return the most specific/important error
        # A depleted balance must not be collapsed into a generic 500 or a
        # retryable quota message when every requested format failed.
        priority = ["BILLING_REQUIRED", "PERMISSION_DENIED", "CONTENT_BLOCKED", "RATE_LIMITED", "TIMEOUT", "MODEL_UNAVAILABLE", "SERVER_ERROR"]
        print(f"⏱  generate-images (all failed) {timing.header()}")
        for prio_type in priority:
            if prio_type in errors_by_type:
                err = errors_by_type[prio_type]
                raise HTTPException(
                    status_code=err.pop("statusCode", 500),
                    detail=json.dumps(err),
                )
        # Generic fallback
        first_err = next(iter(errors_by_type.values()))
        raise HTTPException(status_code=500, detail=json.dumps(first_err))

    if supabase_client and req.projectId and stored_urls:
        try:
            aspect_ratios = {fmt.key: fmt.ratio for fmt in req.requests}
            save_req = SaveImagesRequest(
                projectId=req.projectId,
                metaphorId=req.metaphorId,
                images=stored_urls,
                aspectRatios=aspect_ratios,
            )
            # Die Referenzen braucht nur die Historie — die Antwort wartet nicht darauf.
            schedule_background(save_image_references_safely, save_req)
        except Exception as e:
            print(f"⚠️  Image reference save failed (non-blocking): {e}")

    header = timing.header()
    print(f"⏱  generate-images {req.imageSize} x{len(req.requests)} {header}")
    return JSONResponse(
        content={"images": results, "storedUrls": stored_urls, "errors": errors_by_format},
        headers={"Server-Timing": header},
    )


@app.post("/api/edit-image")
async def api_edit_image(req: EditImageRequest, _: None = Depends(ensure_team_access)):
    """Edit an existing image using AI."""
    ensure_client()

    try:
        mime_type, raw_bytes = await asyncio.to_thread(load_edit_image_input, req.imageBase64)
    except ValueError as exc:
        raise structured_error(400, "Das Ausgangsbild konnte nicht gelesen werden.", "UPLOAD_INVALID", False) from exc

    parts = [types.Part(inline_data=types.Blob(mime_type=mime_type, data=raw_bytes))]
    if req.referenceImage:
        try:
            parts.append(build_reference_part(req.referenceImage))
        except ValueError as exc:
            raise structured_error(400, "Die Referenz konnte nicht gelesen werden.", "UPLOAD_INVALID", False) from exc
    prompt = (targeted_edit_prompt(req.editInstruction, req.editMode or "artwork", req.aspectRatio,
                                   req.referencePurpose if req.referenceImage else None)
              if req.editMode or req.referenceImage else edit_prompt(req.editInstruction, req.styleMode, req.aspectRatio))
    parts.append(types.Part(text=prompt))

    call_started_at = datetime.now(timezone.utc).isoformat()
    reservation_id = await asyncio.to_thread(reserve_credit_usage, "edit", req.imageSize)
    provider_outcome = "uncertain"
    try:
        response = await asyncio.wait_for(
            client.aio.models.generate_content(
                model=IMAGE_MODEL,
                contents=types.Content(parts=parts),
                config=types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types.ImageConfig(aspect_ratio=req.aspectRatio, image_size=req.imageSize),
                ),
            ),
            timeout=IMAGE_GEN_TIMEOUT_SECONDS,
        )
        provider_outcome = "succeeded"
        schedule_background(mark_credit_provider_result, True, call_started_at)

        # Check for safety blocks
        check_safety_block(response)

        for part in response.candidates[0].content.parts:
            if part.inline_data and not getattr(part, "thought", False):
                data_uri = make_data_uri(
                    part.inline_data.mime_type or "image/png",
                    part.inline_data.data,
                )
                return JSONResponse(content={"image": data_uri})

        raise HTTPException(status_code=500, detail=json.dumps({
            "message": "Bearbeitung fehlgeschlagen — kein Bild in Antwort.",
            "errorType": "UNKNOWN",
            "retryable": True,
        }))

    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=json.dumps({
            "message": "Die Bildbearbeitung hat zu lange gedauert. Bitte versuche es erneut.",
            "errorType": "TIMEOUT",
            "retryable": True,
        }))
    except HTTPException:
        raise
    except Exception as e:
        if is_billing_error(e):
            provider_outcome = "failed"
            schedule_background(mark_credit_provider_result, False, call_started_at)
        print(f"⚠️  Edit error: {e}")
        traceback.print_exc()
        raise classify_gemini_error(e)
    finally:
        schedule_background(finish_credit_usage, reservation_id, provider_outcome)


# ─── API: Save Image References (after client confirms) ────────────────────

class SaveImagesRequest(BaseModel):
    projectId: str
    metaphorId: str | None = None
    images: dict[str, str]  # { "feed": "public_url", ... }
    aspectRatios: dict[str, str] = Field(default_factory=dict)


def validate_save_image_reference_request(req: SaveImagesRequest) -> None:
    uuid.UUID(req.projectId)
    if req.metaphorId:
        uuid.UUID(req.metaphorId)

    for fmt_key, public_url in req.images.items():
        if not public_url:
            continue
        validate_storage_public_url(public_url)
        if req.aspectRatios.get(fmt_key, "1:1") not in {"1:1", "3:4", "4:3", "4:5", "9:16", "16:9"}:
            raise ValueError("Unsupported aspect ratio.")


def save_image_references_safely(req: "SaveImagesRequest") -> None:
    try:
        save_image_references(req)
    except Exception as e:
        print(f"⚠️  Image reference save failed (non-blocking): {e}")


def save_image_references(req: SaveImagesRequest) -> None:
    validate_save_image_reference_request(req)

    rows = [{
        "project_id": req.projectId,
        "metaphor_id": req.metaphorId,
        "format_key": fmt_key,
        "aspect_ratio": req.aspectRatios.get(fmt_key, "1:1"),
        "storage_path": public_url.split("/")[-1],
        "public_url": public_url,
    } for fmt_key, public_url in req.images.items() if public_url]
    if rows:
        supabase_client.table("generated_images").insert(rows).execute()


@app.post("/api/save-images")
def api_save_images(req: SaveImagesRequest, _: None = Depends(ensure_history_admin)):
    """Admin-only compatibility endpoint for saving image references."""
    if not supabase_client:
        return JSONResponse(content={"saved": False, "reason": "Persistence disabled"})

    try:
        save_image_references(req)
        return JSONResponse(content={"saved": True})
    except Exception as e:
        print(f"⚠️  Save images failed: {e}")
        return JSONResponse(content={"saved": False, "reason": str(e)})


# ─── API: Image Download ────────────────────────────────────────────

@app.get("/api/download-image")
def api_download_image(url: str, filename: str = "tyrannus-media.png"):
    """
    Serve a generated image as a real same-origin attachment.

    iOS/iPadOS browsers do not reliably download large data: URLs created by
    JavaScript. A normal HTTPS response with Content-Disposition works across
    Safari, Chrome on iOS, and desktop browsers.
    """
    try:
        mime_type, raw_bytes = load_storage_image(url, MAX_DOWNLOAD_IMAGE_BYTES)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Ungültige Bildadresse.") from exc

    download_name = safe_download_filename(filename, mime_type)
    return Response(
        content=raw_bytes,
        media_type=mime_type,
        headers={
            "Content-Disposition": f'attachment; filename="{download_name}"',
            "Content-Length": str(len(raw_bytes)),
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.post("/api/download-embedded-image")
async def api_download_embedded_image(
    request: Request,
    filename: str = "tyrannus-media.png",
):
    """Turn a generated data URI into a normal attachment without browser-side blobs."""
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_DOWNLOAD_FORM_BYTES:
            raise HTTPException(status_code=413, detail="Das Bild ist zu groß.")
        body.extend(chunk)

    prefix = b"image_data="
    if not body.startswith(prefix):
        raise HTTPException(status_code=400, detail="Ungültige Bilddaten.")

    try:
        image_data = bytes(body[len(prefix):]).rstrip(b"\r\n").decode("ascii")
        mime_type, raw_bytes = validate_uploaded_image(
            image_data,
            MAX_DOWNLOAD_IMAGE_BYTES,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Ungültige Bilddaten.") from exc

    download_name = safe_download_filename(filename, mime_type)
    return Response(
        content=raw_bytes,
        media_type=mime_type,
        headers={
            "Content-Disposition": f'attachment; filename="{download_name}"',
            "Content-Length": str(len(raw_bytes)),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


# ─── API: Project History ────────────────────────────────────────────

@app.get("/api/projects")
def api_list_projects(_: None = Depends(ensure_history_admin)):
    """List all projects, newest first."""
    if not supabase_client:
        return JSONResponse(content=[])

    try:
        result = supabase_client.table("projects") \
            .select("id, verse, theme, style_mode, created_at") \
            .order("created_at", desc=True) \
            .limit(50) \
            .execute()
        return JSONResponse(content=result.data or [])
    except Exception as e:
        print(f"⚠️  List projects failed: {e}")
        return JSONResponse(content=[])


class HistoryImageRequest(BaseModel):
    projectId: uuid.UUID
    imageId: uuid.UUID


@app.post("/api/history-image")
def api_history_image(req: HistoryImageRequest, _: None = Depends(ensure_history_admin)):
    """Read an original by existing admin-authorized DB relation, never by URL.

    Put identifiers in the body so standard access logs contain only a static
    path. Don't log storage errors, provider messages or object keys here.
    """
    if not LEGACY_PRIVATE_STORAGE:
        raise HTTPException(404, "Geschützter Abruf ist nicht eingerichtet.")
    if not supabase_client:
        raise HTTPException(503, "Bildablage ist nicht verfügbar.")
    try:
        rows = (supabase_client.table("generated_images").select("storage_path")
                .eq("id",str(req.imageId)).eq("project_id",str(req.projectId)).limit(1).execute().data)
        key = rows[0].get("storage_path") if rows else None
        if not isinstance(key,str) or not SAFE_LEGACY_STORAGE_OBJECT.fullmatch(key):
            raise HTTPException(404, "Kein Bild in diesem Projekt.")
        image = supabase_client.storage.from_(IMAGE_BUCKET).download(key)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Das archivierte Bild konnte nicht geladen werden.") from None
    if not image or len(image) > MAX_DOWNLOAD_IMAGE_BYTES:
        raise HTTPException(415, "Bilddatei ist nicht verfügbar oder zu groß.")
    if image.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif image.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif image[:4] == b"RIFF" and image[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raise HTTPException(415, "Nicht unterstütztes Bildformat in der Ablage.")
    return Response(content=image,media_type=mime,headers={
        "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
    })


@app.get("/api/projects/{project_id}")
def api_get_project(project_id: str, _: None = Depends(ensure_history_admin)):
    """Get a single project with its metaphors and images."""
    if not supabase_client:
        raise HTTPException(status_code=503, detail="Persistence disabled")

    try:
        # Get project
        project = supabase_client.table("projects") \
            .select("*") \
            .eq("id", project_id) \
            .single() \
            .execute()

        # Get metaphors
        metaphors = supabase_client.table("metaphors") \
            .select("*") \
            .eq("project_id", project_id) \
            .execute()

        # Get images
        images = supabase_client.table("generated_images") \
            .select("*") \
            .eq("project_id", project_id) \
            .execute()

        return JSONResponse(content={
            "project": project.data,
            "metaphors": metaphors.data or [],
            "images": ([{k: row[k] for k in ("id","format_key","aspect_ratio") if k in row}
                        for row in (images.data or [])] if LEGACY_PRIVATE_STORAGE else images.data or []),
            "imageAccess": "admin" if LEGACY_PRIVATE_STORAGE else "legacy-url",
        },headers={"Cache-Control":"private, no-store"})
    except Exception:
        print("Legacy project lookup failed.")
        raise HTTPException(status_code=404, detail="Projekt nicht gefunden.")


@app.delete("/api/projects/{project_id}")
def api_delete_project(project_id: str, _: None = Depends(ensure_history_admin)):
    """Delete a project and all related data (CASCADE handles metaphors + images)."""
    if not supabase_client:
        raise HTTPException(status_code=503, detail="Persistence disabled")

    try:
        # Delete images from storage first
        images = supabase_client.table("generated_images") \
            .select("storage_path") \
            .eq("project_id", project_id) \
            .execute()

        if images.data:
            paths = [img["storage_path"] for img in images.data if img.get("storage_path")]
            if paths:
                try:
                    supabase_client.storage.from_(IMAGE_BUCKET).remove(paths)
                except Exception as e:
                    print(f"⚠️  Storage cleanup failed: {e}")

        # Delete project (CASCADE deletes metaphors + images)
        supabase_client.table("projects").delete().eq("id", project_id).execute()
        return JSONResponse(content={"deleted": True})
    except Exception as e:
        print(f"⚠️  Delete project failed: {e}")
        raise HTTPException(status_code=500, detail="Löschen fehlgeschlagen.")


@app.get("/api/health")
async def health():
    """Health check for Render."""
    return {
        "status": "ok",
        "service": "Tyrannus AI Media",
        "api_configured": client is not None,
        "persistence_enabled": supabase_client is not None,
        "history_auth_configured": bool(HISTORY_ADMIN_TOKEN),
        # Der Browser zeigt das Zugangstor nur, wenn der Server ein Wort verlangt.
        "team_access_required": bool(TEAM_ACCESS_TOKEN),
        "weekly_projects": bool(TEAM_WEEKLY_ENABLED and TEAM_ACCESS_TOKEN and supabase_client),
        # Bezieht sich ausschliesslich auf den SERVERSEITIGEN Renderer. Die
        # Bewegtbild-Funktion selbst laeuft seit 01.08.2026 im Browser und ist
        # von diesem Flag unabhaengig — die UI fragt dafuer WebCodecs ab, nicht
        # diesen Endpunkt.
        "server_motion_available": motion_available(),
    }


@app.get("/api/access/check")
def api_access_check(_: None = Depends(ensure_team_access)):
    """Prueft das Zugangswort, ohne etwas Kostenpflichtiges auszuloesen."""
    return {"ok": True, "required": bool(TEAM_ACCESS_TOKEN)}


@app.get("/api/credit-status")
def api_credit_status():
    """Return an estimate, never a claim about the provider's live balance."""
    return get_credit_estimate()


@app.get("/api/admin/credit-estimate")
def api_admin_credit_estimate(_: None = Depends(ensure_history_admin)):
    status = get_credit_estimate(expose_amounts=True)
    config = None
    if supabase_client:
        try:
            result = supabase_client.table("credit_estimate_config").select("*").eq("id", True).limit(1).execute()
            config = result.data[0] if result.data else None
        except Exception as exc:
            print(f"⚠️  Credit config unavailable: {exc}")
    return {"status": status, "config": config}


@app.put("/api/admin/credit-estimate")
def api_update_credit_estimate(
    req: CreditEstimateConfig,
    _: None = Depends(ensure_history_admin),
):
    if not supabase_client:
        raise structured_error(503, "Reserve kann ohne Supabase nicht gespeichert werden.", "SERVER_ERROR", False)
    global credit_estimate_uncertain, credit_estimate_confirmed_this_process
    try:
        supabase_client.rpc("confirm_credit_estimate", {
            "p_confirmed_balance_usd": req.confirmedBalanceUsd,
            "p_warning_threshold_usd": req.warningThresholdUsd,
            "p_brainstorm_allowance_usd": req.brainstormAllowanceUsd,
            "p_image_1k_allowance_usd": req.image1kAllowanceUsd,
            "p_image_2k_allowance_usd": req.image2kAllowanceUsd,
            "p_image_4k_allowance_usd": req.image4kAllowanceUsd,
            "p_edit_allowance_usd": req.editAllowanceUsd,
            "p_stale_after_hours": req.staleAfterHours,
        }).execute()
        credit_estimate_uncertain = False
        credit_estimate_confirmed_this_process = True
    except Exception as exc:
        print(f"⚠️  Credit config save failed: {exc}")
        if "credit_calls_in_flight" in str(exc):
            raise structured_error(409, "Es laufen noch KI-Anfragen. Bitte warte auf deren Abschluss und bestätige den Stand danach erneut.", "SERVER_ERROR", True)
        raise structured_error(503, "Reserve-Konfiguration konnte nicht gespeichert werden. Ist die Migration eingespielt?", "SERVER_ERROR", False)
    return {"saved": True, "status": get_credit_estimate(expose_amounts=True)}


# ─── API: Motion (Flyer → Bewegtbild, Stufe „Ambient") ───────────────────
#
# Bewusst als Job und nicht als synchroner Request: das Rendern dauert auf
# Render Free (0,1 CPU) deutlich laenger als ein Browser-Request warten sollte,
# und die generative Stufe „Cinematic" braucht spaeter ohnehin Minuten. Der
# Client legt einen Job an und pollt.
#
# Jobs liegen im Prozessspeicher, nicht in der Datenbank. Das ist fuer v1
# bewusst so: die Instanz ist ein einzelner Prozess, Jobs leben Minuten, und ein
# Neustart darf sie verlieren. Sobald mehr als eine Instanz laeuft oder Veo
# dazukommt, muss der Zustand nach Supabase — dann zaehlt der Job auch Geld,
# und ein verlorener Job kostet echtes Budget.

class MotionJobRequest(BaseModel):
    image: str = Field(..., description="Flyer als Base64-Data-URI")
    presets: list[str] = Field(default_factory=lambda: list(motion_render.DEFAULT_PRESETS))
    formats: list[str] = Field(default_factory=lambda: list(motion_render.ALL_FORMATS))
    duration: float = motion_render.DEFAULT_DURATION
    shortEdge: int = motion_render.DEFAULT_SHORT_EDGE
    bannerOffset: float = 0.5


MAX_MOTION_UPLOAD_BYTES = 12 * 1024 * 1024
# Base64 blaeht um ~4/3 auf, dazu etwas Luft fuer den JSON-Rahmen.
MOTION_MAX_BODY_BYTES = int(MAX_MOTION_UPLOAD_BYTES * 4 / 3) + 64 * 1024
MOTION_JOB_TTL_SECONDS = int(os.environ.get("MOTION_JOB_TTL", "1800"))
# Gleichzeitig wartend oder laufend. Bei Semaphore(1) heisst „6" schon: der
# sechste steht hinter fuenf seriellen Renders.
MOTION_MAX_ACTIVE_JOBS = int(os.environ.get("MOTION_MAX_ACTIVE_JOBS", "3"))
# Insgesamt gehaltene Jobs inklusive fertiger. Ohne dieses Limit waere die Zahl
# der Verzeichnisse mit fertigen MP4s bis zur TTL nach oben offen.
MOTION_MAX_RETAINED_JOBS = int(os.environ.get("MOTION_MAX_RETAINED_JOBS", "24"))

_motion_jobs: dict[str, dict] = {}
# Genau EIN Renderprozess gleichzeitig. Zwei parallele ffmpeg-Laeufe reissen die
# 512 MB der Free-Instanz, und bei 0,1 CPU macht Parallelitaet ohnehin nichts
# schneller — sie macht nur beide Jobs langsam.
_motion_semaphore = asyncio.Semaphore(1)


# Notbremse. Auf Render Free (0,1 CPU) ueberlebt die Instanz das Rendern nicht:
# gemessen am 01.08.2026 mit dem kleinstmoeglichen Auftrag (480p, 3 s, ein
# Preset, ein Format) — nach ~25 s Laufzeit antwortete die Instanz mit 502, kam
# danach neu hoch und meldete den Job mit 404, weil der In-Memory-Store leer
# war. Es ist also kein „langsam", sondern ein Prozess-Neustart: ffmpeg hungert
# den einzigen Worker aus, die Plattform haelt den Dienst fuer tot und startet
# ihn neu. Wer im Team auf „Bewegtbild erzeugen" klickt, legt damit die ganze
# App fuer rund eine Minute lahm.
#
# Deshalb in Produktion aus (render.yaml setzt MOTION_ENABLED=0), lokal an.
# Wieder einschalten, sobald das Rendern nicht mehr auf dieser Instanz laeuft.
MOTION_ENABLED = os.environ.get("MOTION_ENABLED", "1") != "0"


def motion_available() -> bool:
    if not MOTION_ENABLED:
        return False
    try:
        motion_render.ffmpeg_bin()
        motion_render.ffprobe_bin()
        return True
    except motion_render.MotionError:
        return False


def _motion_discard(job_id: str) -> None:
    """Job samt Verzeichnis entfernen. Muss auf JEDEM Endzustand laufen, sonst
    bleiben Quelldatei (bis 12 MB) und Zwischenbilder auf der Platte liegen."""
    job = _motion_jobs.pop(job_id, None)
    if job:
        shutil.rmtree(job["dir"], ignore_errors=True)


def _motion_cleanup_expired() -> None:
    """
    Abgelaufene Jobs samt Dateien entfernen — die Instanz hat keinen Platz fuer
    Videos, die niemand mehr abholt.

    Laufende und wartende Jobs sind ausgenommen. Die TTL zaehlt ab
    FERTIGSTELLUNG, nicht ab Anlage: bei 0,1 CPU und seriellem Rendern kann ein
    Job laenger in der Warteschlange stehen als die TTL lang ist. Wuerde hier
    nach `created_at` aufgeraeumt, risse man einem laufenden Job das
    Arbeitsverzeichnis unter den Fuessen weg — ffmpeg liefe weiter und
    verbrauchte die einzige CPU, der Client bekaeme ab da 404.
    """
    now = time.time()
    for job_id, job in list(_motion_jobs.items()):
        if job["status"] in ("queued", "running"):
            continue
        finished_at = job.get("finished_at") or job["created_at"]
        if now - finished_at < MOTION_JOB_TTL_SECONDS:
            continue
        _motion_discard(job_id)


def _motion_public_job(job: dict) -> dict:
    return {
        "jobId": job["id"],
        "status": job["status"],
        "progress": job["progress"],
        "presets": job["presets"],
        "results": job["results"],
        "error": job["error"],
    }


async def _motion_run(
    job_id: str,
    src_path: Path,
    req: "motion_render.RenderRequest",
    src_info: "motion_render.SourceInfo",
) -> None:
    job = _motion_jobs[job_id]
    async with _motion_semaphore:
        # Der Job kann waehrend der Wartezeit abgelaufen und aufgeraeumt worden
        # sein. Dann gibt es kein Verzeichnis mehr, in das gerendert werden
        # koennte — hier abbrechen statt ins Leere schreiben.
        if _motion_jobs.get(job_id) is not job:
            return
        job["status"] = "running"

        def progress(index: int, total: int, fmt: str) -> None:
            job["progress"] = {
                "done": index,
                "total": total,
                "current": motion_render.FORMAT_LABEL.get(fmt, fmt),
            }

        try:
            # ffmpeg blockiert; ohne den Thread steht der Event-Loop und die
            # Statusabfrage des Clients bekommt keine Antwort mehr.
            clips = await asyncio.to_thread(
                functools.partial(
                    motion_render.render_all,
                    src_path, Path(job["dir"]), req,
                    measure=False, on_progress=progress, src=src_info,
                )
            )
        except motion_render.MotionError as exc:
            _motion_fail(job, exc.message)
            print(f"⚠️  Motion job {job_id} failed: {exc.message} | {exc.detail}")
            return
        except Exception as exc:  # noqa: BLE001
            _motion_fail(job, "Beim Rendern ist ein unerwarteter Fehler aufgetreten.")
            print(f"⚠️  Motion job {job_id} crashed: {exc}")
            traceback.print_exc()
            return

        results = []
        for clip in clips:
            entry = {
                "format": clip.fmt,
                "label": motion_render.FORMAT_LABEL[clip.fmt],
                "width": clip.width,
                "height": clip.height,
                "duration": clip.duration,
                "seconds": round(clip.seconds_spent, 1),
                "url": f"/api/motion/jobs/{job_id}/video?format={clip.fmt}",
                "publicUrl": None,
            }
            if supabase_client:
                # Der Supabase-Client ist synchron; der Upload ist ein
                # blockierender HTTP-Call. Ohne den Thread stuende der
                # Event-Loop fuer bis zu drei Videos nacheinander still — genau
                # der Grund, aus dem schon das Rendern ausgelagert ist. Die
                # Statusabfrage des Clients bekaeme so lange keine Antwort.
                entry["publicUrl"] = await asyncio.to_thread(
                    _motion_upload, clip, job_id,
                )
            results.append(entry)

        job["results"] = results
        job["progress"] = {"done": len(clips), "total": len(clips), "current": None}
        job["status"] = "done"
        job["finished_at"] = time.time()
        src_path.unlink(missing_ok=True)


def _motion_fail(job: dict, message: str) -> None:
    """
    Job als gescheitert markieren und die Zwischenstaende wegraeumen.

    Ohne das Aufraeumen bleibt bei jedem Fehlschlag die Quelldatei (bis 12 MB)
    plus alle Zwischenbilder liegen, bis die TTL greift — auf einer Instanz mit
    fluechtiger, kleiner Platte summiert sich das schnell.
    """
    job["status"] = "failed"
    job["error"] = message
    job["finished_at"] = time.time()
    for leftover in Path(job["dir"]).glob("*"):
        if leftover.is_file():
            leftover.unlink(missing_ok=True)


def _motion_upload(clip, job_id: str) -> str | None:
    """Nach Supabase hochladen, wenn ein Bucket konfiguriert ist. Fehler sind
    nicht fatal — das Video ist ueber den Job-Endpunkt ohnehin erreichbar."""
    try:
        path = f"{job_id}_{clip.fmt}.mp4"
        supabase_client.storage.from_(MOTION_BUCKET).upload(
            path=path,
            file=clip.path.read_bytes(),
            file_options={"content-type": "video/mp4", "upsert": "true"},
        )
        return supabase_client.storage.from_(MOTION_BUCKET).get_public_url(path)
    except Exception as e:  # noqa: BLE001
        print(f"⚠️  Motion upload failed for {clip.fmt}: {e}")
        return None


@app.post("/api/motion/jobs")
async def api_motion_create_job(request: Request):
    """Legt einen Renderjob an und gibt sofort die Job-ID zurueck."""
    if not motion_available():
        raise structured_error(
            503,
            "Die Bewegtbild-Funktion ist auf diesem Server gerade nicht "
            "verfügbar. Das Rendern läuft noch nicht auf dieser Instanz.",
            "MOTION_UNAVAILABLE",
            False,
        )

    # Der Demo-Modus darf keine Rechenzeit verbrauchen. Der Header ist
    # kooperativ — die echte Bremse sind MOTION_MAX_ACTIVE_JOBS und das
    # Ein-Prozess-Limit darunter.
    if request.headers.get("X-Demo-Mode") == "1":
        raise structured_error(
            403,
            "Im Demo-Modus werden keine Videos gerendert.",
            "DEMO_MODE",
            False,
        )

    # Gegendruck VOR dem Einlesen des Bodys.
    #
    # Ein Flyer als Base64 ist ~16 MB Rohbody; kommt der Request erst durch die
    # Modellvalidierung, liegen Rohbody, geparster String und dekodierte Bytes
    # gleichzeitig im Speicher — rund 45 MB pro Request. Auf einer 512-MB-Instanz
    # reichen zehn gleichzeitige Uploads fuer den OOM-Kill des einzigen Workers,
    # samt aller laufenden Jobs. Deshalb zuerst Content-Length und Auslastung
    # pruefen und erst danach ueberhaupt lesen.
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MOTION_MAX_BODY_BYTES:
        raise structured_error(
            413,
            "Der Flyer ist zu groß. Bitte maximal 12 MB hochladen.",
            "UPLOAD_TOO_LARGE",
            False,
        )

    _motion_cleanup_expired()
    active = sum(1 for j in _motion_jobs.values() if j["status"] in ("queued", "running"))
    if active >= MOTION_MAX_ACTIVE_JOBS:
        raise structured_error(
            429,
            "Gerade laufen zu viele Renderjobs. Bitte versuch es in ein paar "
            "Minuten noch einmal.",
            "MOTION_BUSY",
            True,
        )
    if len(_motion_jobs) >= MOTION_MAX_RETAINED_JOBS:
        raise structured_error(
            429,
            "Es liegen zu viele fertige Videos auf dem Server. Bitte versuch es "
            "in ein paar Minuten noch einmal.",
            "MOTION_BUSY",
            True,
        )

    raw_body = await request.body()
    if len(raw_body) > MOTION_MAX_BODY_BYTES:
        raise structured_error(
            413,
            "Der Flyer ist zu groß. Bitte maximal 12 MB hochladen.",
            "UPLOAD_TOO_LARGE",
            False,
        )
    try:
        req = MotionJobRequest.model_validate_json(raw_body)
    except Exception as exc:  # noqa: BLE001
        raise structured_error(
            400, "Die Anfrage konnte nicht gelesen werden.", "MOTION_INVALID", False,
        ) from exc

    mime_type, raw_bytes = validate_uploaded_image(req.image, MAX_MOTION_UPLOAD_BYTES)

    try:
        render_req = motion_render.RenderRequest(
            presets=tuple(req.presets),
            formats=tuple(req.formats),
            duration=req.duration,
            short_edge=req.shortEdge,
            banner_offset=req.bannerOffset,
        ).validated()
    except motion_render.MotionError as exc:
        raise structured_error(400, exc.message, "MOTION_INVALID", False)

    job_id = str(uuid.uuid4())
    job_dir = Path(tempfile.mkdtemp(prefix=f"motion-{job_id[:8]}-"))
    suffix = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime_type]
    src_path = job_dir / f"source{suffix}"
    src_path.write_bytes(raw_bytes)

    # Quelle sofort pruefen, damit ein abgeschnittenes JPEG als klarer Fehler
    # zurueckkommt und nicht erst nach Minuten im Job auftaucht. Das Ergebnis
    # wird an den Job durchgereicht — die Pruefung dekodiert das Bild komplett,
    # und ein zweiter Durchlauf im Renderer wuerde diese Kosten auf 0,1 CPU
    # ohne Gegenwert verdoppeln.
    try:
        src_info = await asyncio.to_thread(motion_render.probe_source, src_path)
    except motion_render.MotionError as exc:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise structured_error(400, exc.message, "MOTION_SOURCE_INVALID", False) from exc

    job = {
        "id": job_id,
        "dir": str(job_dir),
        "status": "queued",
        "progress": {"done": 0, "total": len(render_req.formats), "current": None},
        "presets": list(render_req.presets),
        "results": [],
        "error": None,
        "created_at": time.time(),
        "finished_at": None,
        "task": None,
    }
    _motion_jobs[job_id] = job

    # Referenz festhalten: der Event-Loop haelt Tasks nur schwach, ein sonst
    # unreferenzierter Task kann mitten im Lauf vom GC eingesammelt werden. Der
    # Job haengt dann fuer immer auf „queued" und der Client pollt ins Leere.
    # `_motion_public_job` waehlt die Felder explizit aus, das Task-Objekt
    # landet also nicht in der Antwort.
    job["task"] = asyncio.create_task(
        _motion_run(job_id, src_path, render_req, src_info)
    )
    return JSONResponse(content=_motion_public_job(job), status_code=202)


@app.get("/api/motion/jobs/{job_id}")
async def api_motion_job_status(job_id: str):
    # Auch hier aufraeumen: wuerde nur der POST-Handler putzen, gaebe eine
    # ruhige Woche ohne neuen Job den Platz nie wieder frei — und genau so
    # wird das Werkzeug benutzt, naemlich einmal pro Woche.
    _motion_cleanup_expired()

    job = _motion_jobs.get(job_id)
    if not job:
        raise structured_error(
            404,
            "Dieser Renderauftrag ist nicht mehr verfügbar. Bitte erzeuge das "
            "Bewegtbild neu.",
            "MOTION_JOB_GONE",
            False,
        )
    return JSONResponse(content=_motion_public_job(job))


@app.get("/api/motion/jobs/{job_id}/video")
async def api_motion_video(
    job_id: str,
    format: str = Query(..., alias="format"),
    download: int = 0,
):
    """
    Liefert ein fertiges Video aus. `download=1` erzwingt den Download.

    Content-Disposition mit explizitem Dateinamen ist auf iPhone/iPad Pflicht —
    ohne ihn landet die Datei ohne Endung im Downloads-Ordner und laesst sich
    nicht oeffnen (gleiche Fallstricke wie bei den Bild-Downloads, PR #2/#3).
    """
    job = _motion_jobs.get(job_id)
    if not job:
        raise structured_error(
            404,
            "Dieser Renderauftrag ist nicht mehr verfügbar. Bitte erzeuge das "
            "Bewegtbild neu.",
            "MOTION_JOB_GONE",
            False,
        )
    # Gegen die Enum pruefen, BEVOR der Wert in einen Pfad geht.
    if format not in motion_render.ALL_FORMATS:
        raise structured_error(400, "Unbekanntes Format.", "MOTION_INVALID", False)

    path = Path(job["dir"]) / f"{format}.mp4"
    if not path.is_file():
        raise structured_error(
            404, "Dieses Video ist noch nicht fertig.", "MOTION_PENDING", True,
        )

    headers = {}
    if download:
        filename = safe_download_filename(f"tyrannus-{format}.mp4", "video/mp4")
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return FileResponse(str(path), media_type="video/mp4", headers=headers)


@app.get("/api/motion/bench")
async def api_motion_bench(_: None = Depends(ensure_history_admin)):
    """
    Misst die reine Renderzeit auf DIESER Instanz.

    Der Grund fuer diesen Endpunkt: lokal auf einem M-Serie-Mac rechnet ffmpeg
    mit ~235 % CPU, Render Free hat 0,1 CPU. Wie gross der Faktor wirklich ist,
    laesst sich nicht schaetzen — nur messen. Von dieser Zahl haengt ab, ob
    720p reicht oder ob der Plan gewechselt werden muss.
    """
    if not motion_available():
        raise structured_error(503, "ffmpeg ist nicht verfügbar.", "MOTION_UNAVAILABLE", False)

    results = []
    with tempfile.TemporaryDirectory(prefix="motion-bench-") as raw_tmp:
        tmp = Path(raw_tmp)
        src = tmp / "bench.png"
        # Synthetische 1080x1350-Quelle — unabhaengig von hochgeladenen Dateien.
        await asyncio.to_thread(motion_render._run, [
            motion_render.ffmpeg_bin(), "-y", "-v", "error",
            "-f", "lavfi", "-i", "testsrc2=s=1080x1350",
            "-frames:v", "1", str(src),
        ])

        for short_edge in (720, 1080):
            req = motion_render.RenderRequest(
                presets=("atem", "licht"), formats=("feed",),
                duration=6, short_edge=short_edge,
            )
            started = time.monotonic()
            async with _motion_semaphore:
                clips = await asyncio.to_thread(
                    functools.partial(
                        motion_render.render_all, src, tmp, req, measure=False,
                    )
                )
            results.append({
                "shortEdge": short_edge,
                "size": f"{clips[0].width}x{clips[0].height}",
                "seconds": round(time.monotonic() - started, 1),
                "bytes": clips[0].path.stat().st_size,
            })
            clips[0].path.unlink(missing_ok=True)

    return {"ffmpeg": motion_render.ffmpeg_bin(), "runs": results}


# ─── Static File Serving (Production) ────────────────────────────────────

DIST_DIR = Path(__file__).parent / "dist"

if DIST_DIR.exists():
    # Serve built assets (JS, CSS, images)
    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_frontend(full_path: str, request: Request):
        """Serve the React SPA. Falls back to index.html for client-side routing."""
        if FRONTEND_URL and not full_path.startswith("api/"):
            # Alte Lesezeichen auf die schnelle, statische Adresse umleiten.
            target = FRONTEND_URL + "/" + full_path
            if request.url.query:
                target += "?" + request.url.query
            return RedirectResponse(target, status_code=302)
        file_path = DIST_DIR / full_path
        if file_path.is_file() and ".." not in full_path:
            media_type, _ = mimetypes.guess_type(str(file_path))
            return FileResponse(str(file_path), media_type=media_type)
        return FileResponse(str(DIST_DIR / "index.html"))
