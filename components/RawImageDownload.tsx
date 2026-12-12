import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { apiUrl } from '../services/apiBase';
import { dataUriToBlob, saveBlob } from '../utils/saveFile';

interface RawImageDownloadProps {
  /** Bild wie im Bild-Schritt: Bucket-URL, Data-URI oder Demo-SVG. */
  image: string;
  /** Formatname fuer den Dateinamen (`feed`, `story`, …). */
  formatKey: string;
  isDemoMode?: boolean;
  className: string;
  children: React.ReactNode;
}

const extensionFor = (mimeType: string) =>
  mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : mimeType === 'image/svg+xml' ? 'svg' : 'png';

/**
 * Das unbearbeitete Bild herunterladen — dieselben drei Wege wie im
 * Bild-Schritt (`ImageWorkspace`): gespeicherte URL ueber den
 * Download-Endpunkt, eingebettete Daten per Formular, Vorschau per Blob.
 * Hier fuer den Flyer-Schritt, damit dort niemand festsitzt, der nur das Bild
 * will. Der Bild-Schritt selbst bleibt bewusst unveraendert.
 */
const RawImageDownload: React.FC<RawImageDownloadProps> = ({ image, formatKey, isDemoMode = false, className, children }) => {
  const [error, setError] = useState<string | null>(null);
  const filename = (mimeType = 'image/png') => `tyrannus-media-${formatKey}-${Date.now()}.${extensionFor(mimeType)}`;

  const handleBlob = async () => {
    setError(null);
    try {
      const blob = dataUriToBlob(image);
      await saveBlob(blob, filename(blob.type), 'Tyrannus Media Bild');
    } catch {
      setError('Das Bild konnte nicht gespeichert werden. Bitte versuche es erneut.');
    }
  };

  let action: React.ReactNode;
  if (isDemoMode && image.startsWith('/brand/studio/')) {
    action = <a href={image} download={filename()} className={className}>{children}</a>;
  } else if (image.startsWith('https://')) {
    const href = `${apiUrl('/api/download-image')}?${new URLSearchParams({ url: image, filename: filename() }).toString()}`;
    action = <a href={href} className={className}>{children}</a>;
  } else if (image.startsWith('data:') && !isDemoMode) {
    action = (
      <form
        action={`${apiUrl('/api/download-embedded-image')}?${new URLSearchParams({ filename: filename() }).toString()}`}
        method="post"
        encType="text/plain"
      >
        <input type="hidden" name="image_data" value={image} />
        <button type="submit" className={className}>{children}</button>
      </form>
    );
  } else {
    action = <button type="button" onClick={handleBlob} className={className}>{children}</button>;
  }

  return (
    <div>
      {action}
      {error && <p role="alert" className="mt-2 text-[13px] text-svt-cream/85">{error}</p>}
    </div>
  );
};

export default RawImageDownload;
