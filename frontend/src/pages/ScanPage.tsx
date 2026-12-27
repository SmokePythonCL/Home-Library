import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  FileText,
  Layers,
  Link2,
  Loader2,
  Plus,
  ScanBarcode,
  Search,
  Sparkles,
  Tablet,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { useErrorDialog } from '../context/ErrorDialogContext';
import { ENGINE_LABELS, type VisionEngine } from '../visionEngines';
import { foldText, formatLocationLabel, splitAuthors } from '../utils/format';
import { IsbnScanner } from '../components/IsbnScanner';
import BookAssistant from '../components/BookAssistant';
import { EbookUploadPanel } from '../components/EbookUploadPanel';
import type { AssistField, Book, BookDraft, LocationItem, MetadataCandidate, TagItem } from '../types';

// Genres are curated tags the user picks, so the assistant does not touch them.
const SCAN_ASSIST_FIELDS: AssistField[] = [
  'title',
  'subtitle',
  'authors',
  'publisher',
  'published_year',
  'page_count',
  'language',
  'description',
  'isbn13',
];


type Tab = 'isbn' | 'photo' | 'digital' | 'manual';
type BookSource = 'isbn' | 'ocr' | 'vlm' | 'gemini' | 'manual';

interface BurstEntry {
  isbn: string;
  status: 'loading' | 'created' | 'added_copy' | 'not_found' | 'error';
  title?: string;
  bookId?: number;
  message?: string;
}

export function ScanPage() {
  // Set when coming from "Agregar libro aquí" on a shelf.
  const shelfParam = useSearchParams()[0].get('location_id') ?? '';
  const showError = useErrorDialog();
  const [tab, setTab] = useState<Tab>('isbn');
  const [burstMode, setBurstMode] = useState(false);
  const [burstQueue, setBurstQueue] = useState<BurstEntry[]>([]);

  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [defaultLocationId, setDefaultLocationId] = useState<string>(shelfParam);
  const [formLocationId, setFormLocationId] = useState<string>(shelfParam);
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const presetTagIds = useRef<number[]>([]);

  // Lookup state (individual)
  const [manualIsbn, setManualIsbn] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [existingBook, setExistingBook] = useState<Book | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [notFoundIsbn, setNotFoundIsbn] = useState<string | null>(null);

  // Photo OCR state
  const [extracting, setExtracting] = useState(false);
  const [ocrEngine, setOcrEngine] = useState<VisionEngine | null>(null);
  const [ocrSuggestions, setOcrSuggestions] = useState<MetadataCandidate[]>([]);
  const [uploadedCoverPath, setUploadedCoverPath] = useState<string | null>(null);
  const [photoIsbnHint, setPhotoIsbnHint] = useState<string | null>(null);
  const [lastCoverFile, setLastCoverFile] = useState<File | null>(null);
  const [backCoverFile, setBackCoverFile] = useState<File | null>(null);

  // Manual text search state
  const [manualQuery, setManualQuery] = useState('');
  const [searchingExternal, setSearchingExternal] = useState(false);
  const [externalResults, setExternalResults] = useState<MetadataCandidate[]>([]);

  // Book Form state (shared by Individual/OCR/Manual)
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [authorsText, setAuthorsText] = useState('');
  const [isbn13, setIsbn13] = useState('');
  const [publisher, setPublisher] = useState('');
  const [publishedYear, setPublishedYear] = useState('');
  const [pageCount, setPageCount] = useState('');
  const [language, setLanguage] = useState('es');
  const [description, setDescription] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [coverUrl, setCoverUrl] = useState('');
  const [coverPath, setCoverPath] = useState('');
  const [source, setSource] = useState<BookSource>('manual');
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverUrlInputOpen, setCoverUrlInputOpen] = useState(false);
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [searchingCovers, setSearchingCovers] = useState(false);
  const [coverCandidates, setCoverCandidates] = useState<
    { title?: string; authors: string[]; cover_url: string }[]
  >([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [savedBook, setSavedBook] = useState<Book | null>(null);

  useEffect(() => {
    Promise.all([api.listLocations(), api.listTags()])
      .then(([locs, tgs]) => {
        setLocations(locs);
        setTags(tgs);
      })
      .catch(() => {});
  }, []);

  const toggleTag = (id: number) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // Preselects known tags, replacing the previous candidate's. Other subjects are stored
  // with the book but never become tags.
  const applySubjects = (subjects: string[]) => {
    const keys = new Set(subjects.map(foldText));
    const known = tags.filter((t) => keys.has(foldText(t.name))).map((t) => t.id);
    const previous = presetTagIds.current;
    presetTagIds.current = known;
    setCategories(subjects);
    setSelectedTagIds((prev) => [
      ...new Set([...prev.filter((id) => !previous.includes(id)), ...known]),
    ]);
  };

  const applyCandidate = (
    c: MetadataCandidate,
    src: BookSource,
    keepUploadedCover = false
  ) => {
    setTitle(c.title || '');
    setSubtitle(c.subtitle || '');
    setAuthorsText(c.authors.join(', '));
    setIsbn13(c.isbn13 || c.isbn10 || '');
    setPublisher(c.publisher || '');
    setPublishedYear(c.published_year ? String(c.published_year) : '');
    setPageCount(c.page_count ? String(c.page_count) : '');
    setLanguage(c.language || 'es');
    setDescription(c.description || '');
    applySubjects(c.categories || []);
    if (keepUploadedCover && uploadedCoverPath) {
      setCoverPath(uploadedCoverPath);
      setCoverUrl('');
    } else {
      setCoverUrl(c.cover_url || '');
      setCoverPath(uploadedCoverPath || '');
    }
    setSource(src);
    setFormOpen(true);
  };

  const handleBurstIsbn = async (code: string) => {
    // Avoid duplicating an in-flight code in the visible burst list
    setBurstQueue((prev) => [{ isbn: code, status: 'loading' }, ...prev]);
    try {
      const res = await api.lookupIsbn(code);
      if (res.exists_locally && res.existing_book) {
        await api.addCopy(res.existing_book.id, {
          location_id: defaultLocationId ? Number(defaultLocationId) : null,
          condition: 'bueno',
        });
        setBurstQueue((prev) =>
          prev.map((item) =>
            item.isbn === code && item.status === 'loading'
              ? {
                  ...item,
                  status: 'added_copy',
                  title: res.existing_book!.title,
                  bookId: res.existing_book!.id,
                  message: 'Ya existía · +1 ejemplar agregado',
                }
              : item
          )
        );
      } else if (res.found_external && res.metadata) {
        const created = await api.createBook({
          isbn13: res.metadata.isbn13 || code,
          isbn10: res.metadata.isbn10,
          title: res.metadata.title || `ISBN ${code}`,
          subtitle: res.metadata.subtitle,
          authors: res.metadata.authors,
          publisher: res.metadata.publisher,
          published_year: res.metadata.published_year,
          page_count: res.metadata.page_count,
          language: res.metadata.language,
          description: res.metadata.description,
          categories: res.metadata.categories,
          cover_url: res.metadata.cover_url,
          source: 'isbn',
          location_id: defaultLocationId ? Number(defaultLocationId) : null,
          tag_ids: selectedTagIds,
          auto_tags: true,
        });
        setBurstQueue((prev) =>
          prev.map((item) =>
            item.isbn === code && item.status === 'loading'
              ? {
                  ...item,
                  status: 'created',
                  title: created.title,
                  bookId: created.id,
                  message: 'Guardado en catálogo',
                }
              : item
          )
        );
      } else {
        setBurstQueue((prev) =>
          prev.map((item) =>
            item.isbn === code && item.status === 'loading'
              ? {
                  ...item,
                  status: 'not_found',
                  message: 'Sin datos externos · requiere foto o ingreso manual',
                }
              : item
          )
        );
      }
    } catch (err) {
      setBurstQueue((prev) =>
        prev.map((item) =>
          item.isbn === code && item.status === 'loading'
            ? {
                ...item,
                status: 'error',
                message: err instanceof Error ? err.message : 'Error al procesar',
              }
            : item
        )
      );
    }
  };

  const handleIndividualIsbn = async (code: string) => {
    setPhotoIsbnHint(null);
    setLastCoverFile(null);
    setBackCoverFile(null);
    setLookupError(null);
    setExistingBook(null);
    setNotFoundIsbn(null);
    setSavedBook(null);
    setLookingUp(true);
    try {
      const res = await api.lookupIsbn(code);
      if (res.exists_locally && res.existing_book) {
        setExistingBook(res.existing_book);
        setFormOpen(false);
      } else if (res.found_external && res.metadata) {
        applyCandidate(res.metadata, 'isbn');
      } else {
        const displayIsbn =
          res.isbn10 && res.isbn13 ? `${res.isbn10} / ${res.isbn13}` : res.isbn13 || code;
        setNotFoundIsbn(displayIsbn);
        setIsbn13(res.isbn13 || code);
        setTitle('');
        setAuthorsText('');
        applySubjects([]);
        setFormOpen(true);
        setSource('isbn');
      }
    } catch (err) {
      showError('No se pudo consultar el ISBN', err);
    } finally {
      setLookingUp(false);
    }
  };

  const onBarcodeDetected = (code: string) => {
    if (burstMode) {
      void handleBurstIsbn(code);
    } else {
      void handleIndividualIsbn(code);
    }
  };

  const openPhotoForIsbn = (isbn: string) => {
    setPhotoIsbnHint(isbn);
    setIsbn13(isbn);
    setTab('photo');
  };

  const runPhotoExtraction = async (cover: File, back: File | null) => {
    setExtracting(true);
    setLookupError(null);
    setSavedBook(null);
    try {
      const res = await api.extractPhoto(cover, { backFile: back, isbn: photoIsbnHint });
      setOcrEngine(res.engine);
      setUploadedCoverPath(res.uploaded_cover_path || null);
      setOcrSuggestions(res.suggestions);
      const src: BookSource = res.engine === 'rapidocr' ? 'ocr' : res.engine;
      applyCandidate(res.extracted, src, true);
      if (res.uploaded_cover_path) {
        setCoverPath(res.uploaded_cover_path);
      }
      if (res.warning) {
        showError(
          'Gemini no pudo leer la foto',
          `${res.warning}\n\nSe usó ${ENGINE_LABELS[res.engine]} en su lugar: revisa los datos antes de guardar.`
        );
      }
    } catch (err) {
      showError('No se pudo analizar la foto', err);
    } finally {
      setExtracting(false);
    }
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLastCoverFile(file);
    void runPhotoExtraction(file, backCoverFile);
  };

  const handleBackCoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackCoverFile(file);
    if (lastCoverFile) void runPhotoExtraction(lastCoverFile, file);
  };

  const handleFormCoverUrlImport = async (urlOverride?: string) => {
    const trimmed = (urlOverride ?? coverUrlInput).trim();
    if (!trimmed) return;
    setUploadingCover(true);
    setLookupError(null);
    try {
      const res = await api.uploadCoverFromUrl(trimmed);
      setCoverPath(res.cover_path);
      setCoverUrl('');
      setCoverUrlInput('');
      setCoverCandidates([]);
      setCoverUrlInputOpen(false);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'No se pudo importar la portada desde URL');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleAutoSearchCovers = async () => {
    const query = [title.trim(), authorsText.split(',')[0]?.trim()].filter(Boolean).join(' ');
    if (query.length < 2) {
      setLookupError('Escribe al menos el título del libro para buscar portadas');
      return;
    }
    setSearchingCovers(true);
    setLookupError(null);
    try {
      const res = await api.searchCovers(query);
      setCoverCandidates(res);
      if (res.length === 0) {
        setLookupError('No se encontraron portadas automáticas para ese título');
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Error buscando portadas');
    } finally {
      setSearchingCovers(false);
    }
  };

  const handleAddCustomTag = async () => {
    const name = newTagInput.trim();
    if (!name) return;
    try {
      let tag = tags.find((t) => foldText(t.name) === foldText(name));
      if (!tag) {
        tag = await api.createTag({ name, color: '#B4533C' });
        setTags((prev) => [...prev, tag!]);
      }
      const { id } = tag;
      setSelectedTagIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setNewTagInput('');
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'No se pudo crear la etiqueta');
    }
  };

  const handleRemoveCoverPhoto = () => {
    setUploadedCoverPath(null);
    setLastCoverFile(null);
    setBackCoverFile(null);
    setCoverPath('');
    setCoverUrl('');
  };

  const handleFormCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCover(true);
    setLookupError(null);
    try {
      const res = await api.uploadTempCover(file);
      setCoverPath(res.cover_path);
      setCoverUrl('');
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'No se pudo subir la portada');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleAddCopyToExisting = async () => {
    if (!existingBook) return;
    setSaving(true);
    try {
      await api.addCopy(existingBook.id, {
        location_id: defaultLocationId ? Number(defaultLocationId) : null,
        condition: 'bueno',
      });
      setSavedBook(existingBook);
      setExistingBook(null);
    } finally {
      setSaving(false);
    }
  };

  const formDraft: BookDraft = {
    title,
    subtitle: subtitle || null,
    authors: splitAuthors(authorsText),
    publisher: publisher || null,
    published_year: publishedYear ? Number(publishedYear) : null,
    page_count: pageCount ? Number(pageCount) : null,
    language: language || null,
    description: description || null,
    isbn13: isbn13 || null,
  };

  const applyAssistChanges = (c: Partial<BookDraft>) => {
    if (c.title !== undefined) setTitle(c.title ?? '');
    if (c.subtitle !== undefined) setSubtitle(c.subtitle ?? '');
    if (c.authors !== undefined) setAuthorsText(c.authors.join(', '));
    if (c.publisher !== undefined) setPublisher(c.publisher ?? '');
    if (c.published_year !== undefined) setPublishedYear(c.published_year ? String(c.published_year) : '');
    if (c.page_count !== undefined) setPageCount(c.page_count ? String(c.page_count) : '');
    if (c.language !== undefined) setLanguage(c.language ?? '');
    if (c.description !== undefined) setDescription(c.description ?? '');
    if (c.isbn13 !== undefined) setIsbn13(c.isbn13 ?? '');
  };

  const handleSaveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setLookupError(null);
    try {
      const created = await api.createBook({
        isbn13: isbn13.trim() || null,
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        authors: splitAuthors(authorsText),
        publisher: publisher.trim() || null,
        published_year: publishedYear ? Number(publishedYear) : null,
        page_count: pageCount ? Number(pageCount) : null,
        language: language.trim() || null,
        description: description.trim() || null,
        categories,
        cover_url: coverPath ? null : coverUrl.trim() || null,
        cover_path: coverPath || null,
        source,
        location_id: formLocationId ? Number(formLocationId) : null,
        tag_ids: selectedTagIds,
        auto_tags: false,
      });
      setSavedBook(created);
      setFormOpen(false);
      setNotFoundIsbn(null);
      setTitle('');
      setSubtitle('');
      setAuthorsText('');
      setIsbn13('');
      setPublisher('');
      setPublishedYear('');
      setPageCount('');
      setDescription('');
      setCategories([]);
      setSelectedTagIds([]);
      setCoverPath('');
      setCoverUrl('');
      setUploadedCoverPath(null);
      setPhotoIsbnHint(null);
      setLastCoverFile(null);
      setBackCoverFile(null);
      setOcrEngine(null);
      setOcrSuggestions([]);
      setFormLocationId(shelfParam);
      setCoverUrlInput('');
      setCoverUrlInputOpen(false);
      setNewTagInput('');
      api.listTags().then(setTags).catch(() => {});
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Error al guardar el libro');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">
            Agregar libros
          </h2>
          <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
            Escanea el código ISBN, fotografía la portada, sube archivos digitales o ingresa los datos manualmente
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[var(--surface)] border border-[var(--border)]">
        <button
          type="button"
          onClick={() => setTab('isbn')}
          className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 py-2 sm:py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium text-center transition-colors ${
            tab === 'isbn'
              ? 'bg-[var(--accent)] text-white shadow-xs'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <ScanBarcode className="w-4 h-4 shrink-0" />
          <span>ISBN</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('photo')}
          className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 py-2 sm:py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium text-center transition-colors ${
            tab === 'photo'
              ? 'bg-[var(--accent)] text-white shadow-xs'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <Camera className="w-4 h-4 shrink-0" />
          <span className="sm:hidden">Foto</span>
          <span className="hidden sm:inline whitespace-nowrap">Foto, sin ISBN</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('digital');
            setFormOpen(false);
          }}
          className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 py-2 sm:py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium text-center transition-colors ${
            tab === 'digital'
              ? 'bg-[var(--accent)] text-white shadow-xs'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <Tablet className="w-4 h-4 shrink-0" />
          <span>Digital</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('manual');
            setFormOpen(true);
            setSource('manual');
          }}
          className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 py-2 sm:py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium text-center transition-colors ${
            tab === 'manual'
              ? 'bg-[var(--accent)] text-white shadow-xs'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <FileText className="w-4 h-4 shrink-0" />
          <span>Manual</span>
        </button>
      </div>

      {tab === 'digital' && <EbookUploadPanel />}

      {/* Burst Mode bar (only on ISBN tab) */}
      {tab === 'isbn' && (
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={burstMode}
                onChange={(e) => setBurstMode(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Zap className="w-4 h-4 text-[var(--accent)]" />
                Modo Ráfaga (Lote masivo)
              </span>
            </label>

            {burstMode && (
              <div className="sm:w-72">
                <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
                  Estantería por defecto para el lote
                </label>
                <select
                  value={defaultLocationId}
                  onChange={(e) => setDefaultLocationId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                >
                  <option value="">Sin ubicación asignada</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {formatLocationLabel(l)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: ISBN Scanner */}
      {tab === 'isbn' && (
        <div className="space-y-4">
          <IsbnScanner active={tab === 'isbn'} onDetect={onBarcodeDetected} />

          {/* Manual ISBN input bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manualIsbn.trim()) onBarcodeDetected(manualIsbn.trim());
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={manualIsbn}
              onChange={(e) => setManualIsbn(e.target.value)}
              placeholder="O escribe el ISBN manualmente (ej. 9788437604947)"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
            />
            <button
              type="submit"
              disabled={lookingUp}
              className="px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
            >
              {lookingUp ? 'Buscando...' : 'Buscar'}
            </button>
          </form>

          {/* Burst Mode Live Queue */}
          {burstMode && burstQueue.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[var(--accent)]" />
                  Cola de ráfaga ({burstQueue.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setBurstQueue([])}
                  className="text-xs text-[var(--ink-muted)] hover:underline"
                >
                  Limpiar lista
                </button>
              </div>
              <div className="space-y-2">
                {burstQueue.map((item, idx) => (
                  <div
                    key={`${item.isbn}-${idx}`}
                    className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">
                        {item.title || `ISBN ${item.isbn}`}
                      </div>
                      <div className="text-xs text-[var(--ink-muted)]">
                        {item.status === 'loading' ? 'Consultando metadatos...' : item.message}
                      </div>
                    </div>
                    {item.bookId && (
                      <Link
                        to={`/books/${item.bookId}`}
                        className="text-xs font-medium text-[var(--accent)] shrink-0 hover:underline"
                      >
                        Ver ficha
                      </Link>
                    )}
                    {item.status === 'not_found' && (
                      <button
                        type="button"
                        onClick={() => {
                          setBurstMode(false);
                          openPhotoForIsbn(item.isbn);
                        }}
                        className="text-xs px-2.5 py-1 rounded-lg bg-[var(--accent)] text-white shrink-0"
                      >
                        Usar Foto
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Photo OCR */}
      {tab === 'photo' && (
        <div className="space-y-4">
          <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-3">
            <Sparkles className="w-8 h-8 mx-auto text-[var(--accent)]" />
            <div>
              <h3 className="font-serif-editorial text-lg font-semibold">
                Completar ficha desde foto
              </h3>
              <p className="text-xs text-[var(--ink-muted)] max-w-md mx-auto mt-1">
                Saca una foto a la portada; la contraportada es opcional y ayuda con la sinopsis y
                la editorial. Se lee con Gemini si está configurado; si no, con tu VLM local o
                RapidOCR sin conexión. La foto queda como portada y revisas los datos antes de
                guardar.
              </p>
            </div>
            {photoIsbnHint && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)] text-xs">
                <span>
                  ISBN escaneado: <strong>{photoIsbnHint}</strong> (se conserva en la ficha)
                </span>
                <button
                  type="button"
                  onClick={() => setPhotoIsbnHint(null)}
                  className="p-0.5 rounded-full hover:bg-[var(--surface)]"
                  aria-label="Quitar ISBN escaneado"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium cursor-pointer">
              {extracting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Analizando imagen...
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" /> Tomar o elegir foto
                </>
              )}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoChange}
                className="hidden"
                disabled={extracting}
              />
            </label>
            <div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent)] cursor-pointer hover:underline">
                <Camera className="w-3.5 h-3.5" />
                {backCoverFile
                  ? 'Cambiar contraportada'
                  : lastCoverFile
                    ? 'Añadir contraportada y volver a analizar'
                    : 'Añadir contraportada (opcional)'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleBackCoverChange}
                  className="hidden"
                  disabled={extracting}
                />
              </label>
              {backCoverFile && (
                <span className="ml-2 text-xs text-[var(--ink-muted)]">
                  Contraportada lista{' '}
                  <button
                    type="button"
                    onClick={() => setBackCoverFile(null)}
                    className="underline"
                  >
                    quitar
                  </button>
                </span>
              )}
            </div>
            {ocrEngine && (
              <div className="text-xs text-[var(--ink-muted)]">
                Leído con:{' '}
                <span className="font-medium">{ENGINE_LABELS[ocrEngine]}</span>
              </div>
            )}
            {uploadedCoverPath && (
              <div className="pt-2 flex flex-col items-center gap-2">
                <div className="relative">
                  <img
                    src={uploadedCoverPath}
                    alt="Foto subida"
                    className="w-24 h-34 object-cover rounded-xl border border-[var(--border)] shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={handleRemoveCoverPhoto}
                    className="absolute -top-2 -right-2 p-1 rounded-full bg-red-600 text-white shadow hover:bg-red-700"
                    title="Eliminar foto"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleRemoveCoverPhoto}
                  className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Eliminar foto subida
                </button>
              </div>
            )}
          </div>

          {ocrSuggestions.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Coincidencias sugeridas (toca para rellenar)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ocrSuggestions.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => applyCandidate(s, 'ocr', false)}
                    className="text-left flex items-center gap-3 p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors"
                  >
                    {s.cover_url && (
                      <img
                        src={s.cover_url}
                        alt=""
                        className="w-10 h-14 object-cover rounded-md shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-serif-editorial font-semibold text-sm truncate">
                        {s.title}
                      </div>
                      <div className="text-xs text-[var(--ink-muted)] truncate">
                        {s.authors.join(', ') || 'Autor desconocido'}
                      </div>
                      {s.published_year && (
                        <div className="text-[11px] text-[var(--ink-muted)]">{s.published_year}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Manual search by title, author or ISBN */}
      {tab === 'manual' && (
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = manualQuery.trim();
              if (trimmed.length < 2) return;
              const cleanedIsbn = trimmed.replace(/[^0-9Xx]/g, '');
              if (/^(\d{9}[\dXx]|97[89]\d{10})$/.test(cleanedIsbn)) {
                setExternalResults([]);
                await handleIndividualIsbn(trimmed);
                return;
              }
              setSearchingExternal(true);
              setLookupError(null);
              try {
                const res = await api.searchExternalBooks(trimmed);
                setExternalResults(res);
              } catch (err) {
                setLookupError(
                  err instanceof Error ? err.message : 'Error buscando en Google Books'
                );
              } finally {
                setSearchingExternal(false);
              }
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
              <input
                type="search"
                value={manualQuery}
                onChange={(e) => setManualQuery(e.target.value)}
                placeholder="Buscar por título, autor o ISBN..."
                className="w-full pl-10 pr-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={searchingExternal || lookingUp || manualQuery.trim().length < 2}
              className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
            >
              {searchingExternal || lookingUp ? 'Buscando...' : 'Buscar'}
            </button>
          </form>

          {externalResults.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {externalResults.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    applyCandidate(s, 'manual', false);
                    setExternalResults([]);
                  }}
                  className="text-left flex items-center gap-3 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors"
                >
                  {s.cover_url && (
                    <img
                      src={s.cover_url}
                      alt=""
                      className="w-10 h-14 object-cover rounded-md shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="font-serif-editorial font-semibold text-sm truncate">
                      {s.title}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {s.authors.join(', ') || 'Autor desconocido'}
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)]">
                      {[s.publisher, s.published_year].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Feedback messages */}
      {lookupError && (
        <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-400">
          {lookupError}
        </div>
      )}

      {notFoundIsbn && (
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm">
            No encontramos el ISBN <strong>{notFoundIsbn}</strong> en los catálogos externos.
            Saca una foto a la portada para completar la ficha, o rellena los datos abajo.
          </div>
          {tab !== 'photo' && (
          <button
            type="button"
            onClick={() => openPhotoForIsbn(isbn13 || notFoundIsbn)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium shrink-0"
          >
            <Camera className="w-3.5 h-3.5" /> Completar con foto
          </button>
          )}
        </div>
      )}

      {/* Existing book duplicate card */}
      {existingBook && (
        <div className="p-5 rounded-2xl bg-[var(--sage-soft)] border border-[var(--sage)]/30 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--sage)]">
                Ya está en tu biblioteca
              </span>
              <h3 className="font-serif-editorial text-xl font-semibold mt-0.5">
                {existingBook.title}
              </h3>
              <p className="text-xs text-[var(--ink-muted)]">
                {existingBook.authors.join(', ')} · {existingBook.copy_count} ejemplar(es)
              </p>
            </div>
            {existingBook.cover_path && (
              <img
                src={existingBook.cover_path}
                alt=""
                className="w-12 h-17 object-cover rounded-lg border border-[var(--border)]"
              />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleAddCopyToExisting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--sage)] text-white text-sm font-medium"
            >
              <Plus className="w-4 h-4" /> Sumar +1 ejemplar
            </button>
            <Link
              to={`/books/${existingBook.id}`}
              className="px-4 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm font-medium"
            >
              Ver ficha
            </Link>
          </div>
        </div>
      )}

      {/* Saved Confirmation */}
      {savedBook && (
        <div className="p-4 rounded-2xl bg-[var(--sage-soft)] border border-[var(--sage)]/30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-[var(--sage)] shrink-0" />
            <div className="text-sm">
              <strong>{savedBook.title}</strong> guardado correctamente.
            </div>
          </div>
          <Link
            to={`/books/${savedBook.id}`}
            className="text-xs font-semibold text-[var(--sage)] hover:underline shrink-0"
          >
            Abrir ficha
          </Link>
        </div>
      )}

      {/* Book Form (for Individual ISBN, OCR, or Manual) */}
      {formOpen && (
        <form
          onSubmit={handleSaveBook}
          className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-serif-editorial text-xl font-semibold">Datos del libro</h3>
            <div className="flex items-center gap-3">
              {coverPath || coverUrl ? (
                <img
                  src={coverPath || coverUrl}
                  alt="Portada"
                  onError={handleRemoveCoverPhoto}
                  className="w-12 h-17 object-cover rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)]"
                />
              ) : (
                <div className="w-12 h-17 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-elevated)] flex items-center justify-center text-[var(--ink-muted)]">
                  <BookOpen className="w-5 h-5" />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium cursor-pointer">
                  {uploadingCover ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Subiendo...
                    </>
                  ) : (
                    <>
                      <Camera className="w-3.5 h-3.5 text-[var(--accent)]" />{' '}
                      {coverPath || coverUrl ? 'Cambiar foto' : 'Tomar foto de portada'}
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleFormCoverUpload}
                    disabled={uploadingCover}
                    className="hidden"
                  />
                </label>

                {(coverPath || coverUrl) && (
                  <button
                    type="button"
                    onClick={handleRemoveCoverPhoto}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium hover:bg-red-500/10"
                    title="Eliminar portada"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Quitar
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCoverUrlInputOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
                >
                  <Link2 className="w-3.5 h-3.5 text-[var(--accent)]" /> Desde URL
                </button>
              </div>
            </div>
          </div>

          {coverUrlInputOpen && (
            <div className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--ink-muted)]">
                  Buscar portada por título o pegar URL directa
                </span>
                <button
                  type="button"
                  disabled={searchingCovers || !title.trim()}
                  onClick={handleAutoSearchCovers}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--sage)] text-white text-xs font-medium disabled:opacity-50"
                >
                  {searchingCovers ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Buscando...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" /> Buscar portada automática
                    </>
                  )}
                </button>
              </div>

              {coverCandidates.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {coverCandidates.map((c, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={uploadingCover}
                      onClick={() => void handleFormCoverUrlImport(c.cover_url)}
                      className="group relative aspect-[2/3] rounded-lg overflow-hidden border border-[var(--border)] hover:border-[var(--accent)] bg-[var(--surface)]"
                      title={c.title || 'Elegir portada'}
                    >
                      <img
                        src={c.cover_url}
                        alt={c.title || 'Portada'}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="url"
                  value={coverUrlInput}
                  onChange={(e) => setCoverUrlInput(e.target.value)}
                  placeholder="https://ejemplo.com/portada.jpg"
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs sm:text-sm"
                />
                <button
                  type="button"
                  disabled={uploadingCover || !coverUrlInput.trim()}
                  onClick={() => void handleFormCoverUrlImport()}
                  className="px-3.5 py-2 rounded-xl bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50"
                >
                  Importar
                </button>
              </div>
            </div>
          )}

          <BookAssistant
            draft={formDraft}
            fields={SCAN_ASSIST_FIELDS}
            coverPath={coverPath || null}
            onApply={applyAssistChanges}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Título *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subtítulo</label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Autores (separados por coma)</label>
              <input
                type="text"
                value={authorsText}
                onChange={(e) => setAuthorsText(e.target.value)}
                placeholder="Ej. Gabriel García Márquez"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">ISBN</label>
              <input
                type="text"
                value={isbn13}
                onChange={(e) => setIsbn13(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Editorial</label>
              <input
                type="text"
                value={publisher}
                onChange={(e) => setPublisher(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Año</label>
                <input
                  type="number"
                  value={publishedYear}
                  onChange={(e) => setPublishedYear(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Páginas</label>
                <input
                  type="number"
                  value={pageCount}
                  onChange={(e) => setPageCount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Idioma</label>
                <input
                  type="text"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Estantería / Ubicación</label>
              <select
                value={formLocationId}
                onChange={(e) => setFormLocationId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              >
                <option value="">Sin ubicación asignada</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {formatLocationLabel(l)}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Sinopsis / Descripción</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
              />
            </div>

            <div className="sm:col-span-2 space-y-2">
              <label className="block text-xs font-medium">Etiquetas</label>

              {selectedTagIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedTagIds.map((tid) => {
                    const tag = tags.find((t) => t.id === tid);
                    if (!tag) return null;
                    return (
                      <span
                        key={`tag-${tid}`}
                        className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-[var(--accent)] text-white"
                      >
                        {tag.name}
                        <button
                          type="button"
                          onClick={() => toggleTag(tid)}
                          className="hover:opacity-75"
                          title="Quitar etiqueta"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value=""
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (val && !selectedTagIds.includes(val)) {
                      setSelectedTagIds((prev) => [...prev, val]);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                >
                  <option value="">Elegir etiqueta existente...</option>
                  {tags
                    .filter((t) => !selectedTagIds.includes(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddCustomTag();
                      }
                    }}
                    placeholder="Nueva etiqueta (ej. Novela)"
                    className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddCustomTag()}
                    className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
                  >
                    Agregar
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Guardar en biblioteca'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
