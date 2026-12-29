import React, { Suspense, lazy, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { AppData, GenerationState, AspectRatio, Metaphor, FlyerSources } from './types';
import {galleryEntry,galleryFull} from './utils/gallery';
import InputSection from './components/InputSection';
import MetaphorSelection from './components/MetaphorSelection';
import ImageWorkspace from './components/ImageWorkspace';
import ErrorDisplay, { AppError } from './components/ErrorDisplay';
import CreditStatusBanner from './components/CreditStatusBanner';
import DraftControls, { DraftSaveState } from './components/DraftControls';
import { useBackendStatus } from './services/backendStatus';
import { generateMetaphors, generateMultiFormatImages, extractAppError, checkTeamAccess } from './services/geminiService';
import { Film, LayoutTemplate } from 'lucide-react';
import { WorkflowNav } from './components/WorkflowNav';
import { briefingKey, imageKey, restoredMarks, WorkStep, WorkflowMarks } from './utils/workflowSteps';
import { BildraumFrame } from './components/BildraumFrame';
import { StudioNavigation, StudioOverview, StudioStatus, StudioView } from './components/StudioShell';
import { createDemoAppData, createDemoImages, DEMO_METAPHORS, isDemoMode } from './utils/demoMode';
import { deleteDraft, DraftValidationError, loadDraft, saveDraft, SavedDraft } from './services/draftStorage';
import AccessGate from './components/AccessGate';
import { readTeamToken, writeTeamToken } from './services/teamAccess';
import TeamWeeklyProjects from './components/TeamWeeklyProjects';
import { saveWeekly, WeeklyError, openWeekly, WeeklyRef } from './services/teamWeekly';
type TeamBoundData = AppData & { teamWeekly?: WeeklyRef; workflowMarks?: WorkflowMarks };
import { normalizeFlyerSpec, resetFlyerContent } from './utils/flyer';
import { directBrief, formatKey, singleFormat, inspectImage } from './utils/imageWorkflow';

// Selten gebrauchte Teile laden erst bei Bedarf: Bewegtbild (Renderer +
// mp4-muxer), Historie und Reserveverwaltung. Das Startbundle bleibt schlank.
const MotionWorkspace = lazy(() => import('./components/MotionWorkspace'));
const FlyerWorkspace = lazy(() => import('./components/FlyerWorkspace'));
const ProjectHistory = lazy(() => import('./components/ProjectHistory'));
const CreditAdmin = lazy(() => import('./components/CreditAdmin'));

// ─── Main Application ────────────────────────────────────────────────────────

const App: React.FC = () => {
  const demoMode = isDemoMode();
  // In der Vorschau wird nichts aufgerufen — also auch nichts geweckt.
  const { status: backendStatus, teamAccessRequired, weeklyProjects, referenceImagesAllowed, retry: retryBackend } = useBackendStatus(!demoMode);
  const canUseReference = referenceImagesAllowed;
  // Keep the actual studio out of the DOM until the access policy (and,
  // if present, stored team token) has been checked by the server.
  const [hasTeamToken, setHasTeamToken] = useState(() => Boolean(readTeamToken()));
  const [accessDenied, setAccessDenied] = useState(false);
  const [storedAccess, setStoredAccess] = useState<'pending' | 'verified' | 'error'>('pending');
  const showAccessGate = !demoMode && !hasTeamToken && (teamAccessRequired === true || accessDenied);
  const checkPending = !demoMode && !showAccessGate && (
    teamAccessRequired === null || (teamAccessRequired === true && hasTeamToken && storedAccess !== 'verified')
  );
  const checkFailed = checkPending && (teamAccessRequired === null ? (backendStatus === 'offline' || backendStatus === 'unavailable') : storedAccess === 'error');
  const requireAccess = useCallback(() => {
    writeTeamToken('');
    setHasTeamToken(false);
    setStoredAccess('pending');
    setAccessDenied(true);
  }, []);
  useEffect(() => {
    if (demoMode || teamAccessRequired !== true || !hasTeamToken || storedAccess !== 'pending') return;
    let active = true;
    checkTeamAccess(readTeamToken()).then(ok => {
      if (!active) return;
      if (ok) setStoredAccess('verified');
      else requireAccess();
    }).catch(() => { if (active) setStoredAccess('error'); });
    return () => { active = false; };
  }, [demoMode, teamAccessRequired, hasTeamToken, storedAccess, requireAccess]);
  const [data, setData] = useState<TeamBoundData>(() => demoMode
    ? (() => {
      const fixture = createDemoAppData();
      return new URLSearchParams(location.search).get('step') === 'result'
        ? {...fixture,workflowMarks:restoredMarks(fixture)}
        : {...fixture,metaphors:[],selectedMetaphorId:null,generatedImages:{}};
    })()
    : {
      verse: '',
      theme: '',
      userVision: '',
      referenceImage: null,
      styleMode: 'classic',
      metaphors: [],
      selectedMetaphorId: null,
      generatedImages: {},
      generatedImageErrors: {},
      editPrompts: {},
      imageSize: '1K',
      directRatio: '16:9',
      entryMode: 'direct',
      selectedFormats: {
        feed: false,
        story: false,
        banner: true,
        custom: false,
      },
      customRatio: '1:1',
    });

  const currentBriefingKey = useMemo(() => briefingKey(data), [data.verse,data.theme,data.userVision,data.styleMode,data.referenceImage,data.galleryStyleId,data.galleryOutput]);
  const currentImageKey = imageKey(currentBriefingKey,data.selectedMetaphorId,data);
  const canOpenMotifs = Boolean(data.metaphors.length && data.workflowMarks?.briefing === currentBriefingKey);
  const hasImages = Object.values(data.generatedImages).some(Boolean);
  const canOpenResult = hasImages && data.workflowMarks?.image === currentImageKey && (canOpenMotifs || !data.metaphors.length);
  const motionBack = useRef<WorkStep>('input');

  const [studioView, setStudioView] = useState<'overview' | 'work'>(() => new URLSearchParams(location.search).get('view') === 'overview' ? 'overview' : 'work');
  const demoLibrary = demoMode && import.meta.env.VITE_STUDIO_LOCAL_PREVIEW === '1';

  const [state, setState] = useState<GenerationState>({
    step: demoMode && new URLSearchParams(location.search).get('step') === 'result' ? 'result' : 'input',
    isGenerating: false,
    error: null,
  });

  // A new work surface always starts at its top, including after an export.
  const navigationRef = useRef(studioView + ':' + state.step);
  useEffect(() => {
    const next = studioView + ':' + state.step;
    if (navigationRef.current === next) return;
    navigationRef.current = next;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [studioView, state.step]);

  // Structured error state
  const [appError, setAppError] = useState<AppError | null>(null);

  // Track last action for retry
  const lastActionRef = useRef<'brainstorm' | 'generate' | 'direct' | null>(null);

  // Project history panel
  const [previewTarget, attachPreview] = useState<HTMLDivElement | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [weeksOpen, setWeeksOpen] = useState(false);
  const [weeklySaving, setWeeklySaving] = useState(false);
  const [weeklyFeedback, setWeeklyFeedback] = useState('');
  const pendingWeeklyId = useRef<string|null>(null);
  const weeklyAuthError = useCallback((err: unknown) => {
    if (err instanceof WeeklyError && err.status === 401) {
      setWeeksOpen(false);
      requireAccess();
    }
  },[requireAccess]);
  const [creditAdminOpen, setCreditAdminOpen] = useState(false);

  // Current project ID (from Supabase)
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);

  // Flyer, der im Bewegtbild-Schritt animiert wird. Kommt entweder aus einem
  // erzeugten Bild oder aus einem eigenen Upload — der zweite Fall ist der
  // haeufigere: der Flyer existiert meist schon.
  const [motionSource, setMotionSource] = useState<string | null>(null);

  // Bilder fuer den Flyer-Schritt: das Feed-Bild als Grundlage (fehlt es, das
  // im Bild-Schritt gezeigte Format, auf 4:5 beschnitten), dazu die eigene
  // Story, falls eine erzeugt wurde.
  const [flyerSources, setFlyerSources] = useState<FlyerSources | null>(null);
  const [resultKey, setResultKey] = useState<string>('feed');
  // Aeltere Entwuerfe haben kein `flyer`; die Startwerte (naechster Donnerstag,
  // Titel aus dem Thema) entstehen dann hier und werden beim ersten Aendern
  // gespeichert. Memo, damit die Vorschau nicht bei jedem Rendern neu zeichnet.
  const flyerSpec = useMemo(() => normalizeFlyerSpec(data.flyer, data.theme), [data.flyer, data.theme]);

  // Large reference/generated images belong in IndexedDB, not localStorage.
  // An existing draft is never loaded automatically: reload must not repeat a
  // paid action or silently replace newer work started in this tab.
  const [existingDraft, setExistingDraft] = useState<SavedDraft | null>(null);
  const [invalidDraft, setInvalidDraft] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftSaveState, setDraftSaveState] = useState<DraftSaveState>('checking');
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    if (demoMode) return;
    loadDraft().then(draft => {
      if (draft) {
        setExistingDraft(draft);
        setDraftSaveState('idle');
      } else {
        setDraftReady(true);
        setDraftSaveState('idle');
      }
    }).catch((error) => {
      const invalid = error instanceof DraftValidationError;
      setInvalidDraft(invalid);
      setDraftReady(!invalid);
      setDraftSaveState('error');
      setDraftError(invalid ? error.message : 'Lokale Entwürfe sind in diesem Browser nicht verfügbar.');
    });
  }, [demoMode]);

  const saveCurrentDraft = useCallback(async () => {
    if (demoMode || !draftReady) return;
    setDraftSaveState('saving');
    setDraftError(null);
    try {
      await saveDraft({ data, step: state.step, currentProjectId, motionSource, flyerSources });
      setDraftSaveState('saved');
    } catch {
      setDraftSaveState('error');
      setDraftError('Entwurf konnte nicht lokal gespeichert werden. Bitte Browser-Speicher prüfen.');
    }
  }, [data, state.step, currentProjectId, motionSource, flyerSources, demoMode, draftReady]);

  useEffect(() => {
    if (demoMode || !draftReady || existingDraft) return;
    const hasDraftContent = Boolean(
      data.verse || data.theme || data.userVision || data.referenceImage ||
      data.metaphors.length || Object.keys(data.generatedImages).length || state.step !== 'input'
    );
    if (!hasDraftContent) return;
    setDraftSaveState('saving');
    const timeout = window.setTimeout(saveCurrentDraft, 700);
    return () => window.clearTimeout(timeout);
  }, [data, state.step, currentProjectId, motionSource, flyerSources, demoMode, draftReady, existingDraft, saveCurrentDraft]);

  const restoreExistingDraft = () => {
    if (!existingDraft) return;
    const old = existingDraft.data as TeamBoundData;
    const restored = { ...old, referenceImage: canUseReference ? old.referenceImage : null, editPrompts: old.editPrompts ?? {} };
    setData({ ...restored, workflowMarks: old.referenceImage && !canUseReference || !old.workflowMarks ? restoredMarks(restored) : old.workflowMarks });
    setCurrentProjectId(existingDraft.currentProjectId);
    setMotionSource(existingDraft.motionSource);
    // Entwuerfe vor dem Flyer-Schritt haben keine Flyer-Bilder.
    const restoredFlyerSources = existingDraft.flyerSources ?? null;
    setFlyerSources(restoredFlyerSources);
    const step = existingDraft.step === 'flyer' && !restoredFlyerSources ? 'result' : existingDraft.step;
    setState({ step, isGenerating: false, error: null });
    setExistingDraft(null);
    setDraftReady(true);
    setDraftError(null);
    setDraftSaveState('saved');
  };

  const discardExistingDraft = async () => {
    try {
      await deleteDraft();
      setExistingDraft(null);
      setInvalidDraft(false);
      setDraftReady(true);
      setDraftError(null);
      setDraftSaveState('idle');
    } catch {
      setDraftSaveState('error');
      setDraftError('Der alte Entwurf konnte nicht gelöscht werden.');
    }
  };

  const openMotion = (source: string | null) => {
    motionBack.current = state.step === 'motion' ? 'input' : state.step;
    setStudioView('work');
    setMotionSource(source);
    clearError();
    setState(prev => ({ ...prev, step: 'motion' }));
  };

  const openFlyer = (sources: FlyerSources) => {
    setStudioView('work');
    setFlyerSources(sources);
    clearError();
    setState(prev => ({ ...prev, step: 'flyer' }));
  };

  // ─── Error Handling ──────────────────────────────────────────────────────

  const handleError = (error: any) => {
    console.error('App error:', error);
    const structured = extractAppError(error);
    if (structured.errorType === 'ACCESS_DENIED') {
      requireAccess();
      // Wort fehlt oder ist veraltet → zurueck zum Tor. Eingaben bleiben, da
      // das Tor nur darueber liegt. Kein Auto-Retry: der Auftrag kostet Geld.
      setAppError({ ...structured, message: 'Bitte gib das Zugangswort ein und starte den Vorgang dann erneut.' });
      setState(prev => ({ ...prev, isGenerating: false, error: null }));
      return;
    }
    setAppError(structured);
    setState(prev => ({ ...prev, isGenerating: false, error: null }));
  };

  const clearError = () => setAppError(null);

  const handleAdjustPrompt = () => {
    clearError();
    setState(prev => ({ ...prev, step: 'input' }));
  };

  // ─── Load Project from History ────────────────────────────────────────────

  const handleLoadProject = (projectId: string, partialData: Partial<AppData>, metaphors: Metaphor[]) => {
    setStudioView('work');
    pendingWeeklyId.current = null;
    setWeeklyFeedback('');
    setData(prev => { const loaded: TeamBoundData = ({
      ...prev,
      ...partialData,
      imageEditMode:'artwork', imageVersions:{}, editReference:null, importedDimensions:undefined, editPrompts:{},
      teamWeekly: undefined,
      metaphors,
      selectedMetaphorId: metaphors.length > 0 ? metaphors[0].id : null,
      generatedImageErrors: {},
      // Anderes Projekt: der Flyer des vorigen gehoert nicht dazu.
      flyer: undefined,
      referenceImage: null,
      generatedImages: partialData.generatedImages ?? {},
    }); return {...loaded,workflowMarks:restoredMarks(loaded)}; });
    setFlyerSources(null);
    setCurrentProjectId(projectId);

    // If there are images, go to result; if metaphors, go to brainstorm
    if (partialData.generatedImages && Object.keys(partialData.generatedImages).length > 0) {
      setState(prev => ({ ...prev, step: 'result', error: null }));
    } else if (metaphors.length > 0) {
      setState(prev => ({ ...prev, step: 'brainstorm', error: null }));
    } else {
      setState(prev => ({ ...prev, step: 'input', error: null }));
    }
    clearError();
  };

  const handleWeeklyResume = ({project,images}: Awaited<ReturnType<typeof openWeekly>>) => {
    pendingWeeklyId.current = null;
    setWeeksOpen(false);
    setWeeklyFeedback('');
    clearError();
    setMotionSource(null);
    setCurrentProjectId(null); // Team-ID is never sent to the admin history.
    setStudioView('work');
    setResultKey('feed');
    const base = images.feed || Object.values(images).find(Boolean);
    const layout = project.flyer ? normalizeFlyerSpec(project.flyer, project.theme) : undefined;
    const workflow = layout && base ? 'flyer' : base ? 'result' : project.motif ? 'brainstorm' : 'input';
    setFlyerSources(workflow === 'flyer' && base ? { feed:base, story:images.story ?? null, banner:images.banner ?? null } : null);
    setData(prev => { const loaded: TeamBoundData = ({
      ...prev,
      teamWeekly: { id:project.id,revision:project.revision,week_start:project.week_start,image_assets:project.image_assets },
      verse: project.verse, theme: project.theme, userVision: project.vision,
      styleMode: project.style, flyer: layout,
      metaphors: project.motif ? [project.motif] : [],
      selectedMetaphorId: project.motif?.id ?? null,
      referenceImage:null, editPrompts:{}, generatedImages:images, generatedImageErrors:{}, imageEditMode:'artwork', imageVersions:{}, editReference:null, importedDimensions:undefined,
    }); return {...loaded,workflowMarks:restoredMarks(loaded)}; });
    setState({step:workflow,isGenerating:false,error:null});
    window.scrollTo(0,0);
  };
  const saveTeamWork = async () => {
    if (weeklySaving || !data.verse.trim() || !data.theme.trim()) return;
    if (!pendingWeeklyId.current) pendingWeeklyId.current = window.crypto.randomUUID();
    setWeeklySaving(true); setWeeklyFeedback('');
    const previous = data.teamWeekly;
    try {
      const explicitLayout = data.flyer ? { ...flyerSpec } : null;
      const ref = await saveWeekly(previous?.id ?? pendingWeeklyId.current, previous?.revision ?? 0, data, explicitLayout);
      setData(curr => ({...curr,teamWeekly:ref}));
      setWeeklyFeedback('Im Wochenverlauf gespeichert.');
    } catch (err) {
      setWeeklyFeedback(err instanceof Error ? err.message : 'Projekt konnte nicht gespeichert werden.');
      weeklyAuthError(err);
    } finally { setWeeklySaving(false); }
  };

  // The cheap health probe can recover by itself; a paid POST is never queued.
  const allowGeneration = useCallback(() => {
    if (demoMode || backendStatus === 'ready') return true;
    setAppError({
      message: backendStatus === 'waking'
        ? 'Der Serverstatus wird geprüft. Deine Eingaben bleiben erhalten. Starte erst, wenn „Bereit“ angezeigt wird.'
        : 'Der Server ist nicht bereit. Deine Eingaben bleiben erhalten. Oben kannst du den Status erneut prüfen.',
      errorType: 'SERVER_ERROR',
      retryable: false,
    });
    return false;
  }, [demoMode, backendStatus]);

  // ─── Brainstorm ──────────────────────────────────────────────────────────

  const handleBrainstorm = useCallback(async () => {
    if (state.isGenerating || !data.verse.trim() || !data.theme.trim()) return;
    if (!allowGeneration()) return;
    const requestBriefing = briefingKey({...data,referenceImage:canUseReference ? data.referenceImage : null});

    lastActionRef.current = 'brainstorm';
    clearError();
    setState(prev => ({ ...prev, isGenerating: true, error: null }));

    if (demoMode) {
      setData(prev => ({
        ...prev,
        metaphors: DEMO_METAPHORS,
        selectedMetaphorId: DEMO_METAPHORS[0].id,
        workflowMarks: {briefing:requestBriefing,image:null},
        generatedImages:{},
        imageVersions:{}, editReference:null, importedDimensions:undefined, imageEditMode:'artwork',
        selectedFormats:singleFormat(prev.directRatio??'16:9'), customRatio:prev.directRatio??'16:9',
        generatedImageErrors: {},
      }));
      setCurrentProjectId(null);
      window.setTimeout(() => {
        setState(prev => ({ ...prev, step: 'brainstorm', isGenerating: false }));
      }, 250);
      return;
    }

    try {
      const result = await generateMetaphors(
        data.verse,
        data.theme,
        data.userVision,
        data.styleMode,
        canUseReference ? data.referenceImage : null
      );
      setData(prev => ({
        ...prev, metaphors: result.metaphors, selectedMetaphorId: null,
        generatedImages:{}, generatedImageErrors:{},
        imageVersions:{}, editReference:null, importedDimensions:undefined, imageEditMode:'artwork',
        selectedFormats:singleFormat(prev.directRatio??'16:9'), customRatio:prev.directRatio??'16:9',
        referenceImage:canUseReference ? prev.referenceImage : null,
        workflowMarks:{briefing:requestBriefing,image:null},
      }));
      setFlyerSources(null);
      setCurrentProjectId(result.projectId);
      setState(prev => ({ ...prev, step: 'brainstorm', isGenerating: false }));
    } catch (error: any) {
      handleError(error);
    }
  }, [data.verse, data.theme, data.userVision, data.styleMode, data.referenceImage, demoMode, canUseReference, state.isGenerating, allowGeneration]);

  // ─── Image Generation ────────────────────────────────────────────────────

  const handleGenerateImage = useCallback(async () => {
    const selected = data.metaphors.find(m => m.id === data.selectedMetaphorId);
    if (!selected || !canOpenMotifs || state.isGenerating) return;
    if (!allowGeneration()) return;
    const requestImage = currentImageKey;

    lastActionRef.current = 'generate';
    clearError();
    setState(prev => ({ ...prev, isGenerating: true, error: null }));

    const requests: { key: string; ratio: AspectRatio }[] = [];
    if (data.selectedFormats.feed) requests.push({ key: 'feed', ratio: '4:5' });
    if (data.selectedFormats.story) requests.push({ key: 'story', ratio: '9:16' });
    if (data.selectedFormats.banner) requests.push({ key: 'banner', ratio: '16:9' });
    if (data.selectedFormats.custom) requests.push({ key: 'custom', ratio: data.customRatio });

    if (requests.length === 0) {
      setAppError({
        message: 'Bitte wähle mindestens ein Format aus.',
        errorType: 'UNKNOWN',
        retryable: false,
      });
      setState(prev => ({ ...prev, isGenerating: false }));
      return;
    }

    if (demoMode) {
      const demoImages = createDemoImages();
      const selectedImages = Object.fromEntries(
        requests.map((request) => [request.key, demoImages[request.key] ?? demoImages.feed])
      );
      window.setTimeout(() => {
        setData(prev => ({
          ...prev,
          generatedImages: selectedImages, imageVersions:{}, editReference:null, importedDimensions:undefined, imageEditMode:'artwork',
          workflowMarks:{briefing:currentBriefingKey,image:requestImage},
          generatedImageErrors: {},
          flyer: resetFlyerContent(prev.flyer, prev.theme),
        }));
        setFlyerSources(null);
        setState(prev => ({ ...prev, step: 'result', isGenerating: false }));
      }, 250);
      return;
    }

    try {
      const result = await generateMultiFormatImages(
        selected.visualPrompt,
        data.imageSize,
        requests,
        data.styleMode,
        canUseReference ? data.referenceImage : null,
        currentProjectId,
        data.selectedMetaphorId,
      );
      const displayImages = Object.fromEntries(
        Object.entries(result.images).map(([key, image]) => [
          key,
          result.storedUrls[key] || image,
        ]),
      );
      // A completed run replaces the previous run as one coherent result set.
      // Otherwise a failed Story for motif B could leave motif A's old Story
      // visible and mislabeled as part of B. If the whole request throws, this
      // block is never reached and the previous draft remains untouched.
      const generatedImages = Object.fromEntries(
        Object.entries(displayImages).filter(([, image]) => Boolean(image)),
      );
      setData(prev => ({
        ...prev,
        generatedImages, imageVersions:{}, editReference:null, importedDimensions:undefined, imageEditMode:'artwork',
        generatedImageErrors: result.errors,
        workflowMarks:{briefing:currentBriefingKey,image:requestImage},
        flyer: resetFlyerContent(prev.flyer, prev.theme),
      }));
      setFlyerSources(null);
      setState(prev => ({ ...prev, step: 'result', isGenerating: false }));
    } catch (error: any) {
      handleError(error);
    }
  }, [data.metaphors, data.selectedMetaphorId, data.imageSize, data.selectedFormats, data.customRatio, data.styleMode, data.referenceImage, currentProjectId, demoMode, currentImageKey, currentBriefingKey, canOpenMotifs, state.isGenerating, canUseReference, allowGeneration]);

  // Direct path: one explicit request, without a metaphor-generation call.
  const paidLock = useRef(false);
  const handleDirect = async () => {
    const gallery=galleryEntry(data.galleryStyleId);
    const editableGallery=!!gallery&&data.galleryOutput==='editable';
    if (paidLock.current || state.isGenerating || !(gallery?data.theme.trim():(data.userVision.trim() || (data.verse.trim() && data.theme.trim())))) return;
    if (!allowGeneration()) return;
    paidLock.current=true;
    const ratio=data.directRatio??'16:9';
    const key=formatKey(ratio);
    const reference=canUseReference?data.referenceImage:null;
    const next={...data, referenceImage:reference, metaphors:[], selectedMetaphorId:null,
      selectedFormats:singleFormat(ratio), customRatio:ratio, imageEditMode:gallery&&!editableGallery?'flyer' as const:'artwork' as const,
      imageVersions:{},editReference:null,importedDimensions:undefined,editPrompts:{},
      teamWeekly:undefined, flyer:editableGallery&&gallery?{...normalizeFlyerSpec(resetFlyerContent(data.flyer,data.theme),data.theme),...gallery.typography,subtitle:data.verse.trim(),titleTracking:gallery.typography.titleTracking,titleVertical:undefined}:resetFlyerContent(data.flyer,data.theme)};
    lastActionRef.current='direct';
    clearError();
    setState(p=>({...p,isGenerating:true,error:null}));
    try {
      let image:string|null;
      if(demoMode) {
        image=gallery&&!editableGallery?galleryFull(gallery.id):gallery&&editableGallery?(gallery.style==='Konzeptuell & künstlerisch'?'/brand/studio/gallery/demo-artwork-concept.jpg':('/brand/studio/styles/'+(gallery.mode==='classic'?'photo':gallery.mode==='modern'?'editorial':'illustrated')+'.jpg')):(createDemoImages()[key]??createDemoImages().banner);
      } else {
        const result=await generateMultiFormatImages(directBrief(data),data.imageSize,[{key,ratio}],data.styleMode,reference,null,null,{directMode:true,referencePurpose:data.directReferencePurpose??'visual',galleryStyleId:gallery?.id,galleryOutput:gallery?(editableGallery?'editable':'poster'):undefined});
        image=result.storedUrls[key]||result.images[key];
        if(!image) throw new Error('Das Bild konnte nicht erstellt werden.');
      }
      const briefing=briefingKey(next);
      setData({...next,generatedImages:{[key]:image},generatedImageErrors:{},
        workflowMarks:{briefing,image:imageKey(briefing,null,next)}});
      setCurrentProjectId(null);setFlyerSources(null);setResultKey(key);
      setState(p=>({...p,step:'result',isGenerating:false,error:null}));
    } catch (error) {handleError(error);}
    finally {paidLock.current=false;}
  };

  const handleRetry = () => {
    clearError();
    if (lastActionRef.current === 'brainstorm') handleBrainstorm();
    else if (lastActionRef.current === 'generate') handleGenerateImage();
    else if (lastActionRef.current === 'direct') void handleDirect();
  };

  // Open the existing image locally. The actual aspect ratio, not the Feed
  // default, determines the next editing request.
  const handleUseOriginalPhoto = async () => {
    if (!data.referenceImage || !canUseReference || state.isGenerating || paidLock.current) return;
    const source=data.referenceImage;
    paidLock.current=true;
    clearError();
    setState(p=>({...p,isGenerating:true,error:null}));
    try {
      const dims=await inspectImage(source);
      const key=formatKey(dims.ratio);
      const next = {
        ...data, referenceImage:null, metaphors:[], selectedMetaphorId:null,
        selectedFormats:singleFormat(dims.ratio),customRatio:dims.ratio,
        importedDimensions:dims, imageEditMode:data.imageEditMode??'flyer' as const,
        generatedImages:{[key]:source}, generatedImageErrors:{}, imageVersions:{},
        editReference:null, editPrompts:{}, teamWeekly:undefined, flyer:resetFlyerContent(data.flyer,data.theme),
      };
      const briefing=briefingKey(next);
      setData({...next,workflowMarks:{briefing,image:imageKey(briefing,null,next)}});
      setCurrentProjectId(null);setFlyerSources(null);setResultKey(key);
      setState(p=>({...p,step:'result',isGenerating:false,error:null}));
    } catch(error){handleError(error);}
    finally{paidLock.current=false;}
  };

  const renderContent = () => {
    if (state.step === 'input') {
      return (
        <InputSection
          data={data}
          setData={setData}
          onNext={handleBrainstorm}
          onDirect={handleDirect}
          onUseOriginal={handleUseOriginalPhoto}
          isLoading={state.isGenerating}
          isDemoMode={demoMode}
          referenceAllowed={canUseReference}
        />
      );
    }
    if (state.step === 'brainstorm') {
      return (
        <MetaphorSelection
          data={data}
          setData={setData}
          onGenerate={handleGenerateImage}
          onBack={() => goToWorkStep('input')}
          isLoading={state.isGenerating}
          isDemoMode={demoMode}
        />
      );
    }
    if (state.step === 'result') {
      const firstImage = Object.values(data.generatedImages).find(Boolean) as string | undefined;
      const flyerImage = data.generatedImages[resultKey] || undefined;
      return (
        <div className="w-full">
          <ImageWorkspace
            data={data}
            setData={setData}
            previewTarget={previewTarget}
            onBack={() => goToWorkStep(canOpenMotifs ? 'brainstorm' : 'input')}
            isDemoMode={demoMode}
            onAccessDenied={requireAccess}
            referenceAllowed={canUseReference}
            onBusyChange={busy=>setState(p=>({...p,isGenerating:busy}))}
            onActiveKeyChange={setResultKey}
          />
          {firstImage && data.imageEditMode !== 'flyer' && (
            <div className="mt-12 border-t border-svt-green/15 pt-10">
              <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="t-rail flex items-center gap-3 text-svt-green">
                    <span className="tabular">04</span>
                    <span className="block h-px w-6 bg-current" aria-hidden="true" />
                    Flyer (optional)
                  </p>
                  <p className="mt-2 text-[14px] text-black/60">Titel, Termin und Adresse aufs Bild setzen — Feed, Story und Banner, ohne Canva.</p>
                  <p className="mt-1 text-[13px] text-black/55">Optional – das Bild bleibt auch so downloadbar.</p>
                </div>
                {/* Bewusst zweitrangig gestaltet: der Flyer ist ein Angebot, kein
                    Pflichtschritt. Herunterladen geht oben ohne ihn. */}
                <button
                  type="button"
                  onClick={() => openFlyer({
                    feed: data.generatedImages.feed || flyerImage || firstImage,
                    story: data.generatedImages.story ?? null,
                    banner: data.generatedImages.banner ?? null,
                  })}
                  className="bildraum-main-cta svt-press t-rail inline-flex min-h-[44px] items-center gap-2 border border-black px-5 py-3 hover:bg-black hover:text-svt-paper"
                >
                  <LayoutTemplate size={13} aria-hidden="true" /> Als Flyer ansehen
                </button>
              </div>
            </div>
          )}
          {firstImage && (
            // Uebergabe an Schritt 5 — als Zeile im selben Raster wie der Rest,
            // nicht als zentrierter Einzelknopf ohne Zusammenhang.
            <div className="mt-10 border-t border-svt-green/15 pt-10">
              <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="t-rail flex items-center gap-3 text-svt-green">
                    <span className="tabular">05</span>
                    <span className="block h-px w-6 bg-current" aria-hidden="true" />
                    Bewegung
                  </p>
                  <p className="mt-2 text-[14px] text-black/60">Aus dem Standbild einen ruhigen Loop für Story, Feed oder Fernseher machen.</p>
                </div>
                <button
                  type="button"
                  onClick={() => openMotion(firstImage)}
                  className="svt-press t-rail inline-flex min-h-[44px] items-center gap-2 bg-svt-green px-6 py-3 text-svt-cream hover:bg-black"
                >
                  <Film size={13} aria-hidden="true" /> Dieses Bild in Bewegung bringen
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }
    if (state.step === 'flyer' && flyerSources) {
      return (
        <Suspense fallback={<p className="t-rail py-20 text-black/55" role="status">Flyer wird geladen …</p>}>
          <FlyerWorkspace
            sources={flyerSources}
            spec={flyerSpec}
            onSpecChange={flyer => setData(prev => ({ ...prev, flyer }))}
            theme={data.theme}
            previewTarget={previewTarget}
            onBack={() => goToWorkStep('result')}
            isDemoMode={demoMode}
          />
        </Suspense>
      );
    }
    if (state.step === 'motion') {
      return (
        <Suspense fallback={<p className="t-rail py-20 text-black/55" role="status">Bewegtbild wird geladen …</p>}>
          <MotionWorkspace
            sourceImage={motionSource}
            onBack={() => goToWorkStep(workflowReasons[motionBack.current] ? 'input' : motionBack.current)}
            isDemoMode={demoMode}
          />
        </Suspense>
      );
    }

    return <InputSection data={data} setData={setData} onNext={handleBrainstorm} onDirect={handleDirect} onUseOriginal={handleUseOriginalPhoto} isLoading={state.isGenerating} isDemoMode={demoMode} referenceAllowed={canUseReference} />;
  };

  const availableImage = data.generatedImages[resultKey] ?? data.generatedImages.feed ?? Object.values(data.generatedImages).find(Boolean);
  const workflowReasons: Partial<Record<WorkStep,string>> = {};
  if (!canOpenMotifs) workflowReasons.brainstorm = !data.verse.trim() || !data.theme.trim()
    ? 'Trage Bibelstelle und Thema ein. Klicke dann auf „Motive entwickeln“.'
    : 'Klicke auf „Motive entwickeln“, um Bildideen für dieses Briefing zu erhalten.';
  if (!canOpenResult) workflowReasons.result = !canOpenMotifs
    ? 'Erstelle direkt ein Bild, wähle Inspiration oder öffne ein vorhandenes Bild.'
    : !data.selectedMetaphorId ? 'Wähle eine Motividee aus.' : 'Klicke auf „Bilder erzeugen“, um das Rohmotiv für diese Auswahl zu erstellen.';
  if (data.imageEditMode === 'flyer') workflowReasons.flyer = 'Der vollständige Flyer ist bereits fertig. Du kannst ihn direkt herunterladen oder bearbeiten.';
  else if (!canOpenResult) workflowReasons.flyer = 'Für den optionalen Flyer brauchst du zuerst ein Rohmotiv.';
  const before: WorkStep | undefined = state.step === 'brainstorm' ? 'input'
    : state.step === 'result' ? (canOpenMotifs ? 'brainstorm' : 'input') : state.step === 'flyer' ? 'result'
    : state.step === 'motion' ? (workflowReasons[motionBack.current] ? 'input' : motionBack.current) : undefined;
  const after: WorkStep | undefined = state.step === 'input' ? (data.entryMode==='inspiration' ? 'brainstorm' : undefined)
    : state.step === 'brainstorm' ? 'result' : state.step === 'result' ? 'flyer' : undefined;
  const goToWorkStep = (step: WorkStep) => {
    if (state.isGenerating || weeklySaving || workflowReasons[step] || step === state.step) return;
    if (step === 'flyer' && availableImage) {
      openFlyer({ feed:data.generatedImages.feed ?? availableImage, story:data.generatedImages.story ?? null, banner:data.generatedImages.banner ?? null });
      return;
    }
    clearError();
    setState(prev => ({ ...prev,step,error:null }));
  };
  const showWork = () => setStudioView('work');
  const selectView = (view: StudioView) => {
    if(state.isGenerating||weeklySaving)return;
    if (view === 'library') {
      if (weeklyProjects && hasTeamToken) { if (!weeklySaving && !state.isGenerating) setWeeksOpen(true); }
      else setHistoryOpen(true);
      return;
    }
    if (view === 'admin-history') { setHistoryOpen(true); return; }
    if (view === 'reserve') { setCreditAdminOpen(true); return; }
    setStudioView(view);
  };

  if (checkPending) return (
    <div className="studio-app" data-design="bildraum-c">
    <main className="studio-access fixed inset-0 overflow-y-auto px-4 py-8">
      <section className="studio-access-panel" aria-labelledby="access-status-title">
        <h1 id="access-status-title" className="text-xl font-bold">Medienstudio</h1>
        <p className="mt-3 text-svt-green" role={checkFailed ? 'alert' : 'status'}>
          {checkFailed ? 'Der Zugang konnte gerade nicht geprüft werden.' : 'Zugang wird geprüft …'}
        </p>
        {checkFailed ? <button type="button" className="mt-4 min-h-11 border border-svt-green px-4 text-svt-green" onClick={() => {
          if (teamAccessRequired === null) retryBackend();
          else setStoredAccess('pending');
        }}>Erneut versuchen</button> : null}
        <a className="mt-3 inline-flex min-h-11 items-center text-svt-green underline" href="?demo=1">Besucher-Vorschau</a>
      </section>
    </main>
    </div>
  );
  if (showAccessGate) return (
    <div className="studio-app" data-design="bildraum-c">
      <AccessGate onUnlocked={() => { setStoredAccess('verified'); setHasTeamToken(true); setAccessDenied(false); clearError(); }} />
    </div>
  );

  return (
    <div className="studio-app min-h-screen selection:bg-svt-green selection:text-svt-cream" data-studio-view={studioView} data-design="bildraum-c">
      <StudioNavigation weekly={weeklyProjects && hasTeamToken} active={weeksOpen ? 'library' : historyOpen ? weeklyProjects ? 'admin-history' : 'library' : creditAdminOpen ? 'reserve' : studioView}
        select={selectView} demo={demoMode} demoLibrary={demoLibrary} locked={showAccessGate} />
      <div className="studio-main-column" inert={showAccessGate || undefined}>
        <header className="studio-top">
          <div className="studio-top-label"><span>MEDIENSTUDIO</span><span aria-hidden="true">/</span><strong>{studioView === 'overview' ? 'Übersicht' : 'Bildstudio'}</strong></div>
          <StudioStatus demo={demoMode} status={backendStatus} onRetry={retryBackend} />
        </header>
        {demoMode ? <p className="studio-demo-note">{demoLibrary ? 'Lokale Beispieldaten · Keine KI-Anfragen. Kein Zugriff auf Produktionsprojekte.' : 'Beispieldaten · Keine KI-Anfragen. Kein Zugriff auf Teamprojekte.'}</p> : null}
        {!demoMode && backendStatus === 'ready' ? <CreditStatusBanner /> : null}
        {!demoMode && (existingDraft || invalidDraft) ? <DraftControls existingDraft={existingDraft} invalidDraft={invalidDraft} saveState={draftSaveState} error={draftError}
          onSave={saveCurrentDraft} onRestore={() => { restoreExistingDraft(); showWork(); }} onDiscard={discardExistingDraft} /> : null}
        {studioView === 'work' && !showAccessGate && <WorkflowNav current={state.step} before={before} after={after}
          reasons={workflowReasons} waiting={state.isGenerating || weeklySaving} navigate={goToWorkStep} skipMotifs={state.step!=='brainstorm'&&!canOpenMotifs&&data.entryMode!=='inspiration'} finishAtImage={data.imageEditMode==='flyer'&&canOpenResult}/>}
        {!showAccessGate && <main className="studio-main-content">
          {studioView === 'overview' ? <StudioOverview onWork={showWork}
            onFlyer={availableImage && canOpenResult && data.imageEditMode !== 'flyer' ? () => openFlyer({ feed: data.generatedImages.feed ?? availableImage, story: data.generatedImages.story ?? null, banner: data.generatedImages.banner ?? null }) : undefined}
            onMotion={() => openMotion(null)} /> :
          <BildraumFrame step={state.step} art={availableImage} attachPreview={attachPreview}>
          <div className={'studio-work studio-work-' + state.step}>
        {/* Structured Error Display */}
        {appError && (
          <ErrorDisplay
            error={appError}
            onRetry={appError.retryable ? handleRetry : undefined}
            onAdjustPrompt={appError.errorType === 'CONTENT_BLOCKED' ? handleAdjustPrompt : undefined}
            onDismiss={clearError}
          />
        )}
        {weeklyProjects && hasTeamToken && (
          <section aria-label="Mit dem Team teilen" className="bildraum-save mb-5 flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 border border-svt-green/20 bg-white/70 p-4">
            <div>
              <p className="t-rail text-svt-green">Mit dem Team weiterarbeiten</p>
              <p className="mt-1 text-sm text-black/65">{weeklyFeedback || 'Rohmotiv oder Flyer im Wochenverlauf ablegen.'}</p>
            </div>
            <button type="button" className="t-rail min-h-11 bg-svt-green px-4 text-white disabled:opacity-50"
              onClick={() => void saveTeamWork()} disabled={weeklySaving || state.isGenerating || !data.verse.trim() || !data.theme.trim()}>
              {weeklySaving ? 'Wird gespeichert …' : 'Fürs Team speichern'}
            </button>
            <p className="sr-only" aria-live="polite">{weeklyFeedback}</p>
          </section>
        )}
        {renderContent()}

        {/* Eigenstaendiger Einstieg: der woechentliche Fall ist ein Flyer, der
            schon fertig ist — dafuer braucht es die Konzeptphase nicht. Gleiches
            Spaltenraster wie das Formular darueber. */}
        {state.step === 'input' && (
          <aside className="bildraum-motion-shortcut svt-rise mt-16 w-full max-w-5xl border-t border-svt-green/15 pt-10 md:mt-20">
            <div className="grid gap-4 md:grid-cols-[var(--rail)_1fr] md:gap-10">
              <p className="t-rail text-svt-green md:pt-1">Direkt</p>
              <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="t-untertitel text-sm">Der Flyer ist schon fertig?</p>
                  <p className="mt-1 text-[13px] text-black/55">Ohne Konzeptphase: hochladen, Bewegung wählen, fertig.</p>
                </div>
                <button
                  type="button"
                  onClick={() => openMotion(null)}
                  className="svt-press t-rail inline-flex min-h-[44px] items-center gap-2 border border-black px-5 py-3 hover:bg-black hover:text-svt-paper"
                >
                  <Film size={13} aria-hidden="true" /> Flyer animieren
                </button>
              </div>
            </div>
          </aside>
        )}
          </div>
          </BildraumFrame>}
        </main>}
        {studioView === 'work' && state.step === 'input' && weeklyProjects && hasTeamToken && data.verse.trim() && data.theme.trim() ? (
          <section aria-label="Briefing speichern" className="bildraum-save-briefing">
            <button type="button" className="studio-nav-item" onClick={() => void saveTeamWork()} disabled={weeklySaving || state.isGenerating}>
              {weeklySaving ? 'Wird gespeichert …' : 'Briefing fürs Team speichern'}
            </button>
            {weeklyFeedback ? <span role="status">{weeklyFeedback}</span> : null}
          </section>
        ) : null}

        {!demoMode && !existingDraft && !invalidDraft ? <DraftControls existingDraft={existingDraft} invalidDraft={invalidDraft} saveState={draftSaveState} error={draftError}
          onSave={saveCurrentDraft} onRestore={() => { restoreExistingDraft(); showWork(); }} onDiscard={discardExistingDraft} /> : null}

      </div>

      {weeksOpen ? <TeamWeeklyProjects onResume={handleWeeklyResume}
        onClose={() => setWeeksOpen(false)} onAuthError={weeklyAuthError} /> : null}
      {/* Project History Panel */}
      <Suspense fallback={null}>
        {historyOpen ? (
          <ProjectHistory
            isOpen={historyOpen}
            onClose={() => setHistoryOpen(false)}
            onLoadProject={handleLoadProject}
            previewOnly={demoLibrary}
          />
        ) : null}
        {creditAdminOpen ? (
          <CreditAdmin isOpen={creditAdminOpen} onClose={() => setCreditAdminOpen(false)} />
        ) : null}
      </Suspense>


    </div>
  );
};

export default App;
