import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  // Served from the domain root (https://carcassonne.gankin.xyz/) on Cloudflare.
  base: '/',
  server: {
    // An HTTPS tunnel fronts the dev server under its OWN hostname, and Vite
    // rejects any Host header that isn't allowlisted (anti-DNS-rebinding;
    // only localhost, *.localhost and raw IPs are allowed by default).
    //
    // The leading dot matches every subdomain, which is the point: a free
    // ngrok tunnel is handed a NEW random subdomain on each restart
    // (4588-212-58-114-62.ngrok-free.app today, something else tomorrow), so
    // pinning one exact host would break by the next session.
    //
    // Why a tunnel at all: the voice assistant's getUserMedia needs a secure
    // context, which a LAN IP is not — `npm run dev:lan` can never prompt for
    // the mic. See docs/voice.md.
    allowedHosts: ['.ngrok-free.app'],
  },
  plugins: [
    react(),
    tailwindcss(),
    cloudflare(),
    VitePWA({
      // 'prompt': never reload on our own — show a Refresh toast (UpdatePrompt).
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Carcassonne Companion',
        short_name: 'Carcassonne',
        description:
          "A web companion app for the board game Carcassonne to track each player's score.",
        lang: 'en',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#1f2937',
        background_color: '#1f2937',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android-only: let Chrome route in-scope `/r/<code>` links into the
        // installed PWA (gated by the user's "Open supported links" setting).
        // Ignored everywhere it isn't supported (including all of iOS).
        launch_handler: { client_mode: ['navigate-existing', 'auto'] },
        handle_links: 'preferred',
      },
      workbox: {
        // webp covers public/pieces/* — the meeple-set card is a setup
        // reference, so it has to render with the rest of solo play offline.
        globPatterns: ['**/*.{js,css,html,svg,png,webp,webmanifest}'],
        // SPA deep links resolve to index.html, EXCEPT the multiplayer API/WS route.
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
      // Service worker stays off during `npm run dev`.
      devOptions: { enabled: false },
    }),
  ],
})
