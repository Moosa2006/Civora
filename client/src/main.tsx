import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installApiFetch } from './lib/apiFetch'
import { detectInitialLocale, loadLocale } from './i18n'

installApiFetch();

const renderApp = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

// English is bundled; other languages load first so the page never flashes in English.
// If the language file cannot be fetched, the app still renders with English text.
loadLocale(detectInitialLocale()).then(renderApp, renderApp);
