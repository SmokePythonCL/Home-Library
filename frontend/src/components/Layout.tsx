import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  FileSpreadsheet,
  HandHeart,
  Library,
  Menu,
  ScanBarcode,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { GlobalSearch } from './GlobalSearch';

export function Layout({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setSearchOpen(false);
  }, [pathname]);

  const navItems = [
    { to: '/', label: 'Catálogo', icon: BookOpen },
    { to: '/scan', label: 'Escanear', icon: ScanBarcode, primary: true },
    { to: '/loans', label: 'Préstamos', icon: HandHeart },
    { to: '/shelves', label: 'Estanterías', icon: Library },
    { to: '/import-export', label: 'Excel / CSV', icon: FileSpreadsheet, desktopOnly: true },
    { to: '/settings', label: 'Ajustes', icon: Settings, desktopOnly: true },
  ];

  const isActive = (to: string) =>
    to === '/' ? pathname === '/' || pathname.startsWith('/books/') : pathname.startsWith(to);

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[var(--bg)] text-[var(--ink)]">
      {/* Icon rail on tablets, full sidebar from lg */}
      <aside className="print:hidden hidden md:flex md:w-22 lg:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-[var(--border)] bg-[var(--surface)]">
        <div className="py-4 lg:px-6 lg:py-6 border-b border-[var(--border)]">
          <Link
            to="/"
            aria-label="Librería Digital, ir al catálogo"
            className="flex items-center justify-center lg:justify-start gap-3"
          >
            <img src="/icon.svg" alt="" className="w-10 h-10 lg:w-9 lg:h-9 rounded-xl" />
            <div className="hidden lg:block">
              <h1 className="font-serif-editorial text-xl font-semibold leading-tight">
                Librería Digital
              </h1>
              <p className="text-xs text-[var(--ink-muted)]">Biblioteca del hogar</p>
            </div>
          </Link>
        </div>

        <div className="px-2 lg:px-3 pt-3 lg:pt-4">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="w-full min-h-11 flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-2.5 px-1 lg:px-3.5 py-2 rounded-xl lg:border border-[var(--border)] lg:bg-[var(--bg)] text-[11px] lg:text-sm font-medium lg:font-normal lg:text-[var(--ink-muted)] hover:border-[var(--accent)]"
          >
            <Search className="w-5 h-5 lg:w-4 lg:h-4 shrink-0" />
            <span className="lg:flex-1 text-left">
              Buscar<span className="hidden lg:inline">…</span>
            </span>
            <kbd className="hidden lg:block pointer-coarse:hidden text-[10px] px-1.5 py-0.5 rounded border border-[var(--border)] font-sans">
              Ctrl K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto px-2 lg:px-3 py-2 lg:py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`min-h-11 flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-3 px-1 lg:px-3.5 py-2 rounded-xl text-[11px] lg:text-sm leading-tight font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink)] hover:bg-[var(--border)]/50'
                }`}
              >
                <Icon className="w-5 h-5 lg:w-4 lg:h-4 shrink-0" />
                <span className="text-center">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {user && (
          <div className="px-1.5 py-3 lg:p-4 border-t border-[var(--border)] text-[11px] lg:text-xs text-center lg:text-left text-[var(--ink-muted)] pb-safe">
            <div className="font-medium text-[var(--ink)] truncate">{user.display_name}</div>
            <div className="hidden lg:block">{user.role === 'admin' ? 'Administrador' : 'Miembro'}</div>
          </div>
        )}
      </aside>

      {/* Mobile Header */}
      <header className="print:hidden md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur">
        <Link to="/" className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="w-7 h-7 rounded-lg" />
          <span className="font-serif-editorial text-lg font-semibold">Librería Digital</span>
        </Link>
        <div className="flex items-center gap-2">
          {user && (
            <span className="text-xs px-2.5 py-1 rounded-full bg-[var(--surface)] text-[var(--ink-muted)] border border-[var(--border)]">
              {user.display_name}
            </span>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="p-2 -mr-1 rounded-xl hover:bg-[var(--surface)]"
            aria-label="Buscar en la biblioteca"
          >
            <Search className="w-5 h-5" />
          </button>
        </div>
      </header>

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/* Main Content */}
      <main className="flex-1 min-w-0 md:pl-22 lg:pl-64 print:pl-0 pb-24 md:pb-8 print:pb-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7">{children}</div>
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="print:hidden md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur pb-safe">
        <div className="grid grid-cols-5 items-end px-1 pt-1.5">
          <Link
            to="/"
            className={`flex flex-col items-center py-1 text-[11px] font-medium ${
              isActive('/') ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            <BookOpen className="w-5 h-5 mb-0.5" />
            Catálogo
          </Link>

          <Link
            to="/loans"
            className={`flex flex-col items-center py-1 text-[11px] font-medium ${
              isActive('/loans') ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            <HandHeart className="w-5 h-5 mb-0.5" />
            Préstamos
          </Link>

          <Link
            to="/scan"
            className="flex flex-col items-center -mt-5"
          >
            <span
              className={`w-13 h-13 rounded-2xl flex items-center justify-center shadow-lg transition-transform active:scale-95 ${
                isActive('/scan')
                  ? 'bg-[var(--accent-hover)] text-white'
                  : 'bg-[var(--accent)] text-white'
              }`}
            >
              <ScanBarcode className="w-6 h-6" />
            </span>
            <span
              className={`text-[11px] font-semibold mt-1 ${
                isActive('/scan') ? 'text-[var(--accent)]' : 'text-[var(--ink)]'
              }`}
            >
              Escanear
            </span>
          </Link>

          <Link
            to="/shelves"
            className={`flex flex-col items-center py-1 text-[11px] font-medium ${
              isActive('/shelves') ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            <Library className="w-5 h-5 mb-0.5" />
            Estanterías
          </Link>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`flex flex-col items-center py-1 text-[11px] font-medium ${
              isActive('/import-export') || isActive('/settings')
                ? 'text-[var(--accent)]'
                : 'text-[var(--ink-muted)]'
            }`}
          >
            <Menu className="w-5 h-5 mb-0.5" />
            Más
          </button>
        </div>
      </nav>

      {/* Mobile "Más" Drawer */}
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/45 flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-[var(--surface-elevated)] border-t border-[var(--border)] p-5 pb-8 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
              <span className="font-serif-editorial text-lg font-semibold">Más opciones</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--surface)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <Link
              to="/import-export"
              onClick={() => setMoreOpen(false)}
              className="flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-[var(--surface)]"
            >
              <FileSpreadsheet className="w-5 h-5 text-[var(--accent)]" />
              <div>
                <div className="font-medium text-sm">Importar / Exportar Excel</div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Cargar planillas .xlsx / .csv y respaldar catálogo
                </div>
              </div>
            </Link>
            <Link
              to="/settings"
              onClick={() => setMoreOpen(false)}
              className="flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-[var(--surface)]"
            >
              <Settings className="w-5 h-5 text-[var(--accent)]" />
              <div>
                <div className="font-medium text-sm">Ajustes y Usuarios</div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Tema visual, cuentas familiares y motor OCR/VLM
                </div>
              </div>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
