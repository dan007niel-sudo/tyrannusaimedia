import React from 'react';
import { Image } from 'lucide-react';
import type { GenerationState } from '../types';

export const BILDRAUM_ART = '/brand/bildraum/lichtbogen.webp';
type Props = {
  step: GenerationState['step']; art?: string | null; children: React.ReactNode;
  attachPreview: React.RefCallback<HTMLDivElement>;
};

export function BildraumFrame({ step, art, children, attachPreview }: Props) {
  const visual = step === 'result' && art ? art : BILDRAUM_ART;
  const isWorkPreview = step === 'result' || step === 'flyer';
  return <section className={'bildraum-stage bildraum-stage-' + step} aria-label="Bildraum">
    <div className="bildraum-backdrop" aria-hidden="true"><img src={visual} alt="" width="960" height="1200" fetchPriority={step === 'input' ? 'high' : 'auto'} /></div>
    <div className="bildraum-intro">
      <p className="bildraum-eyebrow"><Image size={13} aria-hidden="true" /> VISUELLES MEDIENSTUDIO</p>
      {step === 'input' ? <h1>Bildraum.</h1> : <p className="bildraum-title" aria-hidden="true">Bildraum.</p>}
      <p className="bildraum-intro-copy">Von der Bibelstelle zum Motiv. Und wenn du willst: zum fertigen Flyer.</p>
    </div>
    <div className="bildraum-dock">{children}</div>
    {isWorkPreview ? <div ref={attachPreview} className="bildraum-stage-preview" /> : <figure className="bildraum-art-sample">
      <img src={visual} alt="Beispielmotiv: Licht fällt durch einen steinernen Torbogen" width="960" height="1200" loading="lazy" />
      <figcaption>Motivstudie / Lichtspur</figcaption>
    </figure>}
  </section>;
}
