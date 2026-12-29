import { createPortal } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Download } from 'lucide-react';
import { FlyerSources, FlyerSpec } from '../types';
import { FLYER_LOGO_MAX_WIDTH, FLYER_LOGO_MIN_WIDTH, FLYER_PRESETS, FlyerPreset } from '../constants';
import { RailSection } from './StepRail';
import { CheckMark } from './Marks';
import RawImageDownload from './RawImageDownload';
import { loadImage } from '../services/motionRenderer';
import { FlyerFormat, canvasToPngBlob, releaseCanvas, renderFlyer } from '../services/flyerRenderer';
import { clampLogoWidth, flyerFilename, formatFlyerDay, formatFlyerTime, nextWeekday, parseIsoDate } from '../utils/flyer';
import { ShareGestureError, saveBlob } from '../utils/saveFile';
import {TITLE_FONT,TITLE_STYLES,TITLE_COLORS,TITLE_COLOR_KEYS} from '../utils/typography';

interface FlyerWorkspaceProps {
  sources: FlyerSources;
  spec: FlyerSpec;
  onSpecChange: (spec: FlyerSpec) => void;
  /** Titel, der bei „Bibelauslegung" zurueckkommt, wenn vorher der U21-Titel stand. */
  theme: string;
  onBack: () => void;
  isDemoMode?: boolean;
  previewTarget?: HTMLDivElement | null;
}

/** Vorschau klein rechnen — der Export rendert danach in voller Aufloesung. */
const PREVIEW_WIDTH: Record<FlyerFormat, number> = { feed: 720, story: 720, banner: 1080 };
const PREVIEW_DEBOUNCE_MS = 150;
/**
 * Export vorab rechnen, sobald die Eingabe kurz ruht. Grund: iOS erlaubt den
 * Teilen-Dialog nur direkt nach dem Tippen — wer erst nach dem Tippen eine
 * Sekunde rendert, verliert die Geste (`NotAllowedError`).
 */
const PRERENDER_DEBOUNCE_MS = 700;
const SHARE_TITLE = 'Schule von Tyrannus Flyer';

const FORMATS: FlyerFormat[] = ['feed', 'story', 'banner'];
const FORMAT_LABEL: Record<FlyerFormat, string> = { feed: 'Feed 4:5', story: 'Story 9:16', banner: 'Banner 16:9' };

type LoadedImages = { feed: HTMLImageElement; story: HTMLImageElement | null; banner: HTMLImageElement | null };

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-none border border-svt-green/20 bg-white/70 px-4 py-2.5 text-base text-black outline-none transition-colors duration-200 placeholder:text-black/55 focus:border-svt-green md:text-[15px]';

/** Fehler beim Laden oder Exportieren in einen Satz fuers Team uebersetzen. */
function describeError(error: unknown, phase: 'load' | 'render' | 'export'): string {
  if (error instanceof DOMException && error.name === 'SecurityError') {
    return 'Der Browser gibt dieses Bild aus Sicherheitsgründen nicht zur Weiterverarbeitung frei — der Speicherort hat es nicht freigegeben. '
      + 'Bitte lade die Seite neu und öffne den Flyer erneut.';
  }
  // `loadImage` lehnt Bilder unter 320 px ab; seine Meldung spricht vom Video.
  const tooSmall = error instanceof Error ? /(\d+×\d+) px zu klein/.exec(error.message) : null;
  if (tooSmall) {
    return `Das Bild ist mit ${tooSmall[1]} px zu klein für einen Flyer. Bitte im Bild-Schritt in höherer Auflösung erzeugen.`;
  }
  if (phase === 'load') {
    return 'Das Bild konnte nicht geladen werden. Bitte prüfe die Verbindung und versuche es erneut — '
      + 'bei gespeicherten Bildern hilft oft, zum Bild-Schritt zurückzugehen und den Flyer neu zu öffnen.';
  }
  if (phase === 'export') return 'Der Flyer konnte nicht gespeichert werden. Bitte versuche es erneut.';
  return 'Die Vorschau konnte nicht gezeichnet werden. Bitte versuche es erneut.';
}

const SegmentGroup = <T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) => (
  <div role="group" aria-label={label} className="flex flex-wrap gap-2">
    {options.map(option => {
      const on = option.key === value;
      return (
        <button
          key={option.key}
          type="button"
          aria-pressed={on}
          onClick={() => onChange(option.key)}
          className={`svt-press t-rail inline-flex min-h-[44px] items-center border px-4 ${
            on ? 'border-svt-green bg-svt-green text-svt-cream' : 'border-svt-green/25 text-black/70 hover:border-svt-green'
          }`}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);

const FlyerWorkspace: React.FC<FlyerWorkspaceProps> = ({ sources, spec, onSpecChange, theme, onBack, isDemoMode = false, previewTarget }) => {
  const [images, setImages] = useState<LoadedImages | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [format, setFormat] = useState<FlyerFormat>('feed');
  const [exporting, setExporting] = useState<FlyerFormat | null>(null);
  const [previewSize, setPreviewSize] = useState<[number, number] | null>(null);
  // Eigenes Story-/Banner-Bild war angegeben, liess sich aber nicht laden.
  const [ownFailed, setOwnFailed] = useState<{ story: boolean; banner: boolean }>({ story: false, banner: false });
  // Fertiger Export, der wegen verlorener Geste noch nicht geteilt werden konnte.
  const [pendingShare, setPendingShare] = useState<{ blob: Blob; filename: string; label: string } | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  // Vorab gerechnete PNGs — gelten nur fuer genau diesen `spec` (Identitaet).
  const readyRef = useRef<{ spec: FlyerSpec; blobs: Partial<Record<FlyerFormat, Blob>> } | null>(null);

  const update = (patch: Partial<FlyerSpec>) => onSpecChange({ ...spec, ...patch });

  // Bilder einmal laden. `loadImage` setzt fuer Bucket-URLs crossOrigin —
  // sonst waere die Leinwand verunreinigt und der Export scheitert.
  useEffect(() => {
    let alive = true;
    setImages(null);
    setLoadError(null);
    setOwnFailed({ story: false, banner: false });
    readyRef.current = null;
    // Eigene Formatbilder sind Zugabe: scheitern sie, faellt das Format auf
    // das Feed-Bild zurueck, statt den ganzen Schritt zu blockieren.
    const optional = (src: string | null | undefined, key: 'story' | 'banner') => (src
      ? loadImage(src).catch(() => { if (alive) setOwnFailed(prev => ({ ...prev, [key]: true })); return null; })
      : Promise.resolve(null));
    Promise.all([loadImage(sources.feed), optional(sources.story, 'story'), optional(sources.banner, 'banner')])
      .then(([feed, story, banner]) => { if (alive) setImages({ feed, story, banner }); })
      .catch(error => { if (alive) setLoadError(describeError(error, 'load')); });
    return () => { alive = false; };
  }, [sources.feed, sources.story, sources.banner]);

  const renderOptions = (loaded: LoadedImages) => ({ storyImage: loaded.story, bannerImage: loaded.banner });

  // Vorschau neu zeichnen, kurz entprellt — beim Tippen des Titels nicht bei
  // jedem Buchstaben die ganze Leinwand.
  useEffect(() => {
    if (!images) return;
    let alive = true;
    const timeout = window.setTimeout(async () => {
      try {
        const rendered = await renderFlyer(images.feed, spec, format, {
          ...renderOptions(images),
          maxWidth: PREVIEW_WIDTH[format],
        });
        const target = previewRef.current;
        if (!alive || !target) { releaseCanvas(rendered); return; }
        target.width = rendered.width;
        target.height = rendered.height;
        target.getContext('2d')?.drawImage(rendered, 0, 0);
        releaseCanvas(rendered);
        setPreviewSize([rendered.width, rendered.height]);
        setRenderError(null);
      } catch (error) {
        if (alive) setRenderError(describeError(error, 'render'));
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => { alive = false; window.clearTimeout(timeout); };
  }, [images, spec, format]);

  // Alle Formate in voller Aufloesung vorab rechnen, das sichtbare zuerst.
  // Jede Leinwand wird nach dem PNG sofort freigegeben; es bleiben nur Blobs.
  useEffect(() => {
    if (!images) return;
    let alive = true;
    const timeout = window.setTimeout(async () => {
      const blobs: Partial<Record<FlyerFormat, Blob>> = {};
      readyRef.current = { spec, blobs };
      const order: FlyerFormat[] = [format, ...FORMATS.filter(f => f !== format)];
      for (const key of order) {
        if (!alive) return;
        try {
          const canvas = await renderFlyer(images.feed, spec, key, renderOptions(images));
          try {
            blobs[key] = await canvasToPngBlob(canvas);
          } finally {
            releaseCanvas(canvas);
          }
        } catch {
          // Still: der Knopf rechnet dann beim Tippen selbst und zeigt den Fehler.
          return;
        }
      }
    }, PRERENDER_DEBOUNCE_MS);
    return () => { alive = false; window.clearTimeout(timeout); };
    // `format` bewusst nicht: ein Formatwechsel aendert den Inhalt nicht.
  }, [images, spec]);

  // Ein liegengebliebener Export gehoert zu den alten Angaben. Aendert sich
  // etwas, darf der Knopf „Jetzt speichern“ nicht die alte Fassung liefern.
  useEffect(() => { setPendingShare(null); }, [images, spec]);

  const handleExport = async (target: FlyerFormat) => {
    if (!images) return;
    setExportError(null);
    setPendingShare(null);
    const filename = flyerFilename(spec, target);
    const ready = readyRef.current;
    let blob = ready && ready.spec === spec ? ready.blobs[target] : undefined;
    try {
      if (!blob) {
        // Noch nicht vorab fertig: jetzt rechnen. Auf iOS kann dabei die Geste
        // verfallen — dann bleibt der Blob und ein zweiter Knopf teilt ihn.
        setExporting(target);
        const canvas = await renderFlyer(images.feed, spec, target, renderOptions(images));
        try {
          blob = await canvasToPngBlob(canvas);
        } finally {
          releaseCanvas(canvas);
        }
      }
      await saveBlob(blob, filename, SHARE_TITLE, { throwOnGestureLoss: true });
    } catch (error) {
      if (error instanceof ShareGestureError && blob) {
        setPendingShare({ blob, filename, label: FORMAT_LABEL[target] });
      } else {
        setExportError(describeError(error, 'export'));
      }
    } finally {
      setExporting(null);
    }
  };

  const handlePendingShare = async () => {
    if (!pendingShare) return;
    const { blob, filename } = pendingShare;
    setPendingShare(null);
    try {
      // Ohne `throwOnGestureLoss`: scheitert es wieder, greift der Download-Link.
      await saveBlob(blob, filename, SHARE_TITLE);
    } catch (error) {
      setExportError(describeError(error, 'export'));
    }
  };

  const applyPreset = (preset: FlyerPreset) => {
    const presetTitles = FLYER_PRESETS.map(p => p.title).filter(Boolean);
    update({
      date: nextWeekday(preset.weekday),
      time: preset.time,
      // Fester Titel (U21) setzen; beim Wechsel zurueck den U21-Titel nicht
      // stehen lassen, sondern wieder das Thema anbieten.
      title: preset.title ?? (presetTitles.includes(spec.title) ? theme.trim() : spec.title),
    });
  };

  const presetActive = (preset: FlyerPreset) => {
    const date = parseIsoDate(spec.date);
    return Boolean(date) && date!.getDay() === preset.weekday && spec.time === preset.time;
  };

  const previewLabel = [
    `Vorschau ${FORMAT_LABEL[format]}`,
    spec.title.trim() || 'ohne Titel',
    spec.subtitle.trim(),
    formatFlyerDay(spec.date),
    formatFlyerTime(spec.time),
    spec.street.trim(),
    spec.city.trim(),
  ].filter(Boolean).join(' · ');

  const exportReady = Boolean(images) && !exporting;
  const logoMin = spec.logo === 'none' ? 0 : FLYER_LOGO_MIN_WIDTH[spec.logo];
  const logoPercent = Math.round(clampLogoWidth(spec.logoWidth, spec.logo) * 100);
  // Rohbild zum gerade gezeigten Format; ohne eigenes Bild das Feed-Bild.
  const rawKey: FlyerFormat = format !== 'feed' && sources[format] ? format : 'feed';
  const rawImage = sources[rawKey] ?? sources.feed;

  const mountPreview = (element: React.ReactElement) => previewTarget ? createPortal(element, previewTarget) : element;

  return (
    <div className="w-full max-w-[1400px] pb-8">
      <header className="studio-flyer-heading svt-stagger">
        <button
          type="button"
          onClick={onBack}
          className="svt-press t-rail -ml-1 inline-flex min-h-[44px] items-center gap-2 px-1 text-black/55 hover:text-black"
        >
          <ChevronLeft size={14} aria-hidden="true" /> Zurück zum Bild · Motiv ändern
        </button>
        <h1 className="t-titel mt-4 text-[clamp(2.25rem,5vw,3.75rem)] text-black">
          Dein Flyer-Entwurf.
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-black/65">
          Die Vorschau zeigt, wie Motiv, Schrift und Logo zusammenspielen. Bei einer Bildänderung bleibt dein Textlayout erhalten. Prüfe Titel, Termin und Ort, bevor du den Flyer herunterlädst.
        </p>
        <p className="mt-2 max-w-2xl text-[14px] text-black/55">
          Optional: Das Bild lässt sich auch ohne Flyer herunterladen — unten in der Vorschau oder zurück im Bild-Schritt.
        </p>
      </header>

      <div className="studio-flyer-grid grid gap-10 lg:items-start lg:gap-12">
        <div className="studio-flyer-controls svt-stagger order-last space-y-8 lg:order-none">
          <RailSection index={1} label="Termin">
            <div role="group" aria-label="Vorlage" className="grid gap-3 sm:grid-cols-2">
              {FLYER_PRESETS.map(preset => {
                const on = presetActive(preset);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => applyPreset(preset)}
                    className={`svt-press flex min-h-[56px] items-center justify-between gap-4 border px-4 py-3 text-left transition-colors duration-200 ${
                      on ? 'border-svt-green bg-svt-cream' : 'border-svt-green/20 bg-white/60 hover:border-svt-green/50'
                    }`}
                  >
                    <span className="t-untertitel text-sm">{preset.label}</span>
                    <CheckMark on={on} />
                  </button>
                );
              })}
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="flyer-date" className="t-rail mb-2 block text-black/70">Datum</label>
                <input id="flyer-date" type="date" value={spec.date} onChange={e => update({ date: e.target.value })} className={INPUT_CLASS} />
              </div>
              <div>
                <label htmlFor="flyer-time" className="t-rail mb-2 block text-black/70">Uhrzeit</label>
                <input id="flyer-time" type="time" value={spec.time} onChange={e => update({ time: e.target.value })} className={INPUT_CLASS} />
              </div>
            </div>
          </RailSection>

          <RailSection index={2} label="Text">
            <div className="space-y-4">
              <div>
                <label htmlFor="flyer-title" className="t-rail mb-2 block text-black/70">Titel</label>
                <textarea
                  id="flyer-title"
                  rows={2}
                  value={spec.title}
                  onChange={e => update({ title: e.target.value })}
                  placeholder="z. B. SALBUNG"
                  maxLength={60}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor="flyer-subtitle" className="t-rail mb-2 block text-black/70">Untertitel / Teil (optional)</label>
                <input
                  id="flyer-subtitle"
                  type="text"
                  value={spec.subtitle}
                  onChange={e => update({ subtitle: e.target.value })}
                  placeholder="z. B. TEIL II"
                  maxLength={60}
                  className={INPUT_CLASS}
                />
              </div>
              <p className="text-[13px] text-black/55">Titel: Zeilenumbrüche sind möglich. Groß-/Kleinschreibung kannst du bei Schrift & Feinschliff wählen.</p>
            </div>
          </RailSection>

          <RailSection index={3} label="Adresse">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="flyer-street" className="t-rail mb-2 block text-black/70">Straße</label>
                <input id="flyer-street" type="text" autoComplete="street-address" value={spec.street} onChange={e => update({ street: e.target.value })} className={INPUT_CLASS} />
              </div>
              <div>
                <label htmlFor="flyer-city" className="t-rail mb-2 block text-black/70">Ort</label>
                <input id="flyer-city" type="text" value={spec.city} onChange={e => update({ city: e.target.value })} className={INPUT_CLASS} />
              </div>
            </div>
          </RailSection>

          <details className="bildraum-advanced">
            <summary>Schrift, Logo und Feinschliff</summary>
            <div className="bildraum-advanced-fields">
          <RailSection index={4} label="Titel">
            <div className="space-y-6">
              <div>
                <p className="t-rail mb-2 text-black/70">Schrift</p>
                <div className="flyer-typography-grid" role="group" aria-label="Titelschrift">
                  {TITLE_STYLES.map(style=>{const font=TITLE_FONT[style];return <button type="button" className="flyer-font-option" key={style} aria-pressed={spec.style===style} aria-label={font.label} onClick={()=>update({style,titleTracking:undefined})}>
                    <span className="flyer-font-sample" style={{fontFamily:font.family,fontWeight:font.weight,letterSpacing:font.tracking+'em'}}>{style==='highlight'||style==='condensed'?'LICHT':'Licht'}</span>
                    <strong>{font.label}</strong><small>{font.character}</small>
                  </button>})}
                </div>
                <p className="mt-2 text-[13px] text-black/55">Echte lokal geladene Schriften. Montserrat Bold und Bebas Neue bleiben die Markenschriften; die übrigen sind passende kreative Varianten.</p>
              </div>
              <div>
                <p className="t-rail mb-2 text-black/70">Schreibweise</p>
                <SegmentGroup label="Schreibweise" value={spec.titleCase??'upper'} onChange={titleCase=>update({titleCase})} options={[{key:'upper',label:'GROSS'},{key:'original',label:'Wie eingegeben'}]}/>
              </div>
              <div>
                <p className="t-rail mb-2 text-black/70">Ausrichtung Titel</p>
                <SegmentGroup label="Ausrichtung Titel" value={spec.titleAlign??'center'} onChange={titleAlign=>update({titleAlign})} options={[{key:'left',label:'Links'},{key:'center',label:'Mitte'},{key:'right',label:'Rechts'}]}/>
              </div>
              <div>
                <label htmlFor="title-tracking" className="t-rail block text-black/70">Buchstabenabstand <span className="normal-case">{typeof spec.titleTracking==='number'?spec.titleTracking+' %':'Schriftstandard'}</span></label>
                <div className="flex items-center gap-3"><input id="title-tracking" type="range" min="-2" max="20" step="1" value={spec.titleTracking??Math.round(TITLE_FONT[spec.style].tracking*100)} onChange={e=>update({titleTracking:Number(e.currentTarget.value)})} className="flex-1 accent-svt-green min-h-11"/><button type="button" className="min-h-11 px-2 text-sm underline" onClick={()=>update({titleTracking:undefined})}>Standard</button></div>
              </div>
              <div>
                <p className="t-rail mb-2 text-black/70">Titelfarbe</p>
                <div className="flyer-title-colors" role="group" aria-label="Titelfarbe">
                  {TITLE_COLOR_KEYS.map(color=><button type="button" key={color} aria-pressed={(spec.titleColor??'auto')===color} aria-label={TITLE_COLORS[color].label} onClick={()=>update({titleColor:color})}><span style={{background:TITLE_COLORS[color].hex||'linear-gradient(135deg,#fff 50%, #171717 50%)'}} aria-hidden="true"/>{TITLE_COLORS[color].label}</button>)}
                </div>
                <p className="mt-2 text-[13px] text-black/55">Die Farbe betrifft nur den Titel. Prüfe den Kontrast in der Vorschau; Logo, Untertitel und Termin behalten die bisherige Tonwahl.</p>              </div>
            </div>
          </RailSection>

          <RailSection index={5} label="Logo">
            <div className="space-y-6">
              <SegmentGroup
                label="Logo-Variante"
                value={spec.logo}
                onChange={logo => update({ logo, logoWidth: clampLogoWidth(spec.logoWidth, logo) })}
                options={[
                  { key: 'dach-wortmarke', label: 'Dach + Wortmarke' },
                  { key: 'dach', label: 'Nur Dach' },
                  { key: 'gestapelt', label: 'Wortmarke gestapelt' },
                  { key: 'none', label: 'Kein Logo' },
                ]}
              />
              {spec.logo !== 'none' && (
                <>
                  <div>
                    <label htmlFor="flyer-logo-size" className="t-rail mb-2 block text-black/70">Größe</label>
                    <div className="flex min-h-[44px] items-center gap-3">
                      <input
                        id="flyer-logo-size"
                        type="range"
                        min={Math.ceil(logoMin * 100)}
                        max={Math.round(FLYER_LOGO_MAX_WIDTH * 100)}
                        step={1}
                        value={logoPercent}
                        onChange={e => update({ logoWidth: clampLogoWidth(Number(e.target.value) / 100, spec.logo) })}
                        aria-valuetext={`${logoPercent} Prozent der Breite`}
                        className="flex-1 accent-svt-green"
                      />
                      <span className="tabular w-12 text-right text-[13px] text-black/70">{logoPercent} %</span>
                    </div>
                    <p className="mt-2 text-[13px] text-black/55">Kleiner als die Mindestgröße der Markenrichtlinie geht nicht.</p>
                  </div>
                  <div>
                    <p className="t-rail mb-2 text-black/70">Position</p>
                    <SegmentGroup
                      label="Logo-Position"
                      value={spec.logoPosition}
                      onChange={logoPosition => update({ logoPosition })}
                      options={[{ key: 'left', label: 'Oben links' }, { key: 'center', label: 'Oben mittig' }, { key: 'right', label: 'Oben rechts' }]}
                    />
                  </div>
                  <p className="text-[13px] text-black/55">Das Logo wird nie eingefärbt: Schwarz oder Weiß, je nach Textfarbe.</p>
                </>
              )}
            </div>
          </RailSection>

          <RailSection index={6} label="Fußzeile">
            <div className="space-y-6">
              <div>
                <p className="t-rail mb-2 text-black/70">Schreibweise</p>
                <SegmentGroup
                  label="Schreibweise der Fußzeile"
                  value={spec.footerCase}
                  onChange={footerCase => update({ footerCase })}
                  options={[{ key: 'upper', label: 'GROSS' }, { key: 'normal', label: 'Normal' }]}
                />
              </div>
              <div>
                <p className="t-rail mb-2 text-black/70">Größe</p>
                <SegmentGroup
                  label="Größe der Fußzeile"
                  value={spec.footerSize}
                  onChange={footerSize => update({ footerSize })}
                  options={[{ key: 's', label: 'S' }, { key: 'm', label: 'M' }, { key: 'l', label: 'L' }]}
                />
              </div>
            </div>
          </RailSection>

          <RailSection index={7} label="Farbe">
            <SegmentGroup
              label="Textfarbe"
              value={spec.tone}
              onChange={tone => update({ tone })}
              options={[{ key: 'auto', label: 'Auto' }, { key: 'light', label: 'Hell' }, { key: 'dark', label: 'Dunkel' }]}
            />
            <p className="mt-2 text-[13px] text-black/55">Auto wählt je nach Helligkeit des Bildes hinter Logo und Text.</p>
          </RailSection>
            </div>
          </details>
        </div>

        {/* Die Buehne — wie im Bild-Schritt die dunkle Flaeche fuer das Ergebnis.
            Auf schmalen Bildschirmen ueber dem Formular, damit man beim Tippen
            sieht, was passiert; dort auch niedriger, damit Felder sichtbar bleiben. */}
        {mountPreview(<section id="bildraum-flyer-preview" aria-label="Layout-Vorschau" tabIndex={-1} className="bildraum-preview-body svt-deep svt-rise order-first overflow-hidden lg:sticky lg:top-28 lg:order-none">
          <div role="group" aria-label="Format" className="flex items-center gap-1 overflow-x-auto border-b border-white/10 px-3 py-3 md:px-5">
            {FORMATS.map(key => {
              const on = format === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFormat(key)}
                  className={`svt-press t-rail flex min-h-[44px] shrink-0 items-center px-3 ${
                    on ? 'bg-svt-cream text-svt-green' : 'text-svt-cream/60 hover:text-svt-cream'
                  }`}
                >
                  {FORMAT_LABEL[key]}
                </button>
              );
            })}
          </div>

          <section aria-label="Titel platzieren" className="bildraum-flyer-quick">
            <h2>Titel platzieren</h2>
            <p>Verdeckt der Titel einen wichtigen Teil des Motivs? Schiebe ihn höher oder tiefer, oder verkleinere ihn.</p>
            <div className="bildraum-flyer-quick-row">
              <div className="bildraum-flyer-setting">
                <label htmlFor="flyer-title-height">Position im Bild</label>
                <div className="bildraum-quick-buttons" role="group" aria-label="Lage des Titels">
                  {(['top','middle','bottom'] as const).map((position,i) => <button key={position} type="button"
                    aria-pressed={spec.titleVertical === undefined && spec.titlePosition === position}
                    onClick={() => update({titlePosition:position,titleVertical:undefined})}>{['Oben','Mitte','Unten'][i]}</button>)}
                </div>
                <input id="flyer-title-height" type="range" min="0" max="100" step="1"
                  value={spec.titleVertical ?? ({top:0,middle:50,bottom:75}[spec.titlePosition])}
                  onChange={event => update({titleVertical:Number(event.currentTarget.value)})} />
                <div className="bildraum-slider-hints"><span>Höher</span><span>Tiefer</span></div>
              </div>
              <div className="bildraum-flyer-setting">
                <label htmlFor="flyer-title-size">Textgröße <strong>{spec.titleSize === 'auto' ? 'Auto' : spec.titleSize + ' %'}</strong></label>
                <button type="button" className="bildraum-size-auto" aria-pressed={spec.titleSize === 'auto'}
                  onClick={() => update({titleSize:'auto'})}>Automatisch anpassen</button>
                <input id="flyer-title-size" type="range" min="50" max="100" step="1"
                  value={spec.titleSize === 'auto' ? 100 : spec.titleSize}
                  onChange={event => update({titleSize:Number(event.currentTarget.value)})} />
                <div className="bildraum-slider-hints"><span>Kleiner</span><span>Größer</span></div>
              </div>
            </div>
          </section>

          <div className="bildraum-flyer-canvas flex min-h-[320px] items-center justify-center p-5 md:p-8">
            {loadError ? (
              <p role="alert" className="max-w-sm text-center text-[15px] leading-relaxed text-svt-cream/85">{loadError}</p>
            ) : (
              <>
                {!previewSize && <p className="t-rail text-svt-cream/60" role="status">Vorschau wird gezeichnet …</p>}
                <canvas
                  ref={previewRef}
                  role="img"
                  aria-label={previewLabel}
                  className={`${previewSize ? 'block' : 'hidden'} h-auto max-h-[50vh] w-auto lg:max-h-[70vh] max-w-full outline outline-1 outline-white/15`}
                  style={previewSize ? { aspectRatio: `${previewSize[0]} / ${previewSize[1]}` } : undefined}
                />
              </>
            )}
          </div>
          {format === 'story' && images && !images.story && !loadError && (
            <p className="px-5 pb-4 text-[13px] text-svt-cream/70 md:px-8">
              {ownFailed.story
                ? 'Das eigene 9:16-Bild konnte nicht geladen werden. Ersatzweise steht das Feed-Bild mittig, oben und unten mit einem Verlauf aus seinen Randfarben aufgefüllt.'
                : 'Kein eigenes 9:16-Bild vorhanden: das Feed-Bild steht mittig, oben und unten mit einem Verlauf aus seinen Randfarben aufgefüllt.'}
            </p>
          )}
          {format === 'banner' && images && !images.banner && !loadError && (
            <p className="px-5 pb-4 text-[13px] text-svt-cream/70 md:px-8">
              {ownFailed.banner
                ? 'Das eigene 16:9-Bild konnte nicht geladen werden. Ersatzweise wird das Feed-Bild auf 16:9 beschnitten.'
                : 'Kein eigenes 16:9-Bild vorhanden: das Feed-Bild wird auf 16:9 beschnitten, oben und unten fällt ein Teil weg.'}
            </p>
          )}
          {renderError && (
            <p role="alert" className="mx-5 mb-4 border-l-2 border-svt-sand px-4 py-2 text-[13px] text-svt-cream/85 md:mx-8">{renderError}</p>
          )}

          <div className="space-y-3 border-t border-white/10 px-5 py-5 md:px-8">
            {exportError && (
              <p role="alert" className="border-l-2 border-svt-sand px-4 py-2 text-[13px] text-svt-cream/85">{exportError}</p>
            )}
            {pendingShare && (
              // iOS hat die Geste verworfen, das PNG ist aber fertig — ein
              // zweites Tippen oeffnet den Teilen-Dialog sofort.
              <div role="status" className="border-l-2 border-svt-sand px-4 py-3">
                <p className="text-[13px] text-svt-cream/85">{pendingShare.label} ist fertig. Ein Tippen noch, dann öffnet sich der Dialog zum Speichern.</p>
                <button
                  type="button"
                  onClick={handlePendingShare}
                  className="svt-press t-rail mt-3 inline-flex min-h-[44px] items-center gap-2 bg-svt-sand px-4 text-svt-green hover:bg-svt-cream"
                >
                  <Download size={13} aria-hidden="true" /> Jetzt speichern/teilen
                </button>
              </div>
            )}
            {FORMATS.map(key => (
              <button
                key={key}
                type="button"
                onClick={() => handleExport(key)}
                disabled={!exportReady}
                aria-busy={exporting === key}
                className={`svt-press group t-rail flex min-h-[48px] w-full items-center justify-between px-5 ${
                  key === 'feed'
                    ? 'bg-svt-cream text-svt-green hover:bg-white'
                    : 'border border-svt-cream/40 text-svt-cream hover:border-svt-cream'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {exporting === key ? 'Wird erstellt …' : `${FORMAT_LABEL[key]} herunterladen`}
                <Download size={14} aria-hidden="true" className="transition-transform duration-200 ease-svt-out group-hover:translate-y-0.5" />
              </button>
            ))}
            {/* Der Flyer ist ein Angebot, kein Pflichtschritt: wer nur das Bild
                will, bekommt es hier ueber denselben Weg wie im Bild-Schritt. */}
            <RawImageDownload
              image={rawImage}
              formatKey={rawKey}
              isDemoMode={isDemoMode}
              className="svt-press group t-rail flex min-h-[48px] w-full items-center justify-between px-5 text-svt-cream/75 underline-offset-4 hover:text-svt-cream hover:underline"
            >
              Nur das Bild herunterladen
              <Download size={14} aria-hidden="true" />
            </RawImageDownload>
          </div>
        </section>)}
      </div>
    </div>
  );
};

export default FlyerWorkspace;
