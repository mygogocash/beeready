/** Web no-op: browsers already provide synchronous `localStorage`. */
export function installNativeStorage(): Promise<void> {
  return Promise.resolve();
}

export async function readNativeItem(key: string): Promise<string | null> {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export async function writeNativeItem(key: string, value: string): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Storage full or blocked.
  }
}

export async function removeNativeItem(key: string): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // Storage blocked.
  }
}

export async function removeNativeKeysByPrefix(prefix: string): Promise<void> {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Storage blocked.
  }
}
