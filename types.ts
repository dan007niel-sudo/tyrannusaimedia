export interface Metaphor {
  id: string;
  title: string;
  description: string;
  visualPrompt: string;
}

export type ImageSize = '1K' | '2K' | '4K';

// Supported API Aspect Ratios
export type AspectRatio = '1:1' | '3:4' | '4:3' | '4:5' | '9:16' | '16:9';

export interface GeneratedImages {
  [key: string]: string | null;
}

export interface GeneratedImageErrors {
  [key: string]: {
    message: string;
    errorType: string;
    retryable: boolean;
  };
}

export interface GenerationState {
  step: 'input' | 'brainstorm' | 'result' | 'flyer' | 'motion';
  isGenerating: boolean;
  error: string | null;
}

// ─── Bewegtbild (Stufe „Ambient") ────────────────────────────────────────────

/**
 * `atem` und `licht` sind cosinus-periodisch und schliessen die Schleife
 * bit-genau. `pushin` ist linear und wird per Ueberblendung geschlossen,
 * `staub` kostet etwa das Doppelte an Renderzeit — beide sind deshalb nicht
 * vorausgewaehlt.
 */
export type MotionPreset = 'atem' | 'licht' | 'pushin' | 'staub';

/** feed = 4:5 unbeschnitten, story = 9:16 mit Auffüller, banner = 16:9 (Beschnitt). */
export type MotionFormat = 'feed' | 'story' | 'banner';

export interface MotionResult {
  format: MotionFormat;
  label: string;
  width: number;
  height: number;
  duration: number;
  seconds: number;
  url: string;
  publicUrl: string | null;
}

export interface MotionJob {
  jobId: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: { done: number; total: number; current: string | null };
  presets: MotionPreset[];
  results: MotionResult[];
  error: string | null;
}

export interface MotionSettings {
  presets: MotionPreset[];
  formats: MotionFormat[];
  duration: number;
  /** Vertikale Lage des 16:9-Ausschnitts, 0 = oben, 1 = unten. */
  bannerOffset: number;
}

// ─── Flyer (Titel, Termin, Adresse auf dem KI-Bild) ──────────────────────────

export type FlyerTitleStyle = 'brand' | 'highlight' | 'serif' | 'modern' | 'minimal' | 'black' | 'condensed' | 'editorial' | 'displaySerif';
export type FlyerLogo = 'dach-wortmarke' | 'dach' | 'gestapelt' | 'none';

export interface FlyerSpec {
  title: string;
  subtitle: string;
  /** ISO `yyyy-mm-dd`. */
  date: string;
  /** `HH:MM`. */
  time: string;
  street: string;
  city: string;
  /** brand = Montserrat Bold (Guideline-Titel), highlight = Bebas Neue, serif = Lora. */
  style: FlyerTitleStyle;
  titleCase?: 'upper'|'original';
  titleAlign?: 'left'|'center'|'right';
  titleTracking?: number; // percent of font size; omitted = preset
  titleColor?: import('./utils/typography').TitleColor;
  tone: 'auto' | 'light' | 'dark';
  logo: FlyerLogo;
  /** Logobreite als Anteil der Flyerbreite (Banner: der Hoehe). */
  logoWidth: number;
  logoPosition: 'center' | 'left' | 'right';
  /** `auto` = groesste passende Schrift; Zahl = 50–100 % davon. */
  titleSize: 'auto' | number;
  titlePosition: 'top' | 'middle' | 'bottom';
  /** Optional: 0–100 zwischen Logo-Schutzzone und Fußzeile. */
  titleVertical?: number;
  footerCase: 'upper' | 'normal';
  footerSize: 's' | 'm' | 'l';
}

/** Ausgangsbilder des Flyer-Schritts; `story`/`banner` nur, wenn ein eigenes Bild in diesem Format existiert. */
export interface FlyerSources {
  feed: string;
  story: string | null;
  /** Fehlt in Entwuerfen vor dem Banner-Export. */
  banner?: string | null;
}

export type ImageEditMode = "artwork" | "flyer";
export interface ImageRevision { image: string; instruction: string; ratio?: AspectRatio; parent?:number; }

export interface AppData {
  galleryStyleId?: string;
  galleryOutput?: 'poster'|'editable';
  entryMode?: "direct" | "inspiration" | "upload";
  directRatio?: AspectRatio;
  directReferencePurpose?: "logo" | "visual";
  imageEditMode?: ImageEditMode;
  imageVersions?: Record<string, ImageRevision[]>;
  /** Original upload aspect ratio, including unsupported ratios. */
  importedDimensions?: {width:number;height:number;exact:boolean;ratio:AspectRatio};
  editReference?: string | null;
  editReferencePurpose?: "logo" | "visual";
  verse: string;
  theme: string;
  userVision: string; // Specific user requests
  referenceImage: string | null; // Base64 string of uploaded reference image
  styleMode: 'classic' | 'modern' | 'illustrated';
  metaphors: Metaphor[];
  selectedMetaphorId: string | null;
  generatedImages: GeneratedImages; 
  generatedImageErrors: GeneratedImageErrors;
  editPrompts: Record<string, string>;
  imageSize: ImageSize;
  // Configuration for generation
  selectedFormats: {
    feed: boolean;   // 4:5
    story: boolean;  // 9:16
    banner: boolean; // 16:9
    custom: boolean; // Custom toggle
  };
  customRatio: AspectRatio; // The specific ratio for 'custom'
  /** Zuletzt eingestellter Flyer. Fehlt in aelteren Entwuerfen. */
  flyer?: FlyerSpec;
}
