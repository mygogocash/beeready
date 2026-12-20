import type { CSSProperties, ReactNode } from 'react';

/**
 * Web-only semantic HTML5 primitives for the Expo Router landing page.
 * Emits real landmarks, heading hierarchy (`h1` -> `h2` -> `h3`), crawlable `<a href>`,
 * explicit image dimensions (CLS = 0), and inline Schema.org JSON-LD for SEO/AEO/GEO engines.
 */

type BoxProps = {
  id?: string;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  children?: ReactNode;
};

type HeadingProps = {
  id?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
};

type AnchorProps = {
  href: string;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  external?: boolean;
  children?: ReactNode;
};

type ImgProps = {
  src: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  style?: CSSProperties;
  priority?: boolean;
};

export function SemanticHeader({ id, className, style, ariaLabel, children }: BoxProps) {
  return (
    <header id={id} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </header>
  );
}

export function SemanticNav({ id, className, style, ariaLabel, children }: BoxProps) {
  return (
    <nav id={id} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </nav>
  );
}

export function SemanticMain({ id, className, style, children }: BoxProps) {
  return (
    <main id={id} className={className} style={style}>
      {children}
    </main>
  );
}

export function SemanticSection({ id, className, style, ariaLabel, children }: BoxProps) {
  return (
    <section id={id} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </section>
  );
}

export function SemanticArticle({ id, className, style, children }: BoxProps) {
  return (
    <article id={id} className={className} style={style}>
      {children}
    </article>
  );
}

export function SemanticFooter({ id, className, style, ariaLabel, children }: BoxProps) {
  return (
    <footer id={id} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </footer>
  );
}

export function H1({ id, className, style, children }: HeadingProps) {
  return (
    <h1 id={id} className={className} style={style}>
      {children}
    </h1>
  );
}

export function H2({ id, className, style, children }: HeadingProps) {
  return (
    <h2 id={id} className={className} style={style}>
      {children}
    </h2>
  );
}

export function H3({ id, className, style, children }: HeadingProps) {
  return (
    <h3 id={id} className={className} style={style}>
      {children}
    </h3>
  );
}

export function P({ id, className, style, children }: HeadingProps) {
  return (
    <p id={id} className={className} style={style}>
      {children}
    </p>
  );
}

export function SemanticLink({ href, className, style, ariaLabel, external, children }: AnchorProps) {
  return (
    <a
      href={href}
      className={className}
      style={style}
      aria-label={ariaLabel}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      {children}
    </a>
  );
}

export function SemanticImg({ src, alt, width, height, className, style, priority }: ImgProps) {
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
      style={style}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      aria-hidden={alt === '' ? true : undefined}
    />
  );
}

export function JsonLdScript({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      // Safe: serialized from static trusted schema object in data.ts (escape `<` for HTML parser safety).
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}

export function LandingStyleSheet({ css }: { css: string }) {
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}
