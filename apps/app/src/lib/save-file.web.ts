/**
 * Saves a file the app downloaded with fetch (the browser's download, or its share/save sheet on
 * iOS). Returns false where the page cannot start a download.
 */
export function saveFile(blob: Blob, fileName: string): boolean {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: Safari reads the blob after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
