import { createPortal } from 'react-dom';
import React, { useEffect, useState, useRef } from 'react';
import { apiUrl } from '../services/apiBase';
import { AppData, AspectRatio, ImageSize } from '../types';
import { AlertCircle, ChevronLeft, Download, Layout, Monitor, Smartphone, Square, Mic, ImagePlus, Undo2 } from 'lucide-react';
import { editImage, extractAppError } from '../services/geminiService';
import { dataUriToBlob, saveBlob } from '../utils/saveFile';
import { inspectImage } from '../utils/imageWorkflow';
import ErrorDisplay, { AppError } from './ErrorDisplay';

interface ImageWorkspaceProps {
  data: AppData;
  setData: React.Dispatch<React.SetStateAction<AppData>>;
  onBack: () => void;
  isDemoMode?: boolean;
  previewTarget?: HTMLDivElement | null;
  /** Zugangswort fehlt/veraltet → App zeigt das Zugangstor. */
  onAccessDenied?: () => void;
  /** Meldet das gerade gezeigte Format — der Flyer-Schritt startet mit genau diesem Bild. */
  onActiveKeyChange?: (key: string) => void;
  referenceAllowed?: boolean;
  onBusyChange?: (value:boolean) => void;
}

/**
 * Ein Bild fuer alle drei Download-Wege — Link, Formular, Knopf. Welcher Weg
 * greift, entscheidet die Herkunft des Bildes (gespeicherte URL, eingebettete
 * Daten, Vorschau); siehe PR #2/#3. Fuer den Nutzer muss es derselbe Knopf sein.
 */
const DOWNLOAD_CLASS =
  'edit-download svt-press group flex w-full items-center justify-between border border-svt-green bg-svt-green px-6 py-5 text-svt-cream hover:border-black hover:bg-black md:px-7';

const RailLabel: React.FC<{ index: number; children: React.ReactNode }> = ({ index, children }) => (
  <p className="t-rail flex items-center gap-3 text-svt-green">
    <span className="tabular shrink-0">{String(index).padStart(2, '0')}</span>
    <span className="block h-px w-6 shrink-0 bg-current" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

const ImageWorkspace: React.FC<ImageWorkspaceProps> = ({ data, setData, onBack, isDemoMode = false, onAccessDenied, onActiveKeyChange, previewTarget, referenceAllowed=true, onBusyChange }) => {
  // Determine initial view based on what's available
  const availableKeys = Object.keys(data.generatedImages).filter(k => data.generatedImages[k] !== null);
  const [activeKey, setActiveKey] = useState<string>(availableKeys[0] || 'feed');

  const editPrompt = data.editPrompts?.[activeKey] ?? '';
  const [isEditing, setIsEditing] = useState(false);
  const busyRef=useRef(false);
  const [editSize,setEditSize]=useState<ImageSize>(data.imageSize);
  const [compare,setCompare]=useState(false);
  const [confirmedRatio,setConfirmedRatio]=useState<AspectRatio|null>(null);
  const [refError,setRefError]=useState('');
  const [readingReference,setReadingReference]=useState(false);
  const [editError, setEditError] = useState<AppError | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Voller Entwicklungseffekt beim ersten Erscheinen und nach einer
  // Bearbeitung — dann ist wirklich ein neues Bild entstanden. Beim blossen
  // Formatwechsel die kurze Fassung: wer zwischen Feed und Story hin- und
  // herschaltet, soll nicht jedes Mal eine halbe Sekunde warten.
  const [fullDevelop, setFullDevelop] = useState(true);

  const currentImage = data.generatedImages[activeKey];
  const revisions=data.imageVersions?.[activeKey] ?? (currentImage?[{image:currentImage,instruction:'Ausgangsbild'}]:[]);
  const activeVersion=revisions.reduce((last,v,i)=>v.image===currentImage?i:last,-1);
  const original=revisions[0]?.image;
  const displayedImage=compare&&original?original:currentImage;
  const unsupported=Boolean(data.importedDimensions&&!data.importedDimensions.exact&&activeVersion<=0);
  const restoreVersion=(image:string)=>{
    if(busyRef.current)return;
    setCompare(false);setConfirmedRatio(null);setEditError(null);setDownloadError(null);
    setData(prev=>({...prev,generatedImages:{...prev.generatedImages,[activeKey]:image}}));
  };
  const uploadReference=async (file?:File)=>{
    if(!file || !referenceAllowed || busyRef.current)return;
    setRefError('');
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){setRefError('Bitte JPG, PNG oder WebP bis 5 MB wählen.');return;}
    setReadingReference(true);
    try {
      const url=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
      await inspectImage(url);
      setData(p=>({...p,editReference:url,editReferencePurpose:p.editReferencePurpose??'logo'}));
    } catch {setRefError('Die Referenz konnte nicht geöffnet werden.');}
    finally {setReadingReference(false);}
  };
  const currentGenerationError = data.generatedImageErrors[activeKey];
  const failedKeys = Object.keys(data.generatedImageErrors || {});

  useEffect(() => {
    if (!availableKeys.includes(activeKey)) {
      setActiveKey(availableKeys[0] || 'feed');
    }
  }, [availableKeys.join('|'), activeKey]);

  useEffect(() => {
    onActiveKeyChange?.(activeKey);
  }, [activeKey, onActiveKeyChange]);

  const getDownloadFilename = (mimeType = 'image/png') => {
    const extension = mimeType === 'image/jpeg'
      ? 'jpg'
      : mimeType === 'image/webp'
        ? 'webp'
        : mimeType === 'image/svg+xml'
          ? 'svg'
          : 'png';
    return `tyrannus-media-${activeKey}-${Date.now()}.${extension}`;
  };

  const localDemoDownload = isDemoMode && currentImage?.startsWith('/brand/studio/');
  const currentDownloadHref = localDemoDownload ? currentImage : currentImage?.startsWith('https://')
    ? `${apiUrl('/api/download-image')}?${new URLSearchParams({
        url: currentImage,
        filename: getDownloadFilename(),
      }).toString()}`
    : null;

  const handleEmbeddedImageDownload = async () => {
    if (!currentImage) return;
    setDownloadError(null);

    try {
      const blob = dataUriToBlob(currentImage);
      await saveBlob(blob, getDownloadFilename(blob.type), 'Tyrannus Media Bild');
    } catch {
      setDownloadError('Das Bild konnte nicht gespeichert werden. Bitte versuche es erneut.');
    }
  };

  const handleEdit = async () => {
    if (busyRef.current || readingReference || isDemoMode || !editPrompt.trim() || !currentImage || compare || (unsupported && !confirmedRatio)) return;
    busyRef.current=true;setIsEditing(true);onBusyChange?.(true);setEditError(null);
    try {
      const ratios = {feed:'4:5', story:'9:16', banner:'16:9'} as const;
      const aspectRatio = confirmedRatio ?? revisions[activeVersion]?.ratio ?? (activeKey === 'custom' ? data.customRatio : ratios[activeKey as keyof typeof ratios]);
      if(!aspectRatio)throw new Error('Das Bildformat konnte nicht bestimmt werden.');
      const newImage = await editImage(currentImage, editPrompt.trim(), {
        editMode:data.imageEditMode??'artwork', aspectRatio, imageSize:editSize,
        referenceImage:referenceAllowed?data.editReference:null,referencePurpose:data.editReferencePurpose??'logo'
      });
      if(typeof newImage!=='string'||!newImage)throw new Error('Die KI hat kein Bild zurückgegeben.');
      if(newImage===currentImage)throw new Error('Die KI hat dieselbe Bilddatei zurückgegeben. Deine aktuelle Version bleibt unverändert.');
      const dims=await inspectImage(newImage);
      if(dims.ratio!==aspectRatio || !dims.exact) throw new Error('Die KI hat ein unerwartetes Bildformat zurückgegeben. Dein Original bleibt erhalten.');
      setData(prev => {
        if(prev.generatedImages[activeKey]!==currentImage)return prev;
        const versions=prev.imageVersions?.[activeKey]??[{image:currentImage,instruction:'Ausgangsbild'}];
        return {...prev,generatedImages:{...prev.generatedImages,[activeKey]:newImage},
          imageVersions:{...prev.imageVersions,[activeKey]:[...versions,{image:newImage,instruction:editPrompt.trim(),ratio:aspectRatio,parent:Math.max(0,activeVersion)}]},
          editPrompts:{...prev.editPrompts,[activeKey]:''}};
      });
      setFullDevelop(true);setCompare(false);setConfirmedRatio(null);setDownloadError(null);
    } catch(err) {
      const structured=extractAppError(err);
      if(structured.errorType==='ACCESS_DENIED')onAccessDenied?.();
      setEditError(structured);
    } finally {busyRef.current=false;setIsEditing(false);onBusyChange?.(false);}
  };

  const selectFormat = (key: string) => {
    if(busyRef.current)return;setFullDevelop(false);setCompare(false);setConfirmedRatio(null);
    setActiveKey(key);
  };

  const getLabel = (key: string) => {
      switch(key) {
          case 'feed': return { text: 'Feed (4:5)', short: 'Feed', icon: <Layout size={13} aria-hidden="true" /> };
          case 'story': return { text: 'Story (9:16)', short: 'Story', icon: <Smartphone size={13} aria-hidden="true" /> };
          case 'banner': return { text: 'Banner (16:9)', short: 'Banner', icon: <Monitor size={13} aria-hidden="true" /> };
          default: return { text: `Eigenes (${data.customRatio})`, short: 'Eigenes', icon: <Square size={13} aria-hidden="true" /> };
      }
  };

  const activeLabel = revisions[activeVersion]?.ratio ? 'Bild ('+revisions[activeVersion].ratio+')' : getLabel(activeKey).text;
  const canEdit = !isDemoMode && Boolean(editPrompt.trim()) && Boolean(currentImage) && !isEditing && !readingReference && !compare && (!unsupported||Boolean(confirmedRatio));

  // Kurzer Schluessel statt der Bilddaten selbst: eine Data-URI ist mehrere MB
  // lang, und React vergleicht Schluessel bei jedem Rendern. Das Ende der
  // Base64-Kette unterscheidet sich zwischen zwei Bildern praktisch immer.
  const imageKey = currentImage ? `${activeKey}-${currentImage.length}-${currentImage.slice(-24)}` : activeKey;

  const mountPreview = (element: React.ReactElement) => previewTarget ? createPortal(element, previewTarget) : element;

  return (
    <div className="w-full max-w-[1400px] pb-4">
      {/* Kopf wie auf den anderen Screens. Der Zurueck-Knopf sitzt hier und
          nicht mehr absolut ueber der Bildflaeche — dort hat er den
          Vorschau-Hinweis ueberdeckt. */}
      <header className="svt-stagger mb-8 md:mb-10">
        <button
          type="button"
          onClick={onBack} disabled={isEditing}
          className="svt-press t-rail -ml-1 inline-flex min-h-[44px] items-center gap-2 px-1 text-black/55 hover:text-black"
        >
          <ChevronLeft size={14} aria-hidden="true" /> Zurück zum Einstieg
        </button>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <h1 className="t-titel text-[clamp(2.25rem,5vw,3.75rem)] text-black">Dein Arbeitsraum.</h1>
          {(data.verse.trim() || data.theme.trim()) && <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pb-1 text-lg text-black/65">
            {data.verse.trim() && <span className="t-untertitel text-sm text-svt-green">{data.verse}</span>}
            {data.verse.trim() && data.theme.trim() && <span aria-hidden="true" className="text-black/25">·</span>}
            {data.theme.trim() && <em>{data.theme}</em>}
          </p>}
        </div>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-black/70">{data.imageEditMode==='flyer'?'Bearbeite deinen fertigen Flyer gezielt. Alle Bildversionen bleiben lokal erhalten.':'Bearbeite dein Bild im Dialog oder gestalte es im Flyer-Editor mit Titel, Termin und Logo.'}</p>
      </header>

      {(failedKeys.length > 0 || isDemoMode) && (
        <div className="svt-rise mb-6 space-y-3">
          {failedKeys.length > 0 && (
            <div role="status" className="border-l-2 border-black bg-svt-cream px-5 py-4">
              <p className="t-rail flex items-center gap-2 text-black">
                <AlertCircle size={13} aria-hidden="true" /> Teilweise erzeugt
              </p>
              <p className="mt-1.5 text-[14px] leading-relaxed text-black/75">
                {failedKeys.map(key => getLabel(key).text).join(', ')} konnte nicht erzeugt werden. Die erfolgreichen Formate bleiben verfügbar.
              </p>
              <ul className="mt-3 space-y-2 border-t border-black/10 pt-3 text-[13px] leading-relaxed text-black/75">
                {failedKeys.map(key => {
                  const failure = data.generatedImageErrors[key];
                  return (
                    <li key={key}>
                      <strong>{getLabel(key).text}:</strong> {failure.message}
                      {failure.errorType === 'BILLING_REQUIRED' ? ' Es erfolgt kein automatischer erneuter Versuch.' : ''}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {isDemoMode && (
            <div className="border-l-2 border-svt-sand bg-svt-cream px-5 py-4 text-sm leading-relaxed text-svt-green">
              Vorschau-Modus: Du kannst diese Beispielbilder herunterladen und als Flyer gestalten. KI-Bildbearbeitung und Projektspeicherung sind deaktiviert.
            </div>
          )}
        </div>
      )}

      <div className="bildraum-result-grid grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-10">
        {/* Die Buehne. Das eine Mal, an dem die App die volle dunkle Flaeche
            nutzt — die Guideline setzt sie fuer ihre Hoehepunkte ein, und hier
            ist der Hoehepunkt: das fertige Bild. */}
        {mountPreview(<section aria-label="Vorschau" className="bildraum-preview-body svt-deep svt-rise relative flex min-h-[62vh] flex-col overflow-hidden">
          <div className="relative border-b border-white/10">
            <div role="group" aria-label="Format" className="flex items-center gap-1 overflow-x-auto px-3 py-3 md:px-5">
              {availableKeys.map(key => {
                const label = getLabel(key);
                const on = activeKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => selectFormat(key)} disabled={isEditing}
                    className={`svt-press t-rail flex min-h-[40px] shrink-0 items-center gap-2 px-3 ${
                      on ? 'bg-svt-cream text-svt-green' : 'text-svt-cream/60 hover:text-svt-cream'
                    }`}
                  >
                    {label.icon}
                    {/* Auf dem Handy nur der Name: mit Seitenverhaeltnis war der
                        dritte Knopf bei 375 px abgeschnitten („BANNE…"). */}
                    <span className="sm:hidden">{label.short}</span>
                    <span className="hidden sm:inline">{label.text}</span>
                  </button>
                );
              })}
            </div>
            {revisions.length>1&&<div className="edit-comparison flex flex-wrap gap-2 px-3 pb-3">
              <button type="button" disabled={isEditing} aria-pressed={compare} onClick={()=>setCompare(p=>!p)} className="min-h-10 border border-white/40 px-3 text-xs text-white">{compare?'Aktuelle Version zeigen':'Vorher / Nachher'}</button>
              <span className="self-center text-xs text-svt-cream/80">{compare?'Original · nur Vergleich':'Aktuelle Arbeitsversion'}</span>
            </div>}
            {isEditing && <span aria-hidden="true" className="svt-sweep absolute -bottom-px left-0 h-[2px] w-1/3 bg-svt-sand" />}
          </div>

          <div className="relative flex flex-1 items-center justify-center p-5 md:p-10">
            {displayedImage ? (
              // Die Signatur der App: Das Bild kommt hoch wie ein Abzug, der sich
              // entwickelt. Kein Schatten — die Marke kennt keine; eine feine
              // helle Kante trennt es von der Flaeche.
              <img
                key={imageKey+'-'+compare}
                src={displayedImage}
                alt={`Erzeugtes Motiv, Format ${activeLabel}`}
                className={`${fullDevelop ? 'svt-develop' : 'svt-develop-fast'} max-h-[min(72vh,900px)] w-auto max-w-full object-contain outline outline-1 outline-white/15 transition-opacity duration-300 ${
                  isEditing ? 'opacity-50' : ''
                }`}
              />
            ) : (
              <div className="max-w-sm text-center text-svt-cream">
                <AlertCircle size={20} aria-hidden="true" className="mx-auto text-svt-sand" />
                <p className="t-rail mt-3">Format nicht verfügbar</p>
                <p className="mt-2 text-[15px] leading-relaxed text-svt-cream/75">
                  {currentGenerationError?.message || 'Für dieses Format ist noch kein Entwurf entstanden.'}
                </p>
              </div>
            )}
            {isEditing && (
              <p aria-live="polite" className="t-rail absolute bottom-4 left-1/2 -translate-x-1/2 bg-svt-green px-3 py-2 text-svt-cream">
                Wird überarbeitet …
              </p>
            )}
          </div>
        </section>)}

        <aside className="bildraum-result-tools svt-rise space-y-10 lg:sticky lg:top-28">
          <div className="space-y-4">
            <RailLabel index={1}>Mit KI nachschärfen</RailLabel>
            {revisions.length>0&&<div aria-label="Bildversionen" className="revision-panel space-y-2 border border-svt-green/20 bg-svt-paper p-3">
              <p className="font-semibold text-sm">Versionen · lokal</p>
              <div className="flex flex-wrap gap-2">
                {revisions.map((revision,i)=><button type="button" key={i} disabled={isEditing} aria-pressed={activeVersion===i} onClick={()=>restoreVersion(revision.image)}
                  className={`min-h-11 border border-svt-green/30 px-2 py-1 text-xs ${activeVersion===i?'bg-svt-green text-white':'bg-white text-svt-green'}`}>{i===0?'Original':'V'+(i+1)}</button>)}
                {activeVersion>0&&<button type="button" disabled={isEditing} onClick={()=>restoreVersion(revisions[revisions[activeVersion].parent??activeVersion-1].image)} className="min-h-11 inline-flex items-center gap-1 px-2 text-sm text-svt-green"><Undo2 size={15}/> Rückgängig</button>}
              </div>
              {revisions.slice(1).map((v,i)=><p key={i} className="break-words text-xs text-black/75"><strong>V{i+2}:</strong> {v.instruction}</p>)}
            </div>}
            {compare&&<p role="status" className="text-sm text-svt-green">Vergleichsansicht. Wechsle zur Arbeitsversion, um weiterzubearbeiten.</p>}
            {unsupported&&<label className="block text-sm"><strong>Originalformat {data.importedDimensions?.width} × {data.importedDimensions?.height}</strong><br/>Die KI unterstützt nur feste Formate. Bestätige das nächstliegende Format, um Änderungen zu erstellen.
              <select aria-label="Zielformat" disabled={isEditing} value={confirmedRatio??''} onChange={e=>setConfirmedRatio(e.target.value as AspectRatio)} className="mt-2 min-h-11 w-full border border-svt-green/30 bg-white px-2">
                <option value="" disabled>Format wählen</option><option value={data.importedDimensions?.ratio}>{data.importedDimensions?.ratio}</option>
              </select></label>}
            <div className="edit-settings flex flex-wrap items-end gap-3">
              <label className="flex-1 text-sm font-semibold">Auflösung<select aria-label="Auflösung für Änderung" value={editSize} disabled={isEditing} onChange={e=>setEditSize(e.target.value as ImageSize)} className="block mt-1 min-h-11 w-full border border-svt-green/30 bg-white px-2">{['1K','2K','4K'].map(r=><option key={r}>{r}</option>)}</select></label>
              <label className="flex-1 text-sm font-semibold">Bildtyp<select disabled={isEditing} aria-label="Bildtyp" value={data.imageEditMode??'artwork'} onChange={e=>setData(p=>({...p,imageEditMode:e.target.value as AppData['imageEditMode']}))} className="block mt-1 min-h-11 w-full border border-svt-green/30 bg-white px-2"><option value="artwork">Rohmotiv</option><option value="flyer">Fertiger Flyer</option></select></label>
            </div>
            <p className="text-[13px] text-black/55">
              Gilt für <span className="t-untertitel text-[12px] text-black">{activeLabel}</span>.
            </p>
            <label htmlFor="edit-prompt" className="sr-only">
              Gewünschte Änderung
            </label>
            <textarea
              id="edit-prompt"
              value={editPrompt}
              onChange={(e) => setData(prev => ({
                ...prev,
                editPrompts: { ...(prev.editPrompts || {}), [activeKey]: e.target.value },
              }))}
              // Wer mehrere Aenderungen hintereinander probiert, soll dafuer
              // nicht jedes Mal zur Maus greifen.
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canEdit) {
                  e.preventDefault();
                  handleEdit();
                }
              }}
              disabled={isDemoMode||isEditing||compare}
              maxLength={4000}
              rows={4}
              placeholder={isDemoMode ? 'Bearbeitung ist im Vorschau-Modus deaktiviert.' : 'Was soll sich ändern? Alles andere beibehalten, z. B. die Stadt größer darstellen …'}
              className="w-full resize-none rounded-none border border-svt-green/20 bg-white/70 p-4 text-base font-light leading-relaxed text-black outline-none transition-colors duration-200 placeholder:text-black/55 focus:border-svt-green disabled:cursor-not-allowed disabled:bg-svt-cream/60 md:text-[15px]"
            />

            <p className="flex items-center gap-2 text-xs text-black/65"><Mic size={14}/> Diktieren über deine Gerätetastatur.</p>
            {referenceAllowed&&!isDemoMode&&<div className="edit-reference border border-svt-green/20 p-3 space-y-2">
              <p className="text-sm font-semibold">Zusätzliche Referenz · optional</p>
              {data.editReference?<div className="flex gap-3 items-center"><img alt="Zusätzliche Referenz" src={data.editReference} className="h-14 w-20 bg-svt-green object-contain border border-svt-green/15"/><button type="button" disabled={isEditing} onClick={()=>setData(p=>({...p,editReference:null}))} className="min-h-11 underline text-xs">Referenz entfernen</button></div>:
               <label className="flex items-center gap-2 cursor-pointer min-h-11 border border-dashed border-svt-green/30 p-2 text-sm"><ImagePlus size={18}/>{readingReference?'Wird geöffnet …':'Logo oder Bild hochladen'}<input aria-label="Zusätzliche Referenz" type="file" accept="image/jpeg,image/png,image/webp" disabled={isEditing||readingReference} className="sr-only" onChange={e=>void uploadReference(e.target.files?.[0])}/></label>}
              {data.editReference&&<select aria-label="Referenz verwenden als" disabled={isEditing} value={data.editReferencePurpose??'logo'} onChange={e=>setData(p=>({...p,editReferencePurpose:e.target.value as AppData['editReferencePurpose']}))} className="min-h-11 w-full border border-svt-green/30 bg-white px-2 text-sm"><option value="logo">Verbindliche Logo-Form</option><option value="visual">Visuelle Referenz</option></select>}
              {refError&&<p role="alert" className="text-sm text-red-800">{refError}</p>}
            </div>}
            {editError && (
              <ErrorDisplay
                error={editError}
                onRetry={editError.retryable ? handleEdit : undefined}
                onDismiss={() => setEditError(null)}
              />
            )}

            {/* Drei Zustaende wie beim Hauptknopf: waehrend der Ueberarbeitung
                bleibt er gruen und zeigt die laufende Linie, statt wie
                „gesperrt" auszusehen. */}
            <button
              type="button"
              onClick={handleEdit}
              disabled={!canEdit}
              aria-busy={isEditing}
              className={`edit-action svt-press t-rail relative flex min-h-[48px] w-full items-center justify-center gap-2 overflow-hidden border px-4 ${
                isEditing
                  ? 'cursor-wait border-svt-green bg-svt-green text-svt-cream'
                  : canEdit
                    ? 'border-svt-green text-svt-green hover:bg-svt-green hover:text-svt-cream'
                    : 'cursor-not-allowed border-svt-green/25 text-black/35'
              }`}
            >
              {isEditing ? 'Wird überarbeitet …' : isDemoMode ? 'Bearbeitung deaktiviert' : 'Änderung erstellen'}
            {isEditing && <span aria-hidden="true" className="svt-sweep absolute bottom-0 left-0 h-[2px] w-1/3 bg-svt-sand" />}
            </button>
            {!isDemoMode && <p className="text-[12px] text-black/60">Ein KI-Aufruf pro Änderung. Kein automatischer Neuversuch. ⌘ / Strg + Enter startet die Änderung.</p>}
          </div>

          <div className="space-y-4 border-t border-svt-green/15 pt-8">
            <RailLabel index={2}>Speichern</RailLabel>
            {downloadError ? (
              <p role="alert" className="border-l-2 border-black bg-svt-cream px-4 py-3 text-[13px] text-black/80">
                {downloadError}
              </p>
            ) : null}

            {!currentImage ? (
              // Vorher lag hier ein Knopf, der bei fehlendem Bild still nichts tat.
              <p className="text-[13px] text-black/55">Für dieses Format gibt es nichts zu speichern.</p>
            ) : currentDownloadHref ? (
              <a href={currentDownloadHref} download={localDemoDownload ? getDownloadFilename() : undefined} className={DOWNLOAD_CLASS}>
                <span className="t-untertitel text-sm">Herunterladen · Arbeitsversion {activeLabel}</span>
                <Download size={18} aria-hidden="true" className="transition-transform duration-200 ease-svt-out group-hover:translate-y-0.5" />
              </a>
            ) : currentImage.startsWith('data:') && !isDemoMode ? (
              <form
                action={`${apiUrl('/api/download-embedded-image')}?${new URLSearchParams({
                  filename: getDownloadFilename(),
                }).toString()}`}
                method="post"
                encType="text/plain"
              >
                <input type="hidden" name="image_data" value={currentImage} />
                <button type="submit" className={DOWNLOAD_CLASS}>
                  <span className="t-untertitel text-sm">Herunterladen · Arbeitsversion {activeLabel}</span>
                  <Download size={18} aria-hidden="true" className="transition-transform duration-200 ease-svt-out group-hover:translate-y-0.5" />
                </button>
              </form>
            ) : (
              <button type="button" onClick={handleEmbeddedImageDownload} className={DOWNLOAD_CLASS}>
                <span className="t-untertitel text-sm">Speichern · {activeLabel}</span>
                <Download size={18} aria-hidden="true" className="transition-transform duration-200 ease-svt-out group-hover:translate-y-0.5" />
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

export default ImageWorkspace;
