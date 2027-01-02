import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { SoftwarePage } from './pages/SoftwarePage';
import './index.css';

const root = document.getElementById('root')!;
const page = (
  <StrictMode>
    <SoftwarePage />
  </StrictMode>
);

// Igual que main.tsx: en producción el HTML viene prerenderizado.
if (root.hasChildNodes()) {
  hydrateRoot(root, page);
} else {
  createRoot(root).render(page);
}
