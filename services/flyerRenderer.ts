/**
 * Tyrannus AI Media — Flyer im Browser
 *
 * Setzt auf das KI-Bild, was das Team bisher jede Woche in Canva nachgebaut
 * hat: Logo oben, ein grosser Titel, Termin links und Adresse rechts in der
 * Fusszeile. Alles auf einer Leinwand im Browser, wie beim Bewegtbild — kein
 * Server, kein KI-Aufruf, keine Kosten.
 *
 * Grundlage ist die SvT Brand Guideline: Titel in Montserrat Bold, Untertitel
 * und Fusszeile in Creato Display Medium, Highlights in Bebas Neue. Logos sind
 * die Originaldateien in Schwarz oder Weiss — nie eingefaerbt, nie mit Effekt.
 * Um das Logo bleibt der Schutzraum der Guideline frei.
 *
 * Alle Masse sind Anteile der Ausgabegroesse. Vorschau (klein) und Export
 * (volle Aufloesung) sehen dadurch gleich aus.
 */

import { FlyerLogo, FlyerSpec } from '../types';
import { TITLE_COLORS, titleFont as getTitleFont, titleText, type TitleFont } from '../utils/typography';
import { clampLogoWidth, formatFlyerDay, formatFlyerTime } from '../utils/flyer';

export type FlyerFormat = 'feed' | 'story' | 'banner';

export interface FlyerRenderOptions {
  /** Eigenes 9:16-Bild fuer die Story. Ohne wird das Feed-Bild randlos zugeschnitten. */
  storyImage?: HTMLImageElement | null;
  /** Eigenes 16:9-Bild fuer das Banner. Ohne wird das Feed-Bild beschnitten. */
  bannerImage?: HTMLImageElement | null;
  /** Ausgabebreite begrenzen — fuer die schnelle Vorschau. */
  maxWidth?: number;
}

// Standardisierte Team-Dateien unabhängig von der Pixelgröße des KI-Motivs.
const FLYER_WIDTH: Record<FlyerFormat, number> = { feed: 960, story: 1080, banner: 1600 };
const ASPECT: Record<FlyerFormat, number> = { feed: 5 / 4, story: 16 / 9, banner: 9 / 16 };

const INK_LIGHT = '#fbfaf7';
const INK_DARK = '#0d0d0d';

/** Ab dieser mittleren Helligkeit (0..1) wird die Schrift dunkel. */
const LIGHT_SURFACE = 0.58;

// Untertitel und Fusszeile: Guideline-Ebene „Untertitel".
const SMALL_FONT = { family: 'Creato Display', weight: 500 };
const FOOTER_SIZE: Record<FlyerSpec['footerSize'], number> = { s: 0.02, m: 0.025, l: 0.031 };

/**
 * Layout je Format, Anteile der Hoehe. Story laesst oben und unten Platz fuer
 * die Instagram-Bedienelemente. `bottom` ist die bisherige Titellage im
 * unteren Drittel.
 */
const LAYOUT: Record<FlyerFormat, { logoTop: number; middle: number; bottom: number; footerBottom: number; titleMaxWidth: number }> = {
  feed: { logoTop: 0.045, middle: 0.5, bottom: 0.66, footerBottom: 0.05, titleMaxWidth: 0.88 },
  story: { logoTop: 0.1, middle: 0.5, bottom: 0.62, footerBottom: 0.15, titleMaxWidth: 0.88 },
  banner: { logoTop: 0.07, middle: 0.52, bottom: 0.6, footerBottom: 0.08, titleMaxWidth: 0.77 },
};

const SIDE_MARGIN = 0.06;
/** Schutzraum um das Logo, als Anteil der Logohoehe (Guideline: Hoehe des „O" in „VON"). */
const LOGO_CLEARSPACE = 0.12;

const LOGO_FILE: Record<Exclude<FlyerLogo, 'none'>, string> = {
  'dach-wortmarke': 'wortmarke-dach',
  dach: 'dach',
  gestapelt: 'wortmarke-gestapelt',
};

export class FlyerRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlyerRenderError';
  }
}

/**
 * Leinwand sofort freigeben. Safari gibt den Speicher sonst erst spaet frei
 * und zaehlt alle lebenden Leinwaende gegen ein gemeinsames Limit.
 */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Bezugsbreite fuer Logo und Schriftgroessen. Hochformate: die Breite. Banner:
 * die Hoehe — an der Breite gemessen waeren Logo und Fusszeile im Querformat
 * fast doppelt so gross wie im Feed. (H × 0,8, also „Feed gleicher Hoehe",
 * war im Test zu klein: Banner laufen auf Bildschirmen, nicht auf dem Handy.)
 */
const unitOf = (format: FlyerFormat, W: number, H: number) => (format === 'banner' ? H : W);

// ─── Schriften ───────────────────────────────────────────────────────────────

const fontSpec = (weight: number, px: number, family: string) => `${weight} ${Math.max(1, Math.round(px))}px "${family}"`;

/**
 * Ohne geladene Schrift faellt Canvas STILL auf eine Systemschrift zurueck —
 * der Flyer saehe in der Vorschau anders aus als nach dem ersten Neuladen.
 */
async function ensureFonts(spec: FlyerSpec, titlePx: number, smallPx: number): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const title = getTitleFont(spec);
  const faces=await Promise.all([
    document.fonts.load(fontSpec(title.weight,titlePx,title.family),'Glaube ÄÖÜäöüß'),
    document.fonts.load(fontSpec(SMALL_FONT.weight,smallPx,SMALL_FONT.family),'Glaube ÄÖÜäöüß'),
  ]);
  if(faces.some(list=>!list.some(face=>face.status==='loaded')))throw new FlyerRenderError('Die gewählte Schrift konnte nicht geladen werden.');
}

// ─── Logo ────────────────────────────────────────────────────────────────────

const logoCache = new Map<string, Promise<HTMLCanvasElement>>();

/**
 * Originallogo laden und auf den Umriss zuschneiden. Die Dateien sind
 * 2000×2000 mit viel transparentem Rand; ohne Zuschnitt waeren Groesse und
 * Schutzraum nicht berechenbar. Einmal je Datei.
 */
function loadLogo(logo: Exclude<FlyerLogo, 'none'>, light: boolean): Promise<HTMLCanvasElement> {
  const src = `/brand/flyer/${LOGO_FILE[logo]}-${light ? 'weiss' : 'schwarz'}.png`;
  const cached = logoCache.get(src);
  if (cached) return cached;
  const promise = new Promise<HTMLCanvasElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const full = document.createElement('canvas');
      full.width = w;
      full.height = h;
      const ctx = full.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, w, h).data;
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (d[(y * w + x) * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) { resolve(full); return; }
      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      const trimmed = document.createElement('canvas');
      trimmed.width = cw;
      trimmed.height = ch;
      trimmed.getContext('2d')!.drawImage(full, minX, minY, cw, ch, 0, 0, cw, ch);
      releaseCanvas(full);
      resolve(trimmed);
    };
    img.onerror = () => {
      logoCache.delete(src);
      reject(new FlyerRenderError('Das Logo konnte nicht geladen werden.'));
    };
    img.src = src;
  });
  logoCache.set(src, promise);
  return promise;
}

// ─── Helligkeit ──────────────────────────────────────────────────────────────

/**
 * Mittlere Helligkeit (0..1) eines Rechtecks der Leinwand (Anteile). Auf eine
 * kleine Probe verkleinert — schnell, und einzelne Lichter fallen nicht ins
 * Gewicht. Wirft `SecurityError`, wenn die Leinwand verunreinigt ist; das ist
 * gewollt, denn dann scheitert spaeter auch der Export.
 */
function regionLuminance(source: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number): number {
  const probe = document.createElement('canvas');
  probe.width = 24;
  probe.height = 12;
  const ctx = probe.getContext('2d', { willReadFrequently: true })!;
  const sx = Math.max(0, Math.floor(source.width * x0));
  const sy = Math.max(0, Math.floor(source.height * y0));
  const sw = Math.max(1, Math.min(source.width, Math.ceil(source.width * x1)) - sx);
  const sh = Math.max(1, Math.min(source.height, Math.ceil(source.height * y1)) - sy);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, probe.width, probe.height);
  const d = ctx.getImageData(0, 0, probe.width, probe.height).data;
  releaseCanvas(probe);
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  }
  return sum / (d.length / 4);
}

// ─── Text ────────────────────────────────────────────────────────────────────

/**
 * Sperrung von Hand: `ctx.letterSpacing` fehlt in aelteren Safari-Versionen,
 * und genau dort arbeitet das Team am Handy. Die Breite des Praefixes haelt die
 * Unterschneidung der Schrift; nur der Zusatzabstand kommt dazu.
 */
function spacedWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  if (!text) return 0;
  return ctx.measureText(text).width + spacing * (Array.from(text).length - 1);
}

function drawSpaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, align: 'left' | 'center' | 'right'): void {
  const width = spacedWidth(ctx, text, spacing);
  const start = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
  ctx.textAlign = 'left';
  if (spacing === 0) {
    ctx.fillText(text, start, y);
    return;
  }
  const chars = Array.from(text);
  let prefix = '';
  chars.forEach((char, i) => {
    ctx.fillText(char, start + ctx.measureText(prefix).width + i * spacing, y);
    prefix += char;
  });
}

/** Untertitel, der breiter waere als der Titelbereich, mit Auslassung kuerzen. */
function fitSmall(ctx: CanvasRenderingContext2D, text: string, spacing: number, maxWidth: number): string {
  if (spacedWidth(ctx, text, spacing) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && spacedWidth(ctx, `${chars.join('')}…`, spacing) > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/**
 * Titel in eine oder zwei Zeilen. Erst die beste Trennung suchen (groesste
 * Schrift; bei Gleichstand die ausgewogenere), dann zwei Zeilen nur, wenn die
 * Schrift dadurch spuerbar groesser wird.
 */
function layoutTitle(
  ctx: CanvasRenderingContext2D,
  title: string,
  font: TitleFont,
  maxWidth: number,
  maxSize: number,
): { lines: string[]; size: number } {
  // Breite skaliert linear mit der Schriftgroesse — einmal bei 100 px messen.
  const REF = 100;
  ctx.font = fontSpec(font.weight, REF, font.family);
  const widthAt = (line: string) => spacedWidth(ctx, line, font.tracking * REF);
  const sizeFor = (lines: string[]) => Math.min(maxSize, (maxWidth / Math.max(...lines.map(widthAt), 1)) * REF);

  const explicit=title.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(explicit.length>1){const lines=explicit.length<=3?explicit:[...explicit.slice(0,2),explicit.slice(2).join(' ')];return {lines,size:sizeFor(lines)}}
  const single = { lines: [title], size: sizeFor([title]) };
  const words = title.split(/\s+/).filter(Boolean);
  if (words.length < 2) return single;

  let best: { lines: string[]; size: number; imbalance: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const size = sizeFor(lines);
    const imbalance = Math.abs(widthAt(lines[0]) - widthAt(lines[1]));
    if (!best || size > best.size + 0.5 || (Math.abs(size - best.size) <= 0.5 && imbalance < best.imbalance)) {
      best = { lines, size, imbalance };
    }
  }
  return best && best.size > single.size * 1.15 ? { lines: best.lines, size: best.size } : single;
}

// ─── Leinwand ────────────────────────────────────────────────────────────────

function coverDraw(ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number): void {
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

function outputSize(format: FlyerFormat, opts: FlyerRenderOptions): [number, number] {
  const full = FLYER_WIDTH[format];
  const W = Math.round(opts.maxWidth ? Math.min(full, opts.maxWidth) : full);
  return [W, Math.round(W * ASPECT[format])];
}

/**
 * Den Flyer auf eine feste Ausgabegröße zeichnen. Das herunterladbare Rohmotiv
 * bleibt unabhängig davon in seiner unveränderten Originalauflösung.
 */
export async function renderFlyer(
  image: HTMLImageElement,
  spec: FlyerSpec,
  format: FlyerFormat,
  opts: FlyerRenderOptions = {},
): Promise<HTMLCanvasElement> {
  const [W, H] = outputSize(format, opts);
  const unit = unitOf(format, W, H);
  const layout = LAYOUT[format];
  const titleFont = getTitleFont(spec);
  const smallPx = unit * FOOTER_SIZE[spec.footerSize];
  const subtitlePx = unit * 0.03;
  const upperFooter = spec.footerCase === 'upper';

  const upper = (text: string) => text.trim().toLocaleUpperCase('de-DE');
  const footerText = (text: string) => (upperFooter ? upper(text) : text.trim());
  const title = titleText(spec);
  const titleAlign=spec.titleAlign??'center';
  const titleInk=TITLE_COLORS[spec.titleColor??'auto']??TITLE_COLORS.auto;
  const subtitle = upper(spec.subtitle);
  const footerLeft = [footerText(formatFlyerDay(spec.date)), footerText(formatFlyerTime(spec.time))];
  const footerRight = [footerText(spec.street), footerText(spec.city)];

  await ensureFonts(spec, unit * titleFont.maxSize, smallPx);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new FlyerRenderError('Die Leinwand konnte nicht erzeugt werden.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1) Bild
  if (format === 'story') {
    // Prefer the native 9:16 asset. A reused source is cropped full-bleed
    // instead of adding artificial horizontal bands.
    coverDraw(ctx, opts.storyImage ?? image, W, H);
  } else if (format === 'banner') {
    // Ohne eigenes Banner: Beschnitt statt seitlichem Auffuellen. Ein 4:5-Bild
    // fuellt im 16:9-Rahmen nur 45 % der Breite — der Titel laege dann quer
    // ueber Bild und Verlaufsstreifen.
    coverDraw(ctx, opts.bannerImage ?? image, W, H);
  } else {
    coverDraw(ctx, image, W, H);
  }

  // 2) Geometrie — erst alle Zonen, dann Helligkeit, dann zeichnen.
  const margin = W * SIDE_MARGIN;

  // Logo: Breite in den Grenzen der Guideline; Schutzraum frei halten.
  let logoBox: { x: number; y: number; w: number; h: number } | null = null;
  if (spec.logo !== 'none') {
    // Seitenverhaeltnis kommt aus dem zugeschnittenen Logo (beide Farben gleich).
    const shape = await loadLogo(spec.logo, true);
    const lw = unit * clampLogoWidth(spec.logoWidth, spec.logo);
    const lh = (lw * shape.height) / shape.width;
    const x = spec.logoPosition === 'left' ? margin : spec.logoPosition === 'right' ? W - margin - lw : (W - lw) / 2;
    logoBox = { x, y: H * layout.logoTop, w: lw, h: lh };
  }
  const clear = logoBox ? logoBox.h * LOGO_CLEARSPACE : 0;
  const contentTop = logoBox ? logoBox.y + logoBox.h + clear : H * layout.logoTop;

  // Fusszeile: zwei Zeilen auf gemeinsamen Grundlinien.
  const tracking = smallPx * (upperFooter ? 0.16 : 0.02);
  const lineGap = smallPx * 1.55;
  const base2 = H * (1 - layout.footerBottom);
  const base1 = base2 - lineGap;
  const hasFooter = [...footerLeft, ...footerRight].some(Boolean);
  const footerTop = hasFooter ? base1 - smallPx * 0.75 : base2;
  const contentBottom = footerTop - smallPx * 1.5;

  // Titelblock: Groesse, dann Lage innerhalb [contentTop, contentBottom].
  const subGap = subtitlePx * 1.9;
  const capOf = (size: number) => size * 0.72;
  let titleLines: string[] = [];
  let titleSize = 0;
  if (title) {
    const fit = layoutTitle(ctx, title, titleFont, W * layout.titleMaxWidth, unit * titleFont.maxSize);
    titleLines = fit.lines;
    titleSize = fit.size * (spec.titleSize === 'auto' ? 1 : spec.titleSize / 100);
  }
  const blockHeight = (size: number) => {
    if (!title) return subtitle ? capOf(subtitlePx) : 0;
    return capOf(size) + size * titleFont.lineHeight * (titleLines.length - 1) + (subtitle ? subGap : 0);
  };
  const room = Math.max(0, contentBottom - contentTop);
  if (title && blockHeight(titleSize) > room) {
    // Lieber kleiner als ins Logo oder in die Fusszeile hinein.
    const fixed = subtitle ? subGap : 0;
    const perSize = 0.72 + titleFont.lineHeight * (titleLines.length - 1);
    titleSize = Math.max(0, (room - fixed) / perSize);
  }
  const block = blockHeight(titleSize);
  const maxBlockTop = Math.max(contentTop, contentBottom - block);
  const wanted = typeof spec.titleVertical === 'number'
    ? contentTop + (maxBlockTop - contentTop) * Math.max(0, Math.min(1, spec.titleVertical / 100))
    : spec.titlePosition === 'top'
      ? contentTop + H * 0.02
      : H * (spec.titlePosition === 'middle' ? layout.middle : layout.bottom) - block / 2;
  const blockTop = Math.min(Math.max(wanted, contentTop), Math.max(contentTop, contentBottom - block));
  const blockBottom = blockTop + block;

  // 3) Tonwahl je Zone — oben fuer das Logo, sonst fuer Titel und Fusszeile.
  const auto = spec.tone === 'auto';
  const logoLight = logoBox
    ? (auto ? regionLuminance(canvas, logoBox.x / W, logoBox.y / H, (logoBox.x + logoBox.w) / W, (logoBox.y + logoBox.h) / H) < LIGHT_SURFACE : spec.tone === 'light')
    : true;
  let textLight = spec.tone !== 'dark';
  if (auto) {
    const bands: number[] = [];
    if (block > 0) bands.push(regionLuminance(canvas, 0, Math.max(0, blockTop / H - 0.02), 1, Math.min(1, blockBottom / H + 0.02)));
    if (hasFooter) bands.push(regionLuminance(canvas, 0, footerTop / H, 1, 1));
    textLight = bands.length === 0 || bands.reduce((a, b) => a + b, 0) / bands.length < LIGHT_SURFACE;
  }

  const titleLight=titleInk.hex?titleInk.light:textLight;
  // 4) Verlaeufe hinter den Schriftzonen. Helle Schrift bekommt einen dunklen
  //    Schleier, dunkle Schrift einen hellen — dezent, das Bild bleibt Bild.
  const scrim = (light: boolean, alpha: number) => (light ? `rgba(0,0,0,${alpha})` : `rgba(251,250,247,${alpha})`);
  if (logoBox) {
    const end = Math.min(H, logoBox.y + logoBox.h + H * 0.12);
    const g = ctx.createLinearGradient(0, 0, 0, end);
    g.addColorStop(0, scrim(logoLight, 0.45));
    g.addColorStop(1, scrim(logoLight, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, end);
  }
  if (block > 0) {
    const pad = H * 0.1;
    const top = Math.max(0, blockTop - pad);
    const bottom = Math.min(H, blockBottom + pad);
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, scrim(textLight, 0));
    g.addColorStop(0.5, scrim(titleLight, titleInk.hex?0.48:0.3));
    g.addColorStop(1, scrim(textLight, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, W, bottom - top);
  }
  if (hasFooter) {
    const top = Math.max(0, footerTop - H * 0.12);
    const g = ctx.createLinearGradient(0, top, 0, H);
    g.addColorStop(0, scrim(textLight, 0));
    g.addColorStop(1, scrim(textLight, 0.6));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, W, H - top);
  }

  // 5) Logo — Originaldatei in Schwarz oder Weiss, ohne Schatten.
  if (logoBox && spec.logo !== 'none') {
    const logo = await loadLogo(spec.logo, logoLight);
    ctx.drawImage(logo, logoBox.x, logoBox.y, logoBox.w, logoBox.h);
  }

  // Leichter Schatten nur unter heller Schrift; unter dunkler wirkt er schmutzig.
  const setShadow = (blur: number, light=textLight) => {
    ctx.shadowColor = light ? 'rgba(0,0,0,0.35)' : 'transparent';
    ctx.shadowBlur = light ? blur : 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };
  ctx.fillStyle = textLight ? INK_LIGHT : INK_DARK;
  ctx.textBaseline = 'alphabetic';

  // 6) Titel und Untertitel
  const subTracking = subtitlePx * 0.3;
  let baseline = blockTop;
  if (title && titleSize > 0) {
    const lineStep = titleSize * titleFont.lineHeight;
    baseline = blockTop + capOf(titleSize);
    ctx.font = fontSpec(titleFont.weight, titleSize, titleFont.family);
    ctx.fillStyle=titleInk.hex||(textLight?INK_LIGHT:INK_DARK);
    setShadow(titleSize * 0.12,titleLight);
    const titleX=titleAlign==='left'?margin:titleAlign==='right'?W-margin:W/2;
    titleLines.forEach((line, i) => {
      drawSpaced(ctx, line, titleX, baseline + i * lineStep, titleFont.tracking * titleSize, titleAlign);
    });
    baseline += lineStep * (titleLines.length - 1) + subGap;
  } else if (subtitle) {
    baseline = blockTop + capOf(subtitlePx);
  }
  ctx.fillStyle=textLight?INK_LIGHT:INK_DARK;
  if (subtitle) {
    ctx.font = fontSpec(SMALL_FONT.weight, subtitlePx, SMALL_FONT.family);
    setShadow(subtitlePx * 0.4);
    drawSpaced(ctx, fitSmall(ctx, subtitle, subTracking, W * layout.titleMaxWidth), titleAlign==='left'?margin:titleAlign==='right'?W-margin:W/2, baseline, subTracking, titleAlign);
  }

  // 7) Fusszeile — links Termin, rechts Adresse
  ctx.font = fontSpec(SMALL_FONT.weight, smallPx, SMALL_FONT.family);
  setShadow(smallPx * 0.4);
  // Beide Seiten zusammen duerfen die Breite nicht sprengen; lange Ortsnamen
  // werden notfalls etwas kleiner gesetzt statt sich zu ueberlappen.
  const half = (W - 2 * margin) / 2 - smallPx;
  const footer = (text: string, y: number, align: 'left' | 'right') => {
    if (!text) return;
    const width = spacedWidth(ctx, text, tracking);
    const x = align === 'left' ? margin : W - margin;
    if (width > half) {
      ctx.save();
      const factor = half / width;
      ctx.font = fontSpec(SMALL_FONT.weight, smallPx * factor, SMALL_FONT.family);
      drawSpaced(ctx, text, x, y, tracking * factor, align);
      ctx.restore();
    } else {
      drawSpaced(ctx, text, x, y, tracking, align);
    }
  };
  footer(footerLeft[0], base1, 'left');
  footer(footerLeft[1], base2, 'left');
  footer(footerRight[0], base1, 'right');
  footer(footerRight[1], base2, 'right');

  return canvas;
}

/** PNG aus der Leinwand. Verunreinigte Leinwand → `SecurityError` (DOMException). */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new FlyerRenderError('Das PNG konnte nicht erzeugt werden.'))), 'image/png');
    } catch (error) {
      reject(error);
    }
  });
}
