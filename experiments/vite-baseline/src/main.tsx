import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { startLiff } from '../../../apps/app/src/lib/liff';
import { App } from './App';

// Same module as the Expo app: starts liff.init() before React renders.
startLiff();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
