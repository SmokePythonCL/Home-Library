import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorDialogProvider } from './context/ErrorDialogContext';
import { ThemeProvider } from './context/ThemeContext';
import { BookDetailPage } from './pages/BookDetailPage';
import { CatalogPage } from './pages/CatalogPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { LoansPage } from './pages/LoansPage';
import { LoginPage } from './pages/LoginPage';
import { OAuthAuthorizePage } from './pages/OAuthAuthorizePage';
import { ScanPage } from './pages/ScanPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { ShelfDetailPage } from './pages/ShelfDetailPage';
import { ShelfPrintPage } from './pages/ShelfPrintPage';
import { ShelvesPage } from './pages/ShelvesPage';

const ReaderPage = lazy(() => import('./pages/ReaderPage'));

function AppRoutes() {
  const { user, needsSetup, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-sm text-[var(--ink-muted)]">
        Cargando librería...
      </div>
    );
  }

  if (needsSetup) {
    return <SetupPage />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route path="/oauth/authorize" element={<OAuthAuthorizePage />} />
      <Route
        path="/read/:ebookId"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-sm text-[var(--ink-muted)]">
                Abriendo lector...
              </div>
            }
          >
            <ReaderPage />
          </Suspense>
        }
      />
      <Route path="*" element={<MainLayoutRoutes />} />
    </Routes>
  );
}

function MainLayoutRoutes() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<CatalogPage />} />
        <Route path="/scan" element={<ScanPage />} />
        <Route path="/books/:id" element={<BookDetailPage />} />
        <Route path="/loans" element={<LoansPage />} />
        <Route path="/shelves" element={<ShelvesPage />} />
        <Route path="/shelves/:id" element={<ShelfDetailPage />} />
        <Route path="/shelves/:id/print" element={<ShelfPrintPage />} />
        <Route path="/import-export" element={<ImportExportPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ErrorDialogProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </ErrorDialogProvider>
    </ThemeProvider>
  );
}

export default App;
