import React, { useState } from 'react';
import { Eye, KeyRound, Loader2 } from 'lucide-react';
import { checkTeamAccess, extractAppError } from '../services/geminiService';
import { writeTeamToken } from '../services/teamAccess';

interface AccessGateProps {
  onUnlocked: () => void;
}

/**
 * Zugangstor vor den kostenpflichtigen Teilen der App.
 *
 * Warum: Die Adresse ist oeffentlich erreichbar. Ohne Tor generiert jeder, der
 * sie kennt, auf Kosten der Schule.
 *
 * Als Ebene UEBER der App, nicht statt ihr: Der Server meldet erst nach dem
 * Kaltstart, ob er ein Wort verlangt. Bis dahin kann das Team schon tippen —
 * erscheint das Tor danach, bleibt alles Eingegebene erhalten.
 *
 * Die oeffentliche Vorschau (`?demo=1`) bleibt unberuehrt; sie ruft nichts auf,
 * was kostet.
 */
const AccessGate: React.FC<AccessGateProps> = ({ onUnlocked }) => {
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const token = draft.trim();
    if (!token || checking) return;

    setChecking(true);
    setError(null);
    try {
      const ok = await checkTeamAccess(token);
      if (!ok) {
        setError('Das Zugangswort stimmt nicht.');
        return;
      }
      writeTeamToken(token);
      onUnlocked();
    } catch (err) {
      // Netzfehler oder Kaltstart sind kein falsches Wort.
      setError(extractAppError(err).message);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="access-gate-title"
      className="studio-access fixed inset-0 z-[100] overflow-y-auto px-4 py-8 text-black"
    >
      <div className="studio-access-panel">
      <img
        src="/brand/studio/svt-wordmark-black.png"
        alt="Schule von Tyrannus"
        className="studio-mark mb-7"
        width="160"
        height="104"
      />

      <form onSubmit={handleSubmit} aria-busy={checking} className="w-full max-w-sm">
        <p className="t-rail text-svt-green">Medienstudio</p>
        <h1 id="access-gate-title" className="mt-1 text-2xl font-bold tracking-tight">Zugang fürs Team</h1>
        <p className="mt-2 text-sm text-black/65">
          Das Bildstudio ist dem Social-Media-Team vorbehalten, weil jede
          Generierung Kosten verursacht. Deine Eingaben bleiben erhalten.
        </p>

        <label htmlFor="team-token" className="t-rail mt-8 block text-black/65">
          Zugangswort
        </label>
        <div className="mt-2 flex items-center gap-2 border border-black/20 bg-white px-3 focus-within:border-svt-green focus-within:ring-2 focus-within:ring-svt-green">
          <KeyRound size={14} className="flex-shrink-0 text-svt-green" aria-hidden="true" />
          <input
            id="team-token"
            type="password"
            disabled={checking}
            autoFocus
            autoComplete="current-password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'team-token-error' : undefined}
            className="min-h-[44px] w-full bg-transparent py-3 text-sm outline-none"
          />
        </div>

        {error && (
          <p id="team-token-error" role="alert" className="mt-3 border border-svt-sand bg-svt-sand/20 p-3 text-[12px] text-black/75">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!draft.trim() || checking}
          className="svt-press t-rail mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 bg-black px-8 py-4 text-white hover:bg-svt-green disabled:cursor-not-allowed disabled:bg-black/10 disabled:text-black/35"
        >
          {checking ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
          {checking ? 'Wird geprüft…' : 'Weiter'}
        </button>
      </form>

      <a
        href="?demo=1"
        className="t-rail mt-10 inline-flex min-h-[44px] items-center gap-1.5 text-black/55 underline-offset-4 hover:text-black hover:underline"
      >
        <Eye size={12} aria-hidden="true" /> Nur ansehen: Besucher-Vorschau
      </a>
      </div>
    </div>
  );
};

export default AccessGate;
