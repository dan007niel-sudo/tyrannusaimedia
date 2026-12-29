import { ArrowLeft, ArrowRight, Focus } from 'lucide-react';
import { CORE_STEPS, STEP_LABEL, WorkStep } from '../utils/workflowSteps';

type Props = {
  current: WorkStep; before?: WorkStep; after?: WorkStep;
  reasons: Partial<Record<WorkStep,string>>; waiting: boolean; skipMotifs?:boolean; finishAtImage?:boolean; navigate: (step: WorkStep) => void;
};

export function WorkflowNav({current,before,after,reasons,waiting,navigate,skipMotifs=false,finishAtImage=false}: Props) {
  const steps=CORE_STEPS.filter(step=>!(skipMotifs&&step==='brainstorm')&&!(finishAtImage&&step==='flyer'));
  const label=(step:WorkStep)=>step==='result'?'Arbeitsraum':STEP_LABEL[step];
  if(finishAtImage&&after==='flyer')after=undefined;
  const reason = waiting ? 'Ein Auftrag läuft noch. Warte, bis er abgeschlossen ist.' : after ? reasons[after] : current === 'flyer'
    ? 'Das Layout ist der letzte Schritt. Deine Downloads stehen bei der Vorschau.' : current === 'motion'
    ? 'Bewegung ist ein eigener, optionaler Schritt.' : '';
  const click = (step?: WorkStep) => { if(step && !waiting && !reasons[step]) navigate(step); };
  return <div className="bildraum-workflow-nav">
    <nav aria-label="Schritte im Bildstudio" className="bildraum-workflow-inner">
      <ol className={"bildraum-workflow-steps steps-"+steps.length}>
        {steps.map((step,i) => <li key={step}>
          <button type="button" aria-current={current===step ? 'step':undefined}
            aria-disabled={waiting || !!reasons[step]} aria-describedby={reasons[step] ? 'bildraum-next-reason':undefined}
            onClick={()=>click(step)}>
            <span aria-hidden="true">{i+1}</span> {label(step)}
          </button>
        </li>)}
      </ol>
      <div className="bildraum-workflow-controls">
        <button type="button" aria-disabled={!before || waiting} onClick={()=>click(before)}><ArrowLeft size={16} aria-hidden="true" /> Zurück {before && <span>· {label(before)}</span>}</button>
        <button type="button" aria-disabled={!after || waiting || !!(after && reasons[after])} aria-describedby="bildraum-next-reason" onClick={()=>click(after)}>Weiter {after && <span>· {label(after)}</span>} <ArrowRight size={16} aria-hidden="true" /></button>
      </div>
    </nav>
    <p id="bildraum-next-reason" className={`bildraum-next-reason ${!reason&&current!=='flyer'&&!waiting?'is-routine':''}`} aria-live="polite">
      {current === 'flyer' && !waiting ? <a href="#bildraum-flyer-preview" className="bildraum-preview-jump">
        <Focus size={14} aria-hidden="true" /> Vorschau und Titelposition
      </a> : reason || 'Schritte wechseln startet keine KI-Anfrage.'}
    </p>
  </div>;
}
