/// <reference types="vite/client" />

declare module 'foliate-js/view.js' {
  export function makeBook(file: File | string): Promise<FoliateBook>;
}

export interface FoliateTocItem {
  label: string;
  href: string;
  subitems?: FoliateTocItem[];
}

export interface FoliateBook {
  toc?: FoliateTocItem[];
  metadata?: {
    title?: string;
    language?: string;
  };
  rendition?: {
    layout?: string;
  };
}

export interface FoliateRelocateDetail {
  fraction?: number;
  cfi?: string;
  tocItem?: { label?: string; href?: string };
  location?: { current?: number; next?: number; total?: number };
}

export interface FoliateViewElement extends HTMLElement {
  book?: FoliateBook;
  isFixedLayout?: boolean;
  renderer?: HTMLElement & {
    setStyles?: (css: string) => void;
    destroy?: () => void;
  };
  open: (book: File | string) => Promise<void>;
  close: () => void;
  init: (opts: { lastLocation?: string | null; showTextStart?: boolean }) => Promise<void>;
  goTo: (target: string | number) => Promise<void>;
  goToFraction: (fraction: number) => Promise<void>;
  prev: (distance?: number) => Promise<void>;
  next: (distance?: number) => Promise<void>;
  goLeft: () => Promise<void>;
  goRight: () => Promise<void>;
  search?: (opts: { query: string }) => AsyncGenerator<{
    cfi?: string;
    label?: string;
    excerpt?: { pre?: string; match?: string; post?: string };
    subitems?: Array<{
      cfi: string;
      excerpt?: { pre?: string; match?: string; post?: string };
    }>;
  }>;
  clearSearch?: () => void;
}
