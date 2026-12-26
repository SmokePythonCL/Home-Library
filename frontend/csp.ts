import type { Plugin } from 'vite';

const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * Content policy of the app. The reader renders each book chapter in a same-origin blob: iframe
 * that inherits it, so script-src must never allow blob: or 'unsafe-inline': that is what keeps
 * an EPUB from running code with the session of whoever opens it.
 */
export const CSP = [
  "default-src 'self'",
  `script-src 'self' ${TURNSTILE}`,
  `frame-src blob: ${TURNSTILE}`,
  "style-src 'self' 'unsafe-inline' blob: https://fonts.googleapis.com",
  "font-src 'self' blob: data: https://fonts.gstatic.com",
  // https: covers proposed by external catalogs are shown before being saved.
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** Only in the build: the dev server needs inline scripts. */
export function cspPlugin(): Plugin {
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}
