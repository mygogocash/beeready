/** Native placeholder (web is the only target in v1): saving a file is web-only. */
export function saveFile(_blob: Blob, _fileName: string): boolean {
  return false;
}
