import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Reuse the Expo app's web-only modules (liff.web.ts, sign-in.web.ts) unchanged.
    extensions: ['.web.ts', '.web.tsx', '.ts', '.tsx', '.mjs', '.js', '.json'],
  },
  define: { 'process.env.EXPO_PUBLIC_LIFF_ID': 'undefined', 'process.env.EXPO_PUBLIC_API_ORIGIN': 'undefined' },
  build: { target: 'es2022' },
});
