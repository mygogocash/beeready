/**
 * Strict allow-list validator/sanitizer for inline SVG diagrams embedded in lessons and solutions.
 * Rejects active content, external references, style-based loads, and malformed/multi-root markup.
 */

const FORBIDDEN_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
]);

const ANIMATION_TAGS = new Set(['animate', 'animatemotion', 'animatetransform', 'set']);

const DANGEROUS_STYLE_RE = /@import|url\s*\(|expression\s*\(/i;
const DANGEROUS_DATA_HTML_RE = /data:\s*text\/html/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const EVENT_HANDLER_RE = /^on[a-z]+$/;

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

function decodeEntities(input: string): string {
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
  const decoded = decodeEntities(raw);
  const compact = decoded.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  return (
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:text/html') ||
    DANGEROUS_DATA_HTML_RE.test(decoded)
  );
}

function isHrefAttr(lowerName: string): boolean {
  return lowerName === 'href' || lowerName === 'xlink:href' || lowerName.endsWith(':href');
}

function isAttrNameChar(ch: string): boolean {
  return /[A-Za-z0-9_:.-]/.test(ch);
}

function isWs(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

/**
 * Validates an SVG string for safe inline rendering. Returns an empty array when safe, or a list
 * of validation error messages describing every rule violation found.
 */
export function validateSafeSvg(svg: string): string[] {
  if (typeof svg !== 'string') return ['svg must be a string'];
  const trimmed = svg.trim();
  if (!trimmed) return ['svg is empty'];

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
  let rootClosed = false;
  const tagStack: string[] = [];

  while (i < trimmed.length) {
    const lt = trimmed.indexOf('<', i);
    if (lt === -1) {
      if (trimmed.slice(i).trim().length > 0 && (svgDepth === 0 || rootClosed)) {
        push('extra markup outside root <svg>');
      }
      break;
    }

    if (trimmed.slice(i, lt).trim().length > 0 && (svgDepth === 0 || rootClosed)) {
      push('extra markup outside root <svg>');
    }

    if (rootClosed) {
      push('extra markup after root </svg>');
    }

    // Comment nodes (reject malformed HTML comment endings).
    if (trimmed.startsWith('<!--', lt)) {
      if (lt === 0) push('extra markup before root <svg>');
      const close = trimmed.indexOf('-->', lt + 4);
      if (close === -1) {
        push('unclosed comment');
        break;
      }
      const body = trimmed.slice(lt + 4, close);
      if (body.startsWith('>') || body.startsWith('->') || body.includes('--!>')) {
        push('malformed comment');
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
      const m = /^<\/([A-Za-z][A-Za-z0-9:_-]*)\s*>/.exec(trimmed.slice(lt));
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
      i = lt + m[0].length;
      continue;
    }

    // Opening or self-closing tag.
    const openMatch = /^<([A-Za-z][A-Za-z0-9:_-]*)(?=[\s/>])/.exec(trimmed.slice(lt));
    if (!openMatch) {
      push('malformed tag');
      break;
    }
    const tag = openMatch[1]!.toLowerCase();
    if (svgDepth === 0 && tag !== 'svg') {
      push('extra markup outside root <svg>');
    }
    if (FORBIDDEN_TAGS.has(tag)) {
      push(`disallowed tag <${tag}>`);
    }

    let j = lt + openMatch[0].length;
    let selfClosing = false;
    let tagClosed = false;

    while (j < trimmed.length) {
      while (j < trimmed.length && isWs(trimmed[j]!)) j += 1;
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

      const nameStart = j;
      while (j < trimmed.length && isAttrNameChar(trimmed[j]!)) j += 1;
      const attrName = trimmed.slice(nameStart, j);
      if (!attrName) {
        push(`malformed attribute in <${tag}>`);
        j += 1;
        continue;
      }

      while (j < trimmed.length && isWs(trimmed[j]!)) j += 1;
      let attrValue = '';
      if (trimmed[j] === '=') {
        j += 1;
        while (j < trimmed.length && isWs(trimmed[j]!)) j += 1;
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
          const valStart = j;
          while (j < trimmed.length && !isWs(trimmed[j]!) && trimmed[j] !== '>') j += 1;
          // Handle trailing slash of a self-closing tag only when unquoted value ended at />.
          if (trimmed[j] === '>' && j > valStart && trimmed[j - 1] === '/') {
            attrValue = trimmed.slice(valStart, j - 1);
            j -= 1;
          } else {
            attrValue = trimmed.slice(valStart, j);
          }
        }
      }

      const lowerAttr = attrName.toLowerCase();
      if (EVENT_HANDLER_RE.test(lowerAttr)) {
        push(`disallowed event handler attribute ${attrName}`);
      }
      if (hasDangerousScheme(attrValue)) {
        push(`disallowed URI scheme in ${attrName}`);
      }
      if (lowerAttr === 'style') {
        const decodedStyle = decodeEntities(attrValue);
        if (DANGEROUS_STYLE_RE.test(decodedStyle)) {
          push('disallowed style declaration');
        }
      }
      if (isHrefAttr(lowerAttr)) {
        const ref = decodeEntities(attrValue).trim();
        if (!ref.startsWith('#') || CONTROL_CHAR_RE.test(ref)) {
          push(`disallowed external reference in ${attrName}`);
        }
      }
      if (ANIMATION_TAGS.has(tag) && lowerAttr === 'attributename') {
        const target = decodeEntities(attrValue).replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
        if (isHrefAttr(target)) {
          push(`disallowed <${tag}> targeting ${target}`);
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
      } else {
        svgDepth += 1;
        tagStack.push(tag);
      }
    } else if (!selfClosing) {
      if (tag === 'style') {
        const closeRe = /<\/style\s*>/gi;
        closeRe.lastIndex = j;
        const closeMatch = closeRe.exec(trimmed);
        if (!closeMatch) {
          push('unclosed <style>');
          break;
        }
        const rawStyle = trimmed.slice(j, closeMatch.index);
        const decodedStyle = decodeEntities(rawStyle);
        if (DANGEROUS_STYLE_RE.test(rawStyle) || DANGEROUS_STYLE_RE.test(decodedStyle)) {
          push('disallowed <style> rule');
        }
        if (hasDangerousScheme(rawStyle)) {
          push('disallowed URI scheme in <style>');
        }
        if (rawStyle.includes('<')) {
          push('disallowed markup inside <style>');
        }
        i = closeMatch.index + closeMatch[0].length;
        continue;
      }
      tagStack.push(tag);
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
