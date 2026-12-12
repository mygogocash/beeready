/**
 * Structured data (schema.org JSON-LD) in the page body, which search engines read as well as the
 * head. Rendered into the static HTML; "<" is escaped so the text can never close the script tag.
 */
export function JsonLd({ data }: { data: object }) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
