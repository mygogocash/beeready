/** Opens the cookie settings from a link in the page (there is no floating cookie button). */
let open: (() => void) | null = null;
export const onOpenCookieSettings = (f: (() => void) | null) => void (open = f);
export const openCookieSettings = () => open?.();
