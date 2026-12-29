/**
 * Reine Helfer fuer den Flyer-Schritt — kein DOM, kein React. Datum, Uhrzeit
 * und Dateiname entstehen hier, damit Vorschau, Export und Dateiname dieselbe
 * Schreibweise benutzen.
 */
import { FlyerSpec } from '../types';
import {TITLE_STYLES,TITLE_COLOR_KEYS} from './typography';
import {
  FLYER_DEFAULT_ADDRESS,
  FLYER_LOGO_DEFAULT_WIDTH,
  FLYER_LOGO_MAX_WIDTH,
  FLYER_LOGO_MIN_WIDTH,
  FLYER_PRESETS,
} from '../constants';

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

const pad = (n: number) => String(n).padStart(2, '0');

/** Lokales Datum als `yyyy-mm-dd`. Nicht `toISOString()` — das rechnet in UTC und springt nachts einen Tag zurueck. */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `yyyy-mm-dd` als lokales Datum, sonst `null`. */
export function parseIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

/**
 * Naechstes Vorkommen eines Wochentags als `yyyy-mm-dd`. Ist heute dieser
 * Wochentag, zaehlt heute — der Flyer fuer den Abend entsteht oft am selben Tag.
 */
export function nextWeekday(weekday: number, from: Date = new Date()): string {
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  date.setDate(date.getDate() + ((weekday - date.getDay() + 7) % 7));
  return toIsoDate(date);
}

/** `2026-11-12` → `Donnerstag 12.11` (Grossschreibung setzt der Renderer). Ungueltig → leer. */
export function formatFlyerDay(iso: string): string {
  const date = parseIsoDate(iso);
  if (!date) return '';
  return `${WEEKDAYS[date.getDay()]} ${pad(date.getDate())}.${pad(date.getMonth() + 1)}`;
}

/** `19:00` → `19 Uhr`, `18:30` → `18:30 Uhr`, `09:00` → `9 Uhr`. Ungueltig → leer. */
export function formatFlyerTime(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return '';
  const hour = Number(match[1]);
  return match[2] === '00' ? `${hour} Uhr` : `${hour}:${match[2]} Uhr`;
}

/** Dateiname: `svt-flyer-<titel>-<yyyy-mm-dd>-<format>.png`. */
export function flyerFilename(spec: FlyerSpec, format: 'feed' | 'story' | 'banner'): string {
  const slug = spec.title
    .toLocaleLowerCase('de-DE')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'ohne-titel';
  const date = parseIsoDate(spec.date) ? spec.date : 'ohne-datum';
  return `svt-flyer-${slug}-${date}-${format}.png`;
}

/** Startwerte: erster Termin aus den Vorlagen, Titel aus dem Thema. */
export function createDefaultFlyerSpec(theme: string, from: Date = new Date()): FlyerSpec {
  const preset = FLYER_PRESETS[0];
  return {
    title: theme.trim(),
    subtitle: '',
    date: nextWeekday(preset.weekday, from),
    time: preset.time,
    street: FLYER_DEFAULT_ADDRESS.street,
    city: FLYER_DEFAULT_ADDRESS.city,
    style: 'brand',
    tone: 'auto',
    logo: 'dach',
    logoWidth: FLYER_LOGO_DEFAULT_WIDTH,
    logoPosition: 'center',
    titleSize: 'auto',
    titlePosition: 'bottom',
    footerCase: 'upper',
    footerSize: 'm',
  };
}

/** Logobreite in die Grenzen der Guideline holen (Mindestbreite je Variante). */
export function clampLogoWidth(width: number, logo: FlyerSpec['logo']): number {
  if (logo === 'none') return width;
  return Math.min(FLYER_LOGO_MAX_WIDTH, Math.max(FLYER_LOGO_MIN_WIDTH[logo], width));
}

/**
 * Gespeicherten Wert gegen die Startwerte absichern. Aeltere Entwuerfe haben
 * kein `flyer` oder noch `grotesk`/`showLogo`; ein beschaedigter Wert darf den
 * Schritt nicht sprengen — jedes Feld wird einzeln uebernommen, sofern es den
 * richtigen Typ hat.
 */
export function normalizeFlyerSpec(value: unknown, theme: string): FlyerSpec {
  const base = createDefaultFlyerSpec(theme);
  if (!value || typeof value !== 'object') return base;
  const v = value as Record<string, unknown>;
  const str = (key: 'title' | 'subtitle' | 'date' | 'time' | 'street' | 'city') => (typeof v[key] === 'string' ? (v[key] as string) : base[key]);
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
    (allowed as readonly unknown[]).includes(v[key]) ? (v[key] as T) : fallback;

  // Alte Werte: `grotesk` hiess die Bebas-Variante, `showLogo: false` war „kein Logo".
  const style = v.style === 'grotesk' ? 'highlight' : pick('style', TITLE_STYLES, base.style);
  // Preserve the implicit pre-Bildraum logo for existing records without these fields.
  const logo = v.showLogo === false && v.logo === undefined
    ? 'none'
    : pick('logo', ['dach-wortmarke', 'dach', 'gestapelt', 'none'] as const, 'dach-wortmarke');
  const logoWidth = typeof v.logoWidth === 'number' && Number.isFinite(v.logoWidth) ? v.logoWidth : 0.15;
  const titleSize = typeof v.titleSize === 'number' && Number.isFinite(v.titleSize)
    ? Math.min(100, Math.max(50, Math.round(v.titleSize)))
    : 'auto';

  return {
    title: str('title'),
    subtitle: str('subtitle'),
    date: str('date'),
    time: str('time'),
    street: str('street'),
    city: str('city'),
    style,
    ...(v.titleCase === 'upper' || v.titleCase === 'original' ? {titleCase:v.titleCase} : {}),
    ...(v.titleAlign === 'left' || v.titleAlign === 'center' || v.titleAlign === 'right' ? {titleAlign:v.titleAlign} : {}),
    ...(typeof v.titleTracking === 'number' && Number.isFinite(v.titleTracking) ? {titleTracking:Math.max(-2,Math.min(20,Math.round(v.titleTracking)))} : {}),
    ...(TITLE_COLOR_KEYS.includes(v.titleColor as typeof TITLE_COLOR_KEYS[number]) ? {titleColor:v.titleColor as typeof TITLE_COLOR_KEYS[number]} : {}),
    tone: pick('tone', ['auto', 'light', 'dark'] as const, base.tone),
    logo,
    logoWidth: clampLogoWidth(logoWidth, logo),
    logoPosition: pick('logoPosition', ['center', 'left', 'right'] as const, base.logoPosition),
    titleSize,
    titlePosition: pick('titlePosition', ['top', 'middle', 'bottom'] as const, base.titlePosition),
    ...(typeof v.titleVertical === 'number' && Number.isFinite(v.titleVertical) ? { titleVertical: Math.max(0, Math.min(100, Math.round(v.titleVertical))) } : {}),
    footerCase: pick('footerCase', ['upper', 'normal'] as const, base.footerCase),
    footerSize: pick('footerSize', ['s', 'm', 'l'] as const, base.footerSize),
  };
}

/**
 * Neues Bild, neuer Termin: Titel, Untertitel, Datum und Uhrzeit beginnen von
 * vorn; Adresse, Gestaltung und Groessen bleiben als Vorliebe des Teams stehen.
 */
export function resetFlyerContent(previous: FlyerSpec | undefined, theme: string): FlyerSpec | undefined {
  if (!previous) return undefined;
  const fresh = createDefaultFlyerSpec(theme);
  return { ...previous, title: fresh.title, subtitle: fresh.subtitle, date: fresh.date, time: fresh.time };
}
