export type ReaderTheme = 'light' | 'sepia' | 'dark';
export type ReaderFont = 'serif' | 'sans';
export type ReaderFlow = 'paginated' | 'scrolled';
export type ReaderOrientation = 'vertical' | 'horizontal';
export type PdfFitMode = 'width' | 'page';

export interface ReaderPrefs {
  theme: ReaderTheme;
  font: ReaderFont;
  fontSize: number; // percentage for foliate (85..160)
  pdfZoom: number; // scale multiplier for PDF (0.75..2.0)
  pdfFit: PdfFitMode;
  flow: ReaderFlow;
  orientation: ReaderOrientation;
}

export interface ReaderTocItem {
  label: string;
  target: string;
  level: number;
}

export interface ReaderSearchResult {
  cfi: string;
  excerpt: string;
  chapter?: string;
}

export interface ReaderProgressUpdate {
  cfi: string | null;
  progress: number;
  chapterTitle: string | null;
}

export const READER_THEMES: Record<
  ReaderTheme,
  { label: string; bg: string; surface: string; ink: string; muted: string; border: string }
> = {
  light: {
    label: 'Claro',
    bg: '#FBF9F5',
    surface: '#F3EFE6',
    ink: '#1F1D1A',
    muted: '#6B655D',
    border: '#E5DEC9',
  },
  sepia: {
    label: 'Sepia',
    bg: '#F4ECD8',
    surface: '#EAE0C8',
    ink: '#3B3126',
    muted: '#746654',
    border: '#DDD0B4',
  },
  dark: {
    label: 'Oscuro',
    bg: '#161412',
    surface: '#221F1B',
    ink: '#EAE3D7',
    muted: '#A9A094',
    border: '#363029',
  },
};

const STORAGE_KEY = 'hl_reader_prefs';

export const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'light',
  font: 'serif',
  fontSize: 105,
  pdfZoom: 1.0,
  pdfFit: 'width',
  flow: 'paginated',
  orientation: 'vertical',
};

export function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      theme: parsed.theme === 'sepia' || parsed.theme === 'dark' ? parsed.theme : 'light',
      font: parsed.font === 'sans' ? 'sans' : 'serif',
      fontSize:
        typeof parsed.fontSize === 'number'
          ? Math.min(160, Math.max(85, parsed.fontSize))
          : DEFAULT_PREFS.fontSize,
      pdfZoom:
        typeof parsed.pdfZoom === 'number'
          ? Math.min(2.0, Math.max(0.75, parsed.pdfZoom))
          : DEFAULT_PREFS.pdfZoom,
      pdfFit: parsed.pdfFit === 'page' ? 'page' : 'width',
      flow: parsed.flow === 'scrolled' ? 'scrolled' : 'paginated',
      orientation: parsed.orientation === 'horizontal' ? 'horizontal' : 'vertical',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveReaderPrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}
