import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Build to ONE self-contained HTML file so the app runs offline:
// double-click dist/index.html (or `npm run preview`) — no server, no network.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(5, 16).replace('T', ' ')) },
  build: { assetsInlineLimit: 100_000_000, cssCodeSplit: false },
  test: { environment: 'node' },
} as any);
