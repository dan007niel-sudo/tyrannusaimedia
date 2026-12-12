export function dataUriToBlob(dataUri: string): Blob {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(dataUri);
  if (!m) throw Error('Dieses Bildformat kann nicht im Team gespeichert werden.');
  const raw = atob(dataUri.slice(m[0].length));
  const view = Uint8Array.from(raw, c => c.charCodeAt(0));
  return new Blob([view], { type:m[1] });
}
