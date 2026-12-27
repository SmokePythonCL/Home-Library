import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  BookUp,
  Camera,
  Download,
  Edit3,
  FileUp,
  HandHeart,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Star,
  Tablet,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useErrorDialog } from '../context/ErrorDialogContext';
import { foldText, formatLocationLabel, splitAuthors } from '../utils/format';
import BookAssistant from '../components/BookAssistant';
import type {
  AssistField,
  Book,
  BookDraft,
  CopyItem,
  KindleStatus,
  LoanSummary,
  LocationItem,
  TagItem,
} from '../types';

// Genres are tags on this page, so the assistant does not touch categories here.
const DETAIL_ASSIST_FIELDS: AssistField[] = [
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

export function BookDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const bookId = Number(id);

  const [book, setBook] = useState<Book | null>(null);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [kindleStatus, setKindleStatus] = useState<KindleStatus | null>(null);
  const [uploadingEbook, setUploadingEbook] = useState(false);
  const [ebookError, setEbookError] = useState<string | null>(null);
  const [sendingKindleId, setSendingKindleId] = useState<number | null>(null);
  const [kindleNotice, setKindleNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Reading log form
  const [rStatus, setRStatus] = useState<'want_to_read' | 'reading' | 'read' | 'abandoned'>(
    'want_to_read'
  );
  const [rRating, setRRating] = useState<number>(0);
  const [rNotes, setRNotes] = useState('');
  const [savingReading, setSavingReading] = useState(false);

  // Edit modal
  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eSubtitle, setESubtitle] = useState('');
  const [eIsbn, setEIsbn] = useState('');
  const [eAuthors, setEAuthors] = useState('');
  const [ePublisher, setEPublisher] = useState('');
  const [eYear, setEYear] = useState('');
  const [ePages, setEPages] = useState('');
  const [eLang, setELang] = useState('');
  const [eDesc, setEDesc] = useState('');
  const [eTagIds, setETagIds] = useState<number[]>([]);
  const [newTagInput, setNewTagInput] = useState('');

  // Copy edit state
  const [editingCopyId, setEditingCopyId] = useState<number | null>(null);
  const [copyCondition, setCopyCondition] = useState<'nuevo' | 'bueno' | 'usado' | 'danado'>(
    'bueno'
  );
  const [copyOwner, setCopyOwner] = useState('');
  const [copyNotes, setCopyNotes] = useState('');
  const [coverUrlOpen, setCoverUrlOpen] = useState(false);
  const [coverUrlVal, setCoverUrlVal] = useState('');
  const [coverUrlErr, setCoverUrlErr] = useState<string | null>(null);
  const [searchingCovers, setSearchingCovers] = useState(false);
  const [coverCandidates, setCoverCandidates] = useState<
    { title?: string; authors: string[]; cover_url: string }[]
  >([]);

  const showError = useErrorDialog();
  const [checkingOut, setCheckingOut] = useState(false);

  // Loan modal
  const [loanCopy, setLoanCopy] = useState<CopyItem | null>(null);
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerContact, setBorrowerContact] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [lending, setLending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, locs, tgs, ks] = await Promise.all([
        api.getBook(bookId),
        api.listLocations(),
        api.listTags(),
        api.kindleStatus().catch(() => null),
      ]);
      setBook(b);
      setLocations(locs);
      setAllTags(tgs);
      setKindleStatus(ks);
      if (b.reading) {
        setRStatus(b.reading.status);
        setRRating(b.reading.rating || 0);
        setRNotes(b.reading.notes || '');
      }
      setETitle(b.title);
      setESubtitle(b.subtitle || '');
      setEIsbn(b.isbn13 || b.isbn10 || '');
      setEAuthors(b.authors.join(', '));
      setEPublisher(b.publisher || '');
      setEYear(b.published_year ? String(b.published_year) : '');
      setEPages(b.page_count ? String(b.page_count) : '');
      setELang(b.language || '');
      setEDesc(b.description || '');
      setETagIds(b.tags.map((t) => t.id));
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveReading = async () => {
    setSavingReading(true);
    try {
      await api.upsertReading(bookId, {
        status: rStatus,
        rating: rRating > 0 ? rRating : null,
        notes: rNotes.trim() || null,
      });
      await load();
    } finally {
      setSavingReading(false);
    }
  };

  const editDraft: BookDraft = {
    title: eTitle,
    subtitle: eSubtitle || null,
    isbn13: eIsbn || null,
    authors: splitAuthors(eAuthors),
    publisher: ePublisher || null,
    published_year: eYear ? Number(eYear) : null,
    page_count: ePages ? Number(ePages) : null,
    language: eLang || null,
    description: eDesc || null,
  };

  const applyAssistChanges = (c: Partial<BookDraft>) => {
    if (c.title !== undefined) setETitle(c.title ?? '');
    if (c.subtitle !== undefined) setESubtitle(c.subtitle ?? '');
    if (c.isbn13 !== undefined) setEIsbn(c.isbn13 ?? '');
    if (c.authors !== undefined) setEAuthors(c.authors.join(', '));
    if (c.publisher !== undefined) setEPublisher(c.publisher ?? '');
    if (c.published_year !== undefined) setEYear(c.published_year ? String(c.published_year) : '');
    if (c.page_count !== undefined) setEPages(c.page_count ? String(c.page_count) : '');
    if (c.language !== undefined) setELang(c.language ?? '');
    if (c.description !== undefined) setEDesc(c.description ?? '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.updateBook(bookId, {
      title: eTitle.trim(),
      subtitle: eSubtitle.trim() || null,
      isbn13: eIsbn.trim() || null,
      authors: splitAuthors(eAuthors),
      publisher: ePublisher.trim() || null,
      published_year: eYear ? Number(eYear) : null,
      page_count: ePages ? Number(ePages) : null,
      language: eLang.trim() || null,
      description: eDesc.trim() || null,
      tag_ids: eTagIds,
    });
    setEditing(false);
    await load();
  };

  const handleAddTagInEdit = async () => {
    const name = newTagInput.trim();
    if (!name) return;
    const existing = allTags.find((t) => foldText(t.name) === foldText(name));
    if (existing) {
      if (!eTagIds.includes(existing.id)) setETagIds((prev) => [...prev, existing.id]);
    } else {
      const created = await api.createTag({ name, color: '#B4533C' });
      setAllTags((prev) => [...prev, created]);
      setETagIds((prev) => [...prev, created.id]);
    }
    setNewTagInput('');
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await api.uploadCover(bookId, file);
    await load();
  };

  const handleAddCopy = async () => {
    await api.addCopy(bookId, { condition: 'bueno' });
    await load();
  };

  const handleCopyLocation = async (copyId: number, locVal: string) => {
    await api.updateCopy(bookId, copyId, {
      location_id: locVal ? Number(locVal) : null,
    });
    await load();
  };

  const handleDeleteCopy = async (copyId: number) => {
    await api.deleteCopy(bookId, copyId);
    await load();
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanCopy || lending) return;
    setLending(true);
    try {
      await api.createLoan({
        copy_id: loanCopy.id,
        borrower_name: borrowerName.trim(),
        borrower_contact: borrowerContact.trim() || null,
        due_date: dueDate || null,
      });
    } catch (err) {
      showError('No se pudo registrar el préstamo', err);
      return;
    } finally {
      setLending(false);
    }
    setLoanCopy(null);
    setBorrowerName('');
    setBorrowerContact('');
    setDueDate('');
    await load();
  };

  const handleReturnLoan = async (loanId: number) => {
    try {
      await api.returnLoan(loanId);
    } catch (err) {
      showError('No se pudo registrar la devolución', err);
    }
    await load();
  };

  const handleCheckout = async (copyId: number) => {
    setCheckingOut(true);
    try {
      await api.checkoutCopy(copyId);
    } catch (err) {
      showError('No se pudo retirar el libro', err);
    } finally {
      // Also after an error: someone else may have just taken it.
      await load();
      setCheckingOut(false);
    }
  };

  const handleDeleteBook = async () => {
    if (!window.confirm('¿Eliminar este libro, sus ejemplares y archivos digitales?')) return;
    await api.deleteBook(bookId);
    navigate('/');
  };

  const handleAttachEbook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingEbook(true);
    setEbookError(null);
    setKindleNotice(null);
    try {
      await api.attachEbook(bookId, file);
      await load();
    } catch (err) {
      setEbookError(err instanceof Error ? err.message : 'Error al subir archivo digital');
    } finally {
      setUploadingEbook(false);
      e.target.value = '';
    }
  };

  const handleDeleteEbook = async (ebookId: number) => {
    if (!window.confirm('¿Eliminar este archivo digital de la biblioteca?')) return;
    setEbookError(null);
    await api.deleteEbook(ebookId);
    await load();
  };

  const handleSendToKindle = async (ebookId: number) => {
    setSendingKindleId(ebookId);
    setEbookError(null);
    setKindleNotice(null);
    try {
      const res = await api.sendToKindle(ebookId);
      setKindleNotice(`Enviado a ${res.sent_to}`);
    } catch (err) {
      setEbookError(err instanceof Error ? err.message : 'Error al enviar a Kindle');
    } finally {
      setSendingKindleId(null);
    }
  };

  const isMine = (loan?: LoanSummary | null) => !!user && loan?.borrower_user_id === user.id;

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-[var(--ink-muted)]">Cargando ficha...</div>
    );
  }

  if (!book) {
    return <div className="py-16 text-center text-sm">Libro no encontrado.</div>;
  }

  const primaryEbook = (() => {
    if (!book?.ebooks.length) return null;
    const withProgress = book.ebooks.filter((eb) => (eb.progress?.progress ?? 0) > 0);
    if (withProgress.length) {
      return [...withProgress].sort(
        (a, b) => (b.progress?.progress ?? 0) - (a.progress?.progress ?? 0)
      )[0];
    }
    return (
      book.ebooks.find((eb) => eb.format === 'epub') ||
      book.ebooks.find((eb) => eb.format === 'pdf') ||
      book.ebooks[0]
    );
  })();
  const myLoan = book.copies.find((c) => isMine(c.active_loan))?.active_loan;
  const freeCopy = book.copies.find((c) => !c.active_loan);
  const primaryPct = Math.round((primaryEbook?.progress?.progress ?? 0) * 100);

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="w-4 h-4" /> Volver
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {primaryEbook && (
            <button
              type="button"
              onClick={() => navigate(`/read/${primaryEbook.id}`)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-11 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold shadow-xs transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {primaryPct > 0 && primaryPct < 100 ? `Continuar (${primaryPct}%)` : 'Leer'}
            </button>
          )}
          {myLoan ? (
            <button
              type="button"
              onClick={() => handleReturnLoan(myLoan.id)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-11 rounded-xl bg-[var(--sage)] text-white text-xs font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Devolver
            </button>
          ) : (
            freeCopy && (
              <button
                type="button"
                disabled={checkingOut}
                onClick={() => handleCheckout(freeCopy.id)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-11 rounded-xl bg-[var(--sage)] text-white text-xs font-semibold disabled:opacity-60"
              >
                <BookUp className="w-3.5 h-3.5" /> Retirar
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 px-3 min-h-11 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs font-medium"
          >
            <Edit3 className="w-3.5 h-3.5" /> Editar
          </button>
          <button
            type="button"
            onClick={handleDeleteBook}
            className="inline-flex items-center gap-1.5 px-3 min-h-11 rounded-xl border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" /> Eliminar
          </button>
        </div>
      </div>

      {/* Main Editorial Header */}
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 p-5 sm:p-6 rounded-3xl bg-[var(--surface)] border border-[var(--border)]">
        <div className="flex flex-col items-center gap-2">
          <div className="w-40 md:w-full aspect-[2/3] rounded-2xl overflow-hidden bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-center shadow-sm">
            {book.cover_path ? (
              <img src={book.cover_path} alt={book.title} className="w-full h-full object-cover" />
            ) : (
              <BookOpen className="w-10 h-10 text-[var(--ink-muted)]" />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <label className="inline-flex items-center gap-1 text-xs text-[var(--accent)] font-medium cursor-pointer hover:underline">
              <Camera className="w-3.5 h-3.5" /> Cambiar
              <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
            </label>
            <button
              type="button"
              onClick={() => {
                setCoverUrlOpen((v) => !v);
                setCoverUrlErr(null);
              }}
              className="inline-flex items-center gap-1 text-xs text-[var(--accent)] font-medium hover:underline"
            >
              <Link2 className="w-3.5 h-3.5" /> URL
            </button>
            {book.cover_path && (
              <button
                type="button"
                onClick={async () => {
                  await api.updateBook(bookId, { cover_path: null });
                  await load();
                }}
                className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" /> Quitar
              </button>
            )}
          </div>
          {coverUrlOpen && (
            <div className="w-full space-y-2 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)]">
              <button
                type="button"
                disabled={searchingCovers}
                onClick={async () => {
                  setSearchingCovers(true);
                  setCoverUrlErr(null);
                  try {
                    const q = [book.title, book.authors[0]].filter(Boolean).join(' ');
                    const res = await api.searchCovers(q);
                    setCoverCandidates(res);
                    if (res.length === 0) setCoverUrlErr('Sin resultados');
                  } catch (err) {
                    setCoverUrlErr(err instanceof Error ? err.message : 'Error');
                  } finally {
                    setSearchingCovers(false);
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--sage)] text-white text-xs font-medium disabled:opacity-50"
              >
                {searchingCovers ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Buscando...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" /> Buscar automática
                  </>
                )}
              </button>

              {coverCandidates.length > 0 && (
                <div className="grid grid-cols-3 gap-1.5">
                  {coverCandidates.map((c, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={async () => {
                        setCoverUrlErr(null);
                        try {
                          const res = await api.uploadCoverFromUrl(c.cover_url);
                          await api.updateBook(bookId, { cover_path: res.cover_path });
                          setCoverUrlOpen(false);
                          setCoverCandidates([]);
                          await load();
                        } catch (err) {
                          setCoverUrlErr(err instanceof Error ? err.message : 'Error');
                        }
                      }}
                      className="aspect-[2/3] rounded overflow-hidden border border-[var(--border)] hover:border-[var(--accent)]"
                    >
                      <img src={c.cover_url} alt="" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex gap-1.5">
                <input
                  type="url"
                  value={coverUrlVal}
                  onChange={(e) => setCoverUrlVal(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setCoverUrlErr(null);
                    try {
                      const res = await api.uploadCoverFromUrl(coverUrlVal);
                      await api.updateBook(bookId, { cover_path: res.cover_path });
                      setCoverUrlOpen(false);
                      setCoverUrlVal('');
                      setCoverCandidates([]);
                      await load();
                    } catch (err) {
                      setCoverUrlErr(err instanceof Error ? err.message : 'Error');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
                >
                  OK
                </button>
              </div>
              {coverUrlErr && <p className="text-[11px] text-red-500">{coverUrlErr}</p>}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold leading-tight">
              {book.title}
            </h1>
            {book.subtitle && (
              <p className="text-sm text-[var(--ink-muted)] mt-0.5">{book.subtitle}</p>
            )}
            <p className="text-base font-medium text-[var(--accent)] mt-1">
              {book.authors.length ? book.authors.join(', ') : 'Autor desconocido'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-[var(--ink-muted)]">
            {book.publisher && <span>Editorial: {book.publisher}</span>}
            {book.published_year && <span>· {book.published_year}</span>}
            {book.page_count && <span>· {book.page_count} págs.</span>}
            {book.language && <span>· Idioma: {book.language.toUpperCase()}</span>}
            {book.isbn13 && <span>· ISBN: {book.isbn13}</span>}
          </div>

          {book.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {book.tags.map((t) => (
                <span
                  key={t.id}
                  className="text-xs px-2.5 py-0.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)]"
                >
                  {t.name}
                </span>
              ))}
            </div>
          )}

          {book.description && (
            <p className="text-sm leading-relaxed text-[var(--ink)]/90 whitespace-pre-line pt-1">
              {book.description}
            </p>
          )}
        </div>
      </div>

      {/* Digital Files (Ebooks) */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
            <Tablet className="w-5 h-5 text-[var(--accent)]" />
            Archivos digitales ({book.ebooks.length})
          </h2>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium cursor-pointer">
            {uploadingEbook ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
            ) : (
              <FileUp className="w-3.5 h-3.5 text-[var(--accent)]" />
            )}
            <span>{uploadingEbook ? 'Subiendo...' : 'Adjuntar archivo'}</span>
            <input
              type="file"
              accept=".epub,.pdf,.azw3,.mobi,.cbz,.fb2"
              disabled={uploadingEbook}
              onChange={handleAttachEbook}
              className="hidden"
            />
          </label>
        </div>

        {ebookError && <p className="text-xs text-red-500">{ebookError}</p>}
        {kindleNotice && <p className="text-xs text-[var(--sage)] font-medium">{kindleNotice}</p>}

        {book.ebooks.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)]">
            Sin archivos digitales adjuntos. Puedes subir EPUB, PDF, AZW3, MOBI, CBZ o FB2 para
            leerlo aquí, descargarlo por OPDS o enviarlo a tu Kindle.
          </p>
        ) : (
          <div className="space-y-2.5">
            {book.ebooks.map((eb) => {
              const pct = Math.round((eb.progress?.progress ?? 0) * 100);
              const sizeMb = (eb.file_size / (1024 * 1024)).toFixed(2);
              const canSendKindle =
                eb.kindle_supported && Boolean(kindleStatus?.smtp_configured && user?.kindle_email);
              const kindleHint = !eb.kindle_supported
                ? `Amazon Send-to-Kindle solo acepta EPUB y PDF (${eb.format.toUpperCase()} disponible por OPDS/descarga)`
                : !kindleStatus?.smtp_configured
                  ? 'Configura SMTP en .env para enviar a Kindle'
                  : !user?.kindle_email
                    ? 'Configura tu correo @kindle.com en Ajustes'
                    : `Enviar a ${user.kindle_email}`;

              return (
                <div
                  key={eb.id}
                  className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
                          {eb.format}
                        </span>
                        <span className="text-sm font-medium truncate">{eb.original_filename}</span>
                        <span className="text-xs text-[var(--ink-muted)]">· {sizeMb} MB</span>
                      </div>
                      {pct > 0 && (
                        <div className="flex items-center gap-2 max-w-xs">
                          <div className="flex-1 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--accent)] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                            {pct}%
                            {eb.progress?.chapter_title ? ` · ${eb.progress.chapter_title}` : ''}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/read/${eb.id}`)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        {pct > 0 && pct < 100 ? `Continuar (${pct}%)` : 'Leer'}
                      </button>

                      <button
                        type="button"
                        disabled={!canSendKindle || sendingKindleId === eb.id}
                        onClick={() => handleSendToKindle(eb.id)}
                        title={kindleHint}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {sendingKindleId === eb.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5 text-[var(--accent)]" />
                        )}
                        Kindle
                      </button>

                      <a
                        href={`/api/ebooks/${eb.id}/file`}
                        download
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Descargar
                      </a>

                      <button
                        type="button"
                        onClick={() => handleDeleteEbook(eb.id)}
                        className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
                        title="Eliminar archivo digital"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Copies & Loans */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-xl font-semibold">
            Ejemplares físicos ({book.copies.length})
          </h2>
          <button
            type="button"
            onClick={handleAddCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> +1 Ejemplar
          </button>
        </div>

        {book.copies.length === 0 && (
          <p className="text-xs text-[var(--ink-muted)]">
            Libro solo digital. Si también tienes un ejemplar físico, pulsa «+1 Ejemplar».
          </p>
        )}

        <div className="space-y-2.5">
          {book.copies.map((copy) => (
            <div
              key={copy.id}
              className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-2.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">Ejemplar #{copy.copy_number}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] capitalize">
                      {copy.condition}
                    </span>
                    {copy.owner_name && (
                      <span className="text-[11px] text-[var(--ink-muted)]">
                        · De {copy.owner_name}
                      </span>
                    )}
                    {copy.active_loan ? (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent)]/15 text-[var(--accent)] font-medium">
                        {isMine(copy.active_loan)
                          ? 'Lo tienes tú'
                          : `${copy.active_loan.borrower_user_id ? 'Lo tiene' : 'Prestado a'} ${copy.active_loan.borrower_name}`}
                      </span>
                    ) : (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--sage-soft)] text-[var(--sage)] font-medium">
                        Disponible
                      </span>
                    )}
                  </div>
                  {copy.notes && <p className="text-xs text-[var(--ink-muted)]">{copy.notes}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={copy.location_id || ''}
                    onChange={(e) => handleCopyLocation(copy.id, e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs"
                  >
                    <option value="">Sin ubicación</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {formatLocationLabel(l)}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      if (editingCopyId === copy.id) {
                        setEditingCopyId(null);
                      } else {
                        setEditingCopyId(copy.id);
                        setCopyCondition(
                          (copy.condition as 'nuevo' | 'bueno' | 'usado' | 'danado') || 'bueno'
                        );
                        setCopyOwner(copy.owner_name || '');
                        setCopyNotes(copy.notes || '');
                      }
                    }}
                    className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent)]"
                    title="Editar detalles del ejemplar"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>

                  {copy.active_loan ? (
                    <button
                      type="button"
                      onClick={() => handleReturnLoan(copy.active_loan!.id)}
                      className="inline-flex items-center gap-1 px-3 min-h-11 rounded-xl bg-[var(--sage)] text-white text-xs font-medium"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />{' '}
                      {isMine(copy.active_loan) ? 'Devolver' : 'Marcar devuelto'}
                    </button>
                  ) : (
                    <>
                      {/* With a single copy, the button at the top already does this. */}
                      {book.copies.length > 1 && (
                        <button
                          type="button"
                          disabled={checkingOut}
                          onClick={() => handleCheckout(copy.id)}
                          className="inline-flex items-center gap-1 px-3 min-h-11 rounded-xl bg-[var(--sage)] text-white text-xs font-medium disabled:opacity-60"
                        >
                          <BookUp className="w-3.5 h-3.5" /> Retirar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setLoanCopy(copy)}
                        className="inline-flex items-center gap-1 px-3 min-h-11 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs font-medium"
                      >
                        <HandHeart className="w-3.5 h-3.5" /> Prestar a alguien
                      </button>
                    </>
                  )}

                  {(book.copies.length > 1 || book.has_ebook) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCopy(copy.id)}
                      className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
                      title="Eliminar ejemplar"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {editingCopyId === copy.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await api.updateCopy(bookId, copy.id, {
                      condition: copyCondition,
                      owner_name: copyOwner.trim() || null,
                      notes: copyNotes.trim() || null,
                    });
                    setEditingCopyId(null);
                    await load();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-[var(--border)]"
                >
                  <select
                    value={copyCondition}
                    onChange={(e) =>
                      setCopyCondition(e.target.value as 'nuevo' | 'bueno' | 'usado' | 'danado')
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs"
                  >
                    <option value="nuevo">Nuevo</option>
                    <option value="bueno">Bueno</option>
                    <option value="usado">Usado</option>
                    <option value="danado">Dañado</option>
                  </select>
                  <input
                    type="text"
                    value={copyOwner}
                    onChange={(e) => setCopyOwner(e.target.value)}
                    placeholder="Propietario (opcional)"
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs"
                  />
                  <input
                    type="text"
                    value={copyNotes}
                    onChange={(e) => setCopyNotes(e.target.value)}
                    placeholder="Notas (opcional)"
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs"
                  />
                  <div className="flex gap-1.5 justify-end">
                    <button
                      type="button"
                      onClick={() => setEditingCopyId(null)}
                      className="px-3 py-1.5 rounded-xl border border-[var(--border)] text-xs"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
                    >
                      Guardar
                    </button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Personal Reading Log */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <h2 className="font-serif-editorial text-xl font-semibold">Mi lectura</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Estado</label>
            <select
              value={rStatus}
              onChange={(e) =>
                setRStatus(e.target.value as 'want_to_read' | 'reading' | 'read' | 'abandoned')
              }
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            >
              <option value="want_to_read">Quiero leer</option>
              <option value="reading">Leyendo</option>
              <option value="read">Leído</option>
              <option value="abandoned">Abandonado</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Calificación</label>
            <div className="flex items-center gap-1.5 py-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRRating(rRating === n ? 0 : n)}
                  className="p-1"
                >
                  <Star
                    className={`w-6 h-6 ${
                      n <= rRating ? 'fill-amber-500 text-amber-500' : 'text-[var(--ink-muted)]/40'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium mb-1">Notas / Reseña personal</label>
            <textarea
              rows={2}
              value={rNotes}
              onChange={(e) => setRNotes(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={savingReading}
            onClick={handleSaveReading}
            className="px-4 py-2 rounded-xl bg-[var(--sage)] text-white text-sm font-medium"
          >
            {savingReading ? 'Guardando...' : 'Guardar lectura'}
          </button>
        </div>
      </section>

      {/* Loan Modal */}
      {loanCopy && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setLoanCopy(null)}
        >
          <form
            onSubmit={handleCreateLoan}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[var(--surface-elevated)] border border-[var(--border)] p-6 space-y-4"
          >
            <h3 className="font-serif-editorial text-xl font-semibold">
              Prestar ejemplar #{loanCopy.copy_number}
            </h3>
            <div>
              <label className="block text-xs font-medium mb-1">¿A quién se presta? *</label>
              <input
                type="text"
                required
                value={borrowerName}
                onChange={(e) => setBorrowerName(e.target.value)}
                placeholder="Nombre de la persona"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Contacto (opcional)</label>
              <input
                type="text"
                value={borrowerContact}
                onChange={(e) => setBorrowerContact(e.target.value)}
                placeholder="Teléfono o correo"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Fecha devolución estimada</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLoanCopy(null)}
                className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
              >
                Confirmar préstamo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Book Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[var(--surface-elevated)] border border-[var(--border)] p-6 space-y-4"
          >
            <h3 className="font-serif-editorial text-xl font-semibold">Editar libro</h3>
            <BookAssistant
              draft={editDraft}
              fields={DETAIL_ASSIST_FIELDS}
              coverPath={book.cover_path}
              onApply={applyAssistChanges}
            />
            <div>
              <label className="block text-xs font-medium mb-1">Título *</label>
              <input
                type="text"
                required
                value={eTitle}
                onChange={(e) => setETitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Subtítulo</label>
                <input
                  type="text"
                  value={eSubtitle}
                  onChange={(e) => setESubtitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">ISBN</label>
                <input
                  type="text"
                  value={eIsbn}
                  onChange={(e) => setEIsbn(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Autores (coma)</label>
              <input
                type="text"
                value={eAuthors}
                onChange={(e) => setEAuthors(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Editorial</label>
                <input
                  type="text"
                  value={ePublisher}
                  onChange={(e) => setEPublisher(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Año</label>
                <input
                  type="number"
                  value={eYear}
                  onChange={(e) => setEYear(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Páginas</label>
                <input
                  type="number"
                  value={ePages}
                  onChange={(e) => setEPages(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Idioma (ej. es, en)</label>
              <input
                type="text"
                value={eLang}
                onChange={(e) => setELang(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Sinopsis</label>
              <textarea
                rows={3}
                value={eDesc}
                onChange={(e) => setEDesc(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-medium">Categorías / Etiquetas</label>
              {eTagIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {eTagIds.map((tid) => {
                    const t = allTags.find((x) => x.id === tid);
                    if (!t) return null;
                    return (
                      <span
                        key={tid}
                        className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-[var(--accent)] text-white"
                      >
                        {t.name}
                        <button
                          type="button"
                          onClick={() => setETagIds((prev) => prev.filter((x) => x !== tid))}
                          className="hover:opacity-75"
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
                    if (val && !eTagIds.includes(val)) setETagIds((prev) => [...prev, val]);
                  }}
                  className="px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                >
                  <option value="">Elegir etiqueta existente...</option>
                  {allTags
                    .filter((t) => !eTagIds.includes(t.id))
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
                        void handleAddTagInEdit();
                      }
                    }}
                    placeholder="Nueva etiqueta"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddTagInEdit()}
                    className="px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
                  >
                    Agregar
                  </button>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
              >
                Guardar cambios
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
