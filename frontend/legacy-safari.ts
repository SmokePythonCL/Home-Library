import type { Plugin } from 'vite';

/**
 * foliate-js targets current browsers. These two spots break it on Safari before 16.4, the last
 * version some iPads can install: a lookbehind is a syntax error that takes the whole file down,
 * and `new CSSStyleSheet()` throws. Missing functions are covered in src/polyfills.ts.
 */
const PATCHES: Record<string, [string, string][]> = {
  'foliate-js/paginator.js': [
    ["replace(/(?<=[{\\s;])-epub-/gi, '')", "replace(/([{\\s;])-epub-/gi, '$1')"],
  ],
  'foliate-js/fixed-layout.js': [
    [
      'const sheet = new CSSStyleSheet()\n        this.#root.adoptedStyleSheets = [sheet]\n        sheet.replaceSync(`',
      "const sheet = document.createElement('style')\n        this.#root.append(sheet)\n        sheet.append(`",
    ],
    // It empties the root before each render, and now the styles live there.
    ['this.#root.replaceChildren()', 'this.#root.replaceChildren(this.#root.firstChild)'],
  ],
};

export function legacySafariPlugin(): Plugin {
  return {
    name: 'legacy-safari',
    apply: 'build',
    transform(code, id) {
      const file = Object.keys(PATCHES).find((name) => id.split('?')[0].endsWith(name));
      if (!file) return null;
      for (const [from, to] of PATCHES[file]) {
        // Fail the build instead of silently shipping an update that no longer matches.
        if (!code.includes(from)) this.error(`${file} cambió: revisa legacy-safari.ts`);
        code = code.replace(from, () => to);
      }
      return { code, map: null };
    },
  };
}
