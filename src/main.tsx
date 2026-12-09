import { createRoot } from 'react-dom/client';
import './ui/styles.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);

// Hosted copy: browsers (iPad especially) keep an old page for a while after an
// update. Look for a newer build once per visit and reload into it.
declare const __BUILD__: string;
if (location.protocol === 'https:') {
  void fetch(`${location.pathname}?check=${Date.now()}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.text() : ''))
    .then((html) => {
      const m = html.match(/\d\d-\d\d \d\d:\d\d/);
      let tried = '';
      try { tried = sessionStorage.getItem('ko2-reload') ?? ''; } catch { /* private mode */ }
      if (m && m[0] !== __BUILD__ && tried !== m[0]) {
        try { sessionStorage.setItem('ko2-reload', m[0]); } catch { /* ignore */ }
        location.replace(`${location.pathname}?v=${Date.now()}`);
      }
    })
    .catch(() => {});
}
