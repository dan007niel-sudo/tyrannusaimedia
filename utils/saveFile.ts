/**
 * Eine Datei auf dem Geraet speichern, die nur im Browser existiert (Blob).
 *
 * Auf Touch-Geraeten zuerst der native Teilen-/Speichern-Dialog: iPhone und
 * iPad behandeln programmatische Downloads unzuverlaessig (siehe CODEX.md,
 * 26.07.2026). Sonst und als Rueckfall ein Objekt-URL-Link mit Dateinamen.
 * Bricht der Nutzer den Teilen-Dialog ab, passiert bewusst nichts weiter.
 */
/**
 * Der Teilen-Dialog braucht eine frische Nutzergeste. Lag zwischen Tippen und
 * `share()` zu viel asynchrone Arbeit, wirft Safari `NotAllowedError`. Wer das
 * selbst abfangen will (Blob behalten, beim naechsten Tippen erneut), bekommt
 * diesen Fehler statt des Link-Rueckfalls.
 */
export class ShareGestureError extends Error {
  constructor() {
    super('Teilen braucht ein erneutes Tippen.');
    this.name = 'ShareGestureError';
  }
}

export async function saveBlob(
  blob: Blob,
  filename: string,
  title: string,
  options: { throwOnGestureLoss?: boolean } = {},
): Promise<void> {
  const file = new File([blob], filename, { type: blob.type });
  const canShareFile = typeof navigator.share === 'function'
    && typeof navigator.canShare === 'function'
    && navigator.maxTouchPoints > 0
    && navigator.canShare({ files: [file] });

  if (canShareFile) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (options.throwOnGestureLoss && error instanceof DOMException && error.name === 'NotAllowedError') {
        throw new ShareGestureError();
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/** Data-URI (base64 oder URL-kodiert) als Blob. */
export function dataUriToBlob(dataUri: string): Blob {
  const separator = dataUri.indexOf(',');
  if (separator < 0) throw new Error('Ungültige Bilddaten.');

  const header = dataUri.slice(0, separator);
  const payload = dataUri.slice(separator + 1);
  const mimeType = header.match(/^data:([^;,]+)/)?.[1] || 'image/png';

  if (header.includes(';base64')) {
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mimeType });
  }

  return new Blob([decodeURIComponent(payload)], { type: mimeType });
}
