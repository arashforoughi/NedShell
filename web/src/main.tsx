// Detect Linux WebKitGTK (Wails desktop) so CSS can disable CPU-heavy backdrop-filter blurs.
// macOS WKWebView, Windows WebView2, and Chrome/Chromium/Firefox are unaffected.
if (typeof navigator !== 'undefined' && typeof document !== 'undefined') {
  const ua = navigator.userAgent || '';
  const isLinuxWebKit =
    /\bLinux\b/i.test(ua) &&
    /AppleWebKit/i.test(ua) &&
    !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua);
  if (isLinuxWebKit) {
    document.documentElement.dataset.webkitLinux = 'true';
  }
}
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker unavailable in restricted contexts
    });
  });
}


if (typeof document !== 'undefined') {
  const disableAutocorrect = (root: ParentNode) => {
    document.body?.setAttribute('spellcheck', 'false');
    root.querySelectorAll('input, textarea, [contenteditable="true"]').forEach((el) => {
      el.setAttribute('spellcheck', 'false');
      el.setAttribute('autocorrect', 'off');
      el.setAttribute('autocapitalize', 'off');
      el.setAttribute('autocomplete', 'off');
    });
  };
  disableAutocorrect(document);
  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) {
          if (node.matches('input, textarea, [contenteditable="true"]')) {
            node.setAttribute('spellcheck', 'false');
            node.setAttribute('autocorrect', 'off');
            node.setAttribute('autocapitalize', 'off');
            node.setAttribute('autocomplete', 'off');
          }
          disableAutocorrect(node);
        }
      });
    }
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
}
