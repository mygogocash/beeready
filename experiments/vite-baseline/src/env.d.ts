// apps/app/src/lib/config.ts reads EXPO_PUBLIC_* vars; vite.config.ts `define`s them.
declare const process: { env: Record<string, string | undefined> };
