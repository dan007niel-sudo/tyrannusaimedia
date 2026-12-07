/**
 * Basisadresse der API.
 *
 * Seit 07.12.2026 liegt das Frontend als statische Seite auf einem CDN und
 * oeffnet damit sofort — auch wenn der API-Dienst auf Render Free gerade
 * schlaeft (gemessen: 48,5 s Kaltstart). Die API laeuft weiter als eigener
 * Dienst; `VITE_API_BASE` zeigt beim statischen Build dorthin.
 *
 * Leer (lokale Entwicklung, Auslieferung durch FastAPI selbst): gleicher
 * Ursprung, Vite proxied `/api` zum Backend.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}
