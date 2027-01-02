/**
 * A picture (`<img>`) can't use the page's fonts, so a diagram shown as one carries its own copy of
 * Sarabun, the font the diagrams are drawn for. The files are our own (public/fonts, the ones the
 * page uses too), fetched once and added after the SVG was made safe.
 */
const FACES = [
  [400, '/fonts/Sarabun_400Regular.woff2'],
  [700, '/fonts/Sarabun_700Bold.woff2'],
] as const;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export function withFont(svg: string, css: string): string {
  return css ? svg.replace(/^<svg\b[^>]*>/i, (open) => `${open}<style>${css}</style>`) : svg;
}

let loading: Promise<string> | null = null;

/** The @font-face rules, or '' when a file can't be loaded (the picture then shows in a plain font). */
export function diagramFontCss(): Promise<string> {
  loading ??= Promise.all(
    FACES.map(async ([weight, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`font ${res.status}`);
      const data = toBase64(new Uint8Array(await res.arrayBuffer()));
      return `@font-face{font-family:Sarabun;font-weight:${weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
    }),
  ).then(
    (rules) => rules.join(''),
    () => {
      loading = null; // the next diagram tries again
      return '';
    },
  );
  return loading;
}
