import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { VitePWA } from 'vite-plugin-pwa';

/** The address written in the SEO files in git. The build swaps it for VITE_SITE_URL once the real one exists. */
const PLACEHOLDER_SITE = 'https://walletwise.pages.dev';

/**
 * Puts the real website address into index.html, sitemap.xml, robots.txt and the llms files at build time,
 * so going live on a new domain is one setting (VITE_SITE_URL) and not a search and replace.
 */
function siteUrl(site: string): Plugin {
  const swap = (text: string) => text.split(PLACEHOLDER_SITE).join(site);
  let outDir = 'dist';
  return {
    name: 'walletwise-site-url',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    transformIndexHtml: (html) => swap(html),
    closeBundle() {
      if (site === PLACEHOLDER_SITE) return;
      for (const file of ['sitemap.xml', 'robots.txt', 'llms.txt', 'llms-full.txt']) {
        const path = join(outDir, file);
        if (existsSync(path)) writeFileSync(path, swap(readFileSync(path, 'utf8')));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const site = (env.VITE_SITE_URL || PLACEHOLDER_SITE).replace(/\/$/, '');

  return {
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    plugins: [
      react(),
      tailwindcss(),
      siteUrl(site),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: 'WalletWise',
          short_name: 'WalletWise',
          description: 'Know what you can spend today. Spending, budgets and savings goals for hostel life.',
          lang: 'en-IN',
          theme_color: '#0a0b09',
          background_color: '#0a0b09',
          id: '/app',
          display: 'standalone',
          // Browsers that support it fall back to a plain tab if a window cannot be shown.
          display_override: ['standalone', 'minimal-ui'],
          // The installed app opens on the dashboard, never the marketing page.
          start_url: '/app',
          scope: '/',
          categories: ['finance', 'productivity'],
          shortcuts: [{ name: 'Add expense', short_name: 'Add', url: '/app?add=1', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }],
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            // A separate icon with extra margin, so Android can crop it to a circle or squircle without cutting the logo.
            { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        includeAssets: ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'],
        workbox: {
          // Never cache API responses in the service worker; offline data lives in IndexedDB.
          importScripts: ['/push-sw.js'],
          navigateFallbackDenylist: [/^\/api\//, /\.(txt|xml)$/],
        },
      }),
    ],
  };
});
