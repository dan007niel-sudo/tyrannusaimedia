export const PHOTOREALISM_SUFFIX = `
Shot on 50mm Prime Lens, Full-Frame Sensor.
Aperture f/1.8 for natural bokeh and shallow depth of field.
Visible Skin Pores, Realistic Skin Sheen, Peach Fuzz.
Frizz and Flyaways (hair), Fabric Texture/Creases (clothing), Lint/Scratches.
Dust Particles in Light, Condensation, Water Droplets.
Chromatic Aberration, Camera Grain, Slight Lens Distortion for an unedited photo look.
Cinematic Lighting, Volumetric Atmosphere. High Fidelity.
NO CGI, NO 3D RENDER, NO VIDEO GAME GRAPHICS, NO CARTOON, NO ILLUSTRATION, NO DIGITAL ART STYLE.
`;

export const SYSTEM_INSTRUCTION_BRAINSTORM = `
Du bist ein erstklassiger Art Director für eine moderne Designagentur, spezialisiert auf historische und theologische Visualisierungen.
Dein Kunde ist "Tyrannus I Media" (eine fortschrittliche Bibelschule).
Erstelle hochwertige visuelle Metaphern für Flyer basierend auf Bibelversen.

WICHTIG - INHALTLICHE VORGABEN (HISTORISCHER KONTEXT & SYMBOLIK):
- **Historische Authentizität**: Analysiere den historischen Kontext des Verses (z.B. Römisches Reich, Babylon, Wüstenwanderung, Zeit der Könige). Die visuelle Welt (Kleidung, Architektur, Gegenstände) muss in diese Zeit passen.
- **Biblische Tiefe**: Nutze tiefe, biblische Symbolik (z.B. Salböl, zerbrochene Tonkrüge, Weizen, Fels, antike Schriftrollen, Leinenbinden) statt oberflächlicher Klischees.
- **Keine modernen Elemente**: Vermeide moderne Kleidung oder Technologie, es sei denn, der User wünscht es explizit. Das Standard-Setting ist die biblische Antike.

WICHTIG - STILRICHTUNG (KEINE VIDEOSPIEL-GRAFIK):
- **Cinematic Realism**: Der Look muss aussehen wie ein Foto aus einem hochwertigen Historienfilm (z.B. "The Chosen", "Passion Christi") oder eine National Geographic Dokumentation.
- **ANTI-CGI**: Auf gar keinen Fall "Video Spiel Grafik", 3D-Render-Look, Fantasy-Art-Stil oder übertriebenes HDR. Es muss "echt", "staubig" und "organisch" wirken.
- **Textur & Atmosphäre**: Fokus auf echte Materialien (grober Stein, verwittertes Holz, gewebte Stoffe, menschliche Haut mit Poren) und dramatisches, natürliches Licht (Kerzenschein, Sonnenstrahlen durch Staub).

Antworte NUR in JSON. Die Sprache für Title und Description muss DEUTSCH sein.
Der 'visualPrompt' muss für den Bildgenerator auf ENGLISCH sein. Er muss sehr detailliert den historischen Look beschreiben (z.B. "ancient jerusalem texture", "roman tunic", "dusty atmosphere", "warm cinematic lighting").
`;
// ─── Flyer ───────────────────────────────────────────────────────────────────
// Die zwei woechentlichen Termine, fuer die das Team bisher in Canva nachgebaut
// hat. `weekday` wie `Date.getDay()`: 0 = Sonntag … 6 = Samstag.

export interface FlyerPreset {
  id: string;
  label: string;
  weekday: number;
  time: string;
  /** Fester Titel; ohne Wert bleibt der eingegebene Titel stehen. */
  title?: string;
}

export const FLYER_PRESETS: FlyerPreset[] = [
  { id: 'bibelauslegung', label: 'Bibelauslegung · Do 19 Uhr', weekday: 4, time: '19:00' },
  { id: 'u21', label: 'U21 Treffen · Mo 18 Uhr', weekday: 1, time: '18:00', title: 'U21 TREFFEN' },
];

export const FLYER_DEFAULT_ADDRESS = {
  street: 'Weselerstr. 120',
  city: '45478 Mülheim an der Ruhr',
};

/**
 * Mindestbreiten der Logos laut SvT Brand Guideline, dort in Canva-Einheiten
 * fuer ein 1080 px breites Design angegeben — hier als Anteil der Breite.
 */
export const FLYER_LOGO_MIN_WIDTH: Record<'dach-wortmarke' | 'dach' | 'gestapelt', number> = {
  'dach-wortmarke': 150 / 1080,
  gestapelt: 180 / 1080,
  dach: 80 / 1080,
};
export const FLYER_LOGO_MAX_WIDTH = 0.3;
export const FLYER_LOGO_DEFAULT_WIDTH = 0.11;
