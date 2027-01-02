/**
 * Strict allow-list validator/sanitizer for inline SVG diagrams embedded in lessons and solutions.
 * Rejects comments, directives, HTML/foreign-content elements, active/animation elements, styles
 * (except safe sizing/display declarations on the root <svg>), external URLs, dangerous schemes,
 * malformed/multi-root markup, and oversized/over-nested SVGs.
 */

const MAX_SVG_BYTES = 131_072; // 128 KiB
const MAX_SVG_ELEMENTS = 1_000;
const MAX_SVG_DEPTH = 16;

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
]);

const ALLOWED_ATTRS = new Set([
  'aria-label',
  'cx',
  'cy',
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'font-family',
  'font-size',
  'font-weight',
  'height',
  'opacity',
  'points',
  'r',
  'role',
  'rx',
  'ry',
  'stroke',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-width',
  'text-anchor',
  'transform',
  'viewbox',
  'width',
  'x',
  'x1',
  'x2',
  'xml:space',
  'xmlns',
  'y',
  'y1',
  'y2',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'clip-path',
  'clip-rule',
  'dominant-baseline',
  'alignment-baseline',
  'letter-spacing',
  'style', // Restricted to root <svg> with strict safe declarations only.
]);

const LOCAL_URL_ATTRS = new Set(['clip-path', 'fill', 'stroke']);
const SAFE_SVG_NS = 'http://www.w3.org/2000/svg';
const SAFE_ID_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const LOCAL_URL_RE = /^url\(\s*#[A-Za-z_][A-Za-z0-9_.-]*\s*\)$/;
const DANGEROUS_DATA_HTML_RE = /data:\s*text\/html/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const STYLE_FORBIDDEN_RE = /\\|\/\*|url|@|expression|&|<|>/i;
const STYLE_LEN_RE = /^(?:\d+(?:\.\d+)?(?:px|%|em|rem)|0|none)$/i;
const STYLE_DIM_RE = /^(?:\d+(?:\.\d+)?(?:px|%|em|rem)|0|auto)$/i;
const STYLE_DISPLAY_RE = /^(?:block|inline|inline-block|none)$/i;

const CLOSE_TAG_RE = /<\/([A-Za-z][A-Za-z0-9:_-]*)\s*>/y;
const OPEN_TAG_RE = /<([A-Za-z][A-Za-z0-9:_-]*)(?=[\s/>])/y;
const ATTR_NAME_RE = /[A-Za-z0-9_:.-]+/y;
const UNQUOTED_ATTR_RE = /[^\s>]+/y;
const WS_RE = /[ \t\n\r\f]+/y;

const TRANSFORM_CMD_RE = /\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^()]*)\)/y;
const NUM_TOKEN_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;
const TRANSFORM_ARITY: Readonly<Record<string, readonly number[]>> = {
  matrix: [6],
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewx: [1],
  skewy: [1],
};

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&',
};

function utf8ByteLength(input: string): number {
  let bytes = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function decodeEntities(input: string): string {
  if (!input.includes('&')) return input;
  let out = input;
  for (let pass = 0; pass < 3; pass++) {
    const next = out.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (match, body: string) => {
      const lower = body.toLowerCase();
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) && match.endsWith(';')
        ? NAMED_ENTITIES[lower]!
        : match;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

function hasDangerousScheme(raw: string): boolean {
  if (!raw.includes(':') && !raw.includes('&')) return false;
  const decoded = decodeEntities(raw);
  const compact = decoded.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  return (
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:') ||
    DANGEROUS_DATA_HTML_RE.test(decoded)
  );
}

function isWs(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function hasNonWs(input: string, start: number, end: number): boolean {
  for (let k = start; k < end; k += 1) {
    if (!isWs(input[k]!)) return true;
  }
  return false;
}

function isValidRootStyle(raw: string): boolean {
  if (CONTROL_CHAR_RE.test(raw) || STYLE_FORBIDDEN_RE.test(raw)) return false;
  let count = 0;
  for (const decl of raw.split(';')) {
    const part = decl.trim();
    if (!part) continue;
    const colon = part.indexOf(':');
    if (colon === -1 || part.indexOf(':', colon + 1) !== -1) return false;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!val) return false;
    if (prop === 'max-width') {
      if (!STYLE_LEN_RE.test(val)) return false;
    } else if (prop === 'width' || prop === 'height') {
      if (!STYLE_DIM_RE.test(val)) return false;
    } else if (prop === 'display') {
      if (!STYLE_DISPLAY_RE.test(val)) return false;
    } else {
      return false;
    }
    count += 1;
  }
  return count > 0;
}

function isValidTransform(raw: string): boolean {
  if (!raw || CONTROL_CHAR_RE.test(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  TRANSFORM_CMD_RE.lastIndex = 0;
  let count = 0;
  while (TRANSFORM_CMD_RE.lastIndex < trimmed.length) {
    const m = TRANSFORM_CMD_RE.exec(trimmed);
    if (!m) return false;
    const allowedArity = TRANSFORM_ARITY[m[1]!.toLowerCase()];
    if (!allowedArity) return false;
    const args = m[2]!.trim();
    if (!args) return false;
    const tokens = args.split(/\s*,\s*|\s+/);
    if (!allowedArity.includes(tokens.length)) return false;
    if (!tokens.every((t) => NUM_TOKEN_RE.test(t))) return false;
    count += 1;
    WS_RE.lastIndex = TRANSFORM_CMD_RE.lastIndex;
    if (WS_RE.test(trimmed)) TRANSFORM_CMD_RE.lastIndex = WS_RE.lastIndex;
    if (trimmed[TRANSFORM_CMD_RE.lastIndex] === ',') {
      TRANSFORM_CMD_RE.lastIndex += 1;
      if (TRANSFORM_CMD_RE.lastIndex >= trimmed.length) return false;
    }
  }
  return count > 0;
}

/**
 * Validates an SVG string for safe inline rendering. Returns an empty array when safe, or a list
 * of validation error messages describing every rule violation found.
 */
export function validateSafeSvg(svg: string): string[] {
  if (typeof svg !== 'string') return ['svg must be a string'];
  const trimmed = svg.trim();
  if (!trimmed) return ['svg is empty'];
  if (trimmed.length > MAX_SVG_BYTES || utf8ByteLength(trimmed) > MAX_SVG_BYTES) {
    return [`svg exceeds max size of ${MAX_SVG_BYTES} bytes`];
  }

  const errors: string[] = [];
  const push = (msg: string) => {
    if (!errors.includes(msg)) errors.push(msg);
  };

  if (!/^<svg(?=[\s>])/i.test(trimmed)) {
    push('svg must start with <svg');
  }
  if (!/<\/svg>$/i.test(trimmed)) {
    push('svg must end with </svg>');
  }

  let i = 0;
  let svgDepth = 0;
  let elementCount = 0;
  let rootClosed = false;
  const tagStack: string[] = [];

  while (i < trimmed.length) {
    const lt = trimmed.indexOf('<', i);
    if (lt === -1) {
      if (hasNonWs(trimmed, i, trimmed.length) && (svgDepth === 0 || rootClosed)) {
        push('extra markup outside root <svg>');
      }
      break;
    }

    if (hasNonWs(trimmed, i, lt) && (svgDepth === 0 || rootClosed)) {
      push('extra markup outside root <svg>');
    }

    if (rootClosed) {
      push('extra markup after root </svg>');
    }

    // Reject all comments to prevent comment-parsing differentials and HTML5 breakout tricks.
    if (trimmed.startsWith('<!--', lt)) {
      push('disallowed comment in svg');
      const close = trimmed.indexOf('-->', lt + 4);
      if (close === -1) {
        push('unclosed comment');
        break;
      }
      i = close + 3;
      continue;
    }

    if (trimmed.startsWith('<!', lt) || trimmed.startsWith('<?', lt)) {
      push('disallowed XML declaration or directive');
      const gt = trimmed.indexOf('>', lt + 2);
      if (gt === -1) break;
      i = gt + 1;
      continue;
    }

    // Closing tag.
    if (trimmed[lt + 1] === '/') {
      CLOSE_TAG_RE.lastIndex = lt;
      const m = CLOSE_TAG_RE.exec(trimmed);
      if (!m) {
        push('malformed closing tag');
        break;
      }
      const tag = m[1]!.toLowerCase();
      if (tagStack.length === 0 || tagStack[tagStack.length - 1] !== tag) {
        push(`unbalanced closing tag </${tag}>`);
      } else {
        tagStack.pop();
      }
      if (tag === 'svg') {
        svgDepth -= 1;
        if (svgDepth < 0) {
          push('unbalanced </svg>');
          svgDepth = 0;
        } else if (svgDepth === 0) {
          rootClosed = true;
        }
      }
      i = CLOSE_TAG_RE.lastIndex;
      continue;
    }

    // Opening or self-closing tag.
    OPEN_TAG_RE.lastIndex = lt;
    const openMatch = OPEN_TAG_RE.exec(trimmed);
    if (!openMatch) {
      push('malformed tag');
      break;
    }
    const tag = openMatch[1]!.toLowerCase();
    elementCount += 1;
    if (elementCount > MAX_SVG_ELEMENTS) {
      push(`svg exceeds max element count of ${MAX_SVG_ELEMENTS}`);
      break;
    }
    if (svgDepth === 0 && tag !== 'svg') {
      push('extra markup outside root <svg>');
    }
    if (!ALLOWED_TAGS.has(tag)) {
      push(`disallowed tag <${tag}>`);
    }

    let j = OPEN_TAG_RE.lastIndex;
    let selfClosing = false;
    let tagClosed = false;
    const seenAttrs = new Set<string>();

    while (j < trimmed.length) {
      WS_RE.lastIndex = j;
      if (WS_RE.test(trimmed)) j = WS_RE.lastIndex;
      if (j >= trimmed.length) break;
      if (trimmed[j] === '>') {
        j += 1;
        tagClosed = true;
        break;
      }
      if (trimmed[j] === '/' && trimmed[j + 1] === '>') {
        j += 2;
        selfClosing = true;
        tagClosed = true;
        break;
      }

      ATTR_NAME_RE.lastIndex = j;
      const nameMatch = ATTR_NAME_RE.exec(trimmed);
      if (!nameMatch) {
        push(`malformed attribute in <${tag}>`);
        j += 1;
        continue;
      }
      const attrName = nameMatch[0];
      j = ATTR_NAME_RE.lastIndex;

      WS_RE.lastIndex = j;
      if (WS_RE.test(trimmed)) j = WS_RE.lastIndex;
      let attrValue = '';
      let hasValue = false;
      if (trimmed[j] === '=') {
        hasValue = true;
        j += 1;
        WS_RE.lastIndex = j;
        if (WS_RE.test(trimmed)) j = WS_RE.lastIndex;
        const quote = trimmed[j];
        if (quote === '"' || quote === "'") {
          const end = trimmed.indexOf(quote, j + 1);
          if (end === -1) {
            push(`unterminated attribute value in <${tag}>`);
            j = trimmed.length;
            break;
          }
          attrValue = trimmed.slice(j + 1, end);
          j = end + 1;
        } else {
          UNQUOTED_ATTR_RE.lastIndex = j;
          const valMatch = UNQUOTED_ATTR_RE.exec(trimmed);
          if (valMatch) {
            const rawVal = valMatch[0];
            j = UNQUOTED_ATTR_RE.lastIndex;
            // Handle trailing slash of a self-closing tag only when unquoted value ended at />.
            if (trimmed[j] === '>' && rawVal.endsWith('/')) {
              attrValue = rawVal.slice(0, -1);
              j -= 1;
            } else {
              attrValue = rawVal;
            }
          }
          if (
            attrValue.includes('"') ||
            attrValue.includes("'") ||
            attrValue.includes('`') ||
            attrValue.includes('=')
          ) {
            push(`malformed unquoted attribute value in <${tag}>`);
          }
        }
      }

      const lowerAttr = attrName.toLowerCase();
      if (seenAttrs.has(lowerAttr)) {
        push(`duplicate attribute ${attrName} in <${tag}>`);
      } else {
        seenAttrs.add(lowerAttr);
      }

      if (!ALLOWED_ATTRS.has(lowerAttr)) {
        push(`disallowed attribute ${attrName}`);
        continue;
      }
      if (!hasValue) {
        push(`attribute ${attrName} missing value in <${tag}>`);
        continue;
      }
      if (attrValue.includes('<')) {
        push(`disallowed '<' in attribute ${attrName}`);
      }
      if (hasDangerousScheme(attrValue)) {
        push(`disallowed URI scheme in ${attrName}`);
      }

      if (LOCAL_URL_ATTRS.has(lowerAttr)) {
        if (attrValue.includes('\\') || attrValue.includes('&')) {
          push(`disallowed escape or entity in ${attrName}`);
        } else {
          const stripped = attrValue.replace(/[\u0000-\u001f\u007f]+/g, '');
          if (/url\s*\(/i.test(stripped) && !LOCAL_URL_RE.test(stripped.trim())) {
            push(`disallowed url() reference in ${attrName}`);
          }
        }
      } else if (attrValue.includes(':') || attrValue.includes('(') || attrValue.includes('&')) {
        const decoded = decodeEntities(attrValue).replace(/[\u0000-\u0020\u007f]+/g, '');
        if (/url\(/i.test(decoded)) {
          push(`disallowed url() reference in ${attrName}`);
        }
      }

      if (lowerAttr === 'style') {
        if (tag !== 'svg' || svgDepth !== 0) {
          push(`disallowed style attribute on <${tag}>`);
        } else if (!isValidRootStyle(attrValue)) {
          push('disallowed style declaration');
        }
      } else if (lowerAttr === 'xmlns') {
        if (tag !== 'svg' || attrValue !== SAFE_SVG_NS) {
          push(`disallowed xmlns value in <${tag}>`);
        }
      } else if (lowerAttr === 'xml:space') {
        if (attrValue !== 'preserve' && attrValue !== 'default') {
          push(`disallowed xml:space value in <${tag}>`);
        }
      } else if (lowerAttr === 'transform') {
        if (!isValidTransform(attrValue)) {
          push(`disallowed transform value in <${tag}>`);
        }
      } else if (lowerAttr === 'id') {
        if (!SAFE_ID_RE.test(attrValue)) {
          push(`disallowed id value in <${tag}>`);
        }
      }
    }

    if (!tagClosed) {
      push(`unclosed tag <${tag}>`);
      break;
    }

    if (tag === 'svg') {
      if (selfClosing) {
        if (svgDepth === 0) push('root <svg> must not be self-closing');
        if (tagStack.length + 1 > MAX_SVG_DEPTH) {
          push(`svg exceeds max nesting depth of ${MAX_SVG_DEPTH}`);
          break;
        }
      } else {
        svgDepth += 1;
        tagStack.push(tag);
        if (tagStack.length > MAX_SVG_DEPTH) {
          push(`svg exceeds max nesting depth of ${MAX_SVG_DEPTH}`);
          break;
        }
      }
    } else if (!selfClosing) {
      tagStack.push(tag);
      if (tagStack.length > MAX_SVG_DEPTH) {
        push(`svg exceeds max nesting depth of ${MAX_SVG_DEPTH}`);
        break;
      }
    } else if (tagStack.length + 1 > MAX_SVG_DEPTH) {
      push(`svg exceeds max nesting depth of ${MAX_SVG_DEPTH}`);
      break;
    }

    i = j;
  }

  if (svgDepth !== 0 || tagStack.length > 0) {
    push('unbalanced tags in svg');
  }

  return errors;
}

/** Returns the trimmed SVG string when `validateSafeSvg` passes, or `null` otherwise. */
export function sanitizeSafeSvg(svg: string): string | null {
  if (typeof svg !== 'string') return null;
  const trimmed = svg.trim();
  return validateSafeSvg(trimmed).length === 0 ? trimmed : null;
}
