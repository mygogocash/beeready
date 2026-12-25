/**
 * Wraps a D1 binding and counts statements, so /api/me can prove whether a session came from the
 * signed cookie cache (0 queries) or from D1.
 */
export function countingD1(db: D1Database): { db: D1Database; count: () => number } {
  let n = 0;
  const rawOf = new WeakMap<object, D1PreparedStatement>();
  const wrapStmt = (raw: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === 'bind') {
          return (...args: unknown[]) => wrapStmt((value as (...a: unknown[]) => D1PreparedStatement).apply(target, args));
        }
        if (prop === 'first' || prop === 'all' || prop === 'run' || prop === 'raw') {
          return (...args: unknown[]) => {
            n += 1;
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    rawOf.set(proxy, raw);
    return proxy;
  };
  const wrapped = new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === 'prepare') {
        return (...args: unknown[]) => wrapStmt((value as (...a: unknown[]) => D1PreparedStatement).apply(target, args));
      }
      if (prop === 'batch') {
        return (stmts: D1PreparedStatement[]) => {
          const unwrapped = Array.isArray(stmts) ? stmts.map((s) => rawOf.get(s) ?? s) : stmts;
          n += Array.isArray(unwrapped) ? unwrapped.length : 1;
          return (value as (...a: unknown[]) => unknown).call(target, unwrapped);
        };
      }
      if (prop === 'exec') {
        return (...args: unknown[]) => {
          n += 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { db: wrapped, count: () => n };
}
