"""Shared team snapshots, intentionally separate from admin-owned legacy history."""
from __future__ import annotations

import hashlib
import hmac
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

TABLE = "team_weekly_projects"
BUCKET = "team-weekly-images"
FORMATS = {"feed", "story", "banner", "custom"}
MAX_ASSET = 16 * 1024 * 1024
MIMES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
ASSET_KEY = re.compile(r"^[0-9a-f]{64}\.(?:png|jpg|webp)$")
PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


class WorkSave(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectedRevision: int = Field(ge=0, le=2_147_483_646)
    verse: str = Field(max_length=280)
    theme: str = Field(max_length=240)
    vision: str = Field(default="", max_length=4000)
    style: Literal["classic", "modern", "illustrated"] = "classic"
    motif: dict | None = None
    flyer: dict | None = None
    images: dict[str, str] = Field(default_factory=dict, max_length=4)


def week_windows(now: datetime | None = None) -> tuple[str, str]:
    berlin = ZoneInfo("Europe/Berlin")
    date = (now or datetime.now(timezone.utc)).astimezone(berlin).date()
    current = date - timedelta(days=date.weekday())
    return current.isoformat(), (current - timedelta(days=7)).isoformat()


def image_matches(data: bytes, kind: str) -> bool:
    return {"image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg": data.startswith(b"\xff\xd8\xff"),
            "image/webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP"}[kind]


def metadata_is_small(value: dict | None) -> bool:
    if value is None:
        return True
    return len(value) <= 35 and all(isinstance(k, str) and len(k) <= 40 and
                                  (v is None or isinstance(v, (bool, float, int)) or (isinstance(v, str) and len(v) <= 4000))
                                  for k, v in value.items())


def make_weekly_router(db, token, enabled):
    router = APIRouter(prefix="/api/team/weekly")

    async def require_team(x_team_token: str | None = Header(default=None, alias="X-Team-Token")):
        expected = token()
        if not enabled() or not expected or not db():
            raise HTTPException(503, "Wochenverlauf ist nicht eingerichtet.")
        if not x_team_token or not hmac.compare_digest(x_team_token.encode(), expected.encode()):
            import asyncio
            await asyncio.sleep(.8)
            raise HTTPException(401, "Zugangswort fehlt oder stimmt nicht.")

    def row(project_id: UUID):
        result = db().table(TABLE).select("*").eq("id", str(project_id)).limit(1).execute().data
        if not result:
            raise HTTPException(404, "Projekt ist nicht im Wochenverlauf.")
        return result[0]

    @router.get("", dependencies=[Depends(require_team)])
    def list_projects():
        current, previous = week_windows()
        projects = db().table(TABLE).select("id,week_start,verse,theme,flyer,revision,updated_at,image_assets").gte("week_start", previous).lte("week_start", current).order("updated_at", desc=True).limit(100).execute().data
        for project in projects:
            flyer = project.pop("flyer", None) or {}
            project["title"] = flyer.get("title") or project.get("theme")
            project["eventDate"] = flyer.get("date")
            project["hasImage"] = bool(project.pop("image_assets", None))
        return JSONResponse({"thisWeek": current, "lastWeek": previous, "projects": projects}, headers=PRIVATE)

    @router.post("/assets", dependencies=[Depends(require_team)])
    async def put_image(request: Request):
        kind = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if kind not in MIMES:
            raise HTTPException(415, "Bitte PNG, JPG oder WebP verwenden.")
        buf = bytearray()
        async for part in request.stream():
            if len(buf) + len(part) > MAX_ASSET:
                raise HTTPException(413, "Bild ist größer als 16 MB.")
            buf.extend(part)
        if not image_matches(buf, kind):
            raise HTTPException(415, "Dateityp stimmt nicht mit den Bilddaten überein.")
        raw = bytes(buf)
        key = f"{hashlib.sha256(raw).hexdigest()}.{MIMES[kind]}"
        bucket = db().storage.from_(BUCKET)
        import asyncio
        # storage.upload is atomic on a fixed content path, and must not overwrite
        # bytes of an existing asset. A duplicate response is successful reuse.
        try:
            await asyncio.to_thread(bucket.upload, key, raw, {"content-type": kind, "upsert": "false"})
        except Exception as exc:
            code = str(getattr(exc, "status", "") or getattr(exc, "status_code", ""))
            error = str(getattr(exc, "error", "")).lower()
            message = str(getattr(exc, "message", "")).lower()
            if code != "409" and "duplicate" not in error and "resource already exists" not in message:
                raise HTTPException(503, "Bild konnte nicht privat gespeichert werden.") from exc
        return JSONResponse({"key": key}, headers=PRIVATE)

    @router.get("/{project_id}", dependencies=[Depends(require_team)])
    def get_project(project_id: UUID):
        return JSONResponse(row(project_id), headers=PRIVATE)

    @router.put("/{project_id}", dependencies=[Depends(require_team)])
    def save_project(project_id: UUID, payload: WorkSave):
        # Parse independently of external assignments: references are only digests
        # inside the private workflow bucket; no storage or public URLs are stored.
        if not payload.verse.strip() or not payload.theme.strip():
            raise HTTPException(422, "Bibelstelle und Thema fehlen.")
        if not metadata_is_small(payload.motif) or not metadata_is_small(payload.flyer):
            raise HTTPException(422, "Ungültige Layout- oder Motivdaten.")
        if any(k not in FORMATS or not ASSET_KEY.fullmatch(v) for k, v in payload.images.items()):
            raise HTTPException(422, "Ungültiges Bildformat im Projekt.")
        # Client may only use identifiers already present in owner-managed storage.
        bucket = db().storage.from_(BUCKET)
        for key in set(payload.images.values()):
            if not any(item.get("name") == key for item in bucket.list("", {"search": key, "limit": 1})):
                raise HTTPException(422, "Ein Bild fehlt in der privaten Ablage.")
        table = db().table(TABLE)
        updated_at = datetime.now(timezone.utc).isoformat()
        values = {"verse": payload.verse.strip(), "theme": payload.theme.strip(), "vision": payload.vision,
                  "style": payload.style, "motif": payload.motif, "flyer": payload.flyer, "image_assets": payload.images,
                  "revision": payload.expectedRevision + 1, "updated_at": updated_at}
        if payload.expectedRevision:
            result = table.update(values).eq("id", str(project_id)).eq("revision", payload.expectedRevision).execute()
        else:
            result = table.upsert({"id": str(project_id), "week_start": week_windows()[0], **values},
                                  on_conflict="id", ignore_duplicates=True).execute()
        if not result.data:
            raise HTTPException(409, "Jemand hat das Projekt inzwischen aktualisiert. Öffne den Teamstand neu, bevor du weiter speicherst.")
        return JSONResponse(result.data[0], headers=PRIVATE)

    @router.get("/{project_id}/image/{fmt}", dependencies=[Depends(require_team)])
    def read_image(project_id: UUID, fmt: str):
        if fmt not in FORMATS:
            raise HTTPException(404, "Bildformat ist nicht vorhanden.")
        key = row(project_id).get("image_assets", {}).get(fmt)
        if not key or not ASSET_KEY.fullmatch(key):
            raise HTTPException(404, "Bild ist nicht im Projekt.")
        mime = next(mime for mime, ext in MIMES.items() if key.endswith("." + ext))
        raw = db().storage.from_(BUCKET).download(key)
        return Response(raw, media_type=mime, headers=PRIVATE)

    return router
