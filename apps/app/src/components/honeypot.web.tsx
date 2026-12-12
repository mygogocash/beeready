/**
 * The contact form's honeypot: a plain <input name="website"> that people never see or reach
 * (off-screen, aria-hidden, no tab stop, autocomplete off). Form-filling bots fill it in; the
 * Worker then drops the message while answering as if it had worked.
 */
export function Honeypot({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', left: -10000, top: 0, width: 1, height: 1, overflow: 'hidden' }}>
      <label htmlFor="contact-website">เว็บไซต์ (เว้นว่างไว้)</label>
      <input
        id="contact-website"
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="contact-website"
      />
    </div>
  );
}
