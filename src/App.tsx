import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LogIn,
  LogOut,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  getRomanianWeekday,
  validateDrawsIntegrity,
  type DrawSource,
  type EurojackpotDrawInput,
  type EurojackpotDrawRecord,
} from './lib/drawValidation';
import {
  checkUserIsAdmin,
  createDrawInFirestore,
  deleteDrawFromFirestore,
  formatFirestoreErrorMessage,
  loadAllDrawsFromFirestore,
  triggerAutoSync,
  updateDrawInFirestore,
  type ParsedImportItem,
  type SyncResponse,
} from './services/drawsService';
import { DrawBalls } from './components/DrawBalls';
import { DrawFormModal } from './components/DrawFormModal';
import { SyncReportPanel } from './components/SyncReportPanel';
import { ImportExportSection } from './components/ImportExportSection';

const SOURCE_LABELS: Record<DrawSource, string> = {
  auto: 'Auto',
  manual: 'Manual',
  import: 'Import',
};

const ROWS_PER_PAGE = 50;

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [draws, setDraws] = useState<EurojackpotDrawRecord[]>([]);
  const [loadingDraws, setLoadingDraws] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [page, setPage] = useState(1);

  const [syncingMode, setSyncingMode] = useState<'current' | 'all' | null>(null);
  const [syncReport, setSyncReport] = useState<SyncResponse | null>(null);
  const syncing = syncingMode !== null;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingDraw, setEditingDraw] = useState<EurojackpotDrawRecord | null>(null);

  const [deletingDraw, setDeletingDraw] = useState<EurojackpotDrawRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchDraws = useCallback(async () => {
    setLoadingDraws(true);
    setLoadError(null);
    try {
      const data = await loadAllDrawsFromFirestore();
      setDraws(data);
    } catch (err) {
      setLoadError(formatFirestoreErrorMessage(err, 'Nu s-au putut încărca extragerile din Firestore.'));
    } finally {
      setLoadingDraws(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        setAdminChecked(false);
        void checkUserIsAdmin(currentUser).then((allowed) => {
          setIsAdmin(allowed);
          setAdminChecked(true);
          if (!allowed) {
            setSyncReport(null);
            setModalOpen(false);
            setDeletingDraw(null);
          }
        });
      } else {
        setIsAdmin(false);
        setAdminChecked(true);
        setDraws([]);
        setSyncReport(null);
        setActionMessage(null);
        setModalOpen(false);
        setDeletingDraw(null);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (authReady && adminChecked && user) {
      void fetchDraws();
    }
  }, [authReady, adminChecked, user, fetchDraws]);

  const showToast = (type: 'ok' | 'err', text: string) => {
    setActionMessage({ type, text });
    window.setTimeout(() => {
      setActionMessage((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') return;
      setAuthError(
        err instanceof Error ? err.message : 'Autentificarea Google nu a putut fi finalizată.',
      );
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    setDraws([]);
    setSyncReport(null);
    setActionMessage(null);
    await signOut(auth);
  };

  const handleRunSync = async (mode: 'current' | 'all') => {
    if (!user || !isAdmin || syncing) return;
    setSyncingMode(mode);
    setSyncReport(null);
    try {
      const result = await triggerAutoSync(user, {
        mode,
        includeArchive: true,
        knownIds: draws.length > 0 ? draws.map((d) => d.id) : undefined,
      });
      setSyncReport(result);
      if (result.ok && (result.addedCount ?? 0) > 0) {
        const returnedDraws = result.addedDraws ?? [];
        if (returnedDraws.length > 0 && returnedDraws.length >= (result.addedCount ?? 0)) {
          const nowIso = new Date().toISOString();
          setDraws((prev) => {
            const byId = new Map(prev.map((d) => [d.id, d]));
            for (const item of returnedDraws) {
              byId.set(item.id, {
                id: item.id,
                year: item.year,
                date: item.date,
                mainNumbers: item.mainNumbers,
                euroNumbers: item.euroNumbers,
                source: 'auto',
                updatedAt: nowIso,
              });
            }
            return Array.from(byId.values()).sort((a, b) => b.id.localeCompare(a.id));
          });
        } else {
          await fetchDraws();
        }
      }
    } catch (err) {
      setSyncReport({
        ok: false,
        mode,
        error: formatFirestoreErrorMessage(err, 'Eroare de comunicare cu serverul de sincronizare.'),
      });
    } finally {
      setSyncingMode(null);
    }
  };

  const handleAutoSync = () => void handleRunSync('current');
  const handleSyncAllYears = () => void handleRunSync('all');

  const handleOpenCreate = () => {
    setModalMode('create');
    setEditingDraw(null);
    setModalOpen(true);
  };

  const handleOpenEdit = (draw: EurojackpotDrawRecord) => {
    setModalMode('edit');
    setEditingDraw(draw);
    setModalOpen(true);
  };

  const handleSaveDraw = async (payload: EurojackpotDrawInput) => {
    if (modalMode === 'create') {
      const existingIds = new Set(draws.map((d) => d.id));
      const created = await createDrawInFirestore(payload, existingIds);
      setDraws((prev) =>
        [created, ...prev.filter((d) => d.id !== created.id)].sort((a, b) => b.id.localeCompare(a.id)),
      );
      showToast('ok', `Extragerea din ${payload.date} a fost adăugată.`);
    } else if (editingDraw) {
      const updated = await updateDrawInFirestore(
        editingDraw.id,
        payload.year,
        payload.date,
        payload.mainNumbers,
        payload.euroNumbers,
      );
      setDraws((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      showToast('ok', `Extragerea din ${payload.date} a fost actualizată.`);
    }
  };

  const handleImportComplete = useCallback((importedItems?: ParsedImportItem[]) => {
    if (!importedItems || importedItems.length === 0) return;
    const nowIso = new Date().toISOString();
    setDraws((prev) => {
      const byId = new Map(prev.map((d) => [d.id, d]));
      for (const item of importedItems) {
        byId.set(item.id, {
          ...item,
          source: 'import',
          updatedAt: nowIso,
        });
      }
      return Array.from(byId.values()).sort((a, b) => b.id.localeCompare(a.id));
    });
  }, []);

  const handleConfirmDelete = async () => {
    if (!deletingDraw) return;
    setDeleteBusy(true);
    try {
      await deleteDrawFromFirestore(deletingDraw.id);
      const removedId = deletingDraw.id;
      const removedDate = deletingDraw.date;
      setDeletingDraw(null);
      setDraws((prev) => prev.filter((d) => d.id !== removedId));
      showToast('ok', `Extragerea din ${removedDate} a fost ștearsă.`);
    } catch (err) {
      showToast('err', formatFirestoreErrorMessage(err, 'Ștergerea a eșuat.'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    for (const d of draws) {
      if (Number.isInteger(d.year)) years.add(d.year);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [draws]);

  const integrityStats = useMemo(() => validateDrawsIntegrity(draws), [draws]);

  const filteredDraws = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return draws.filter((d) => {
      if (selectedYear !== 'all' && String(d.year) !== selectedYear) return false;
      if (!q) return true;
      return d.date.toLowerCase().includes(q) || d.id.toLowerCase().includes(q);
    });
  }, [draws, selectedYear, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredDraws.length / ROWS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const paginatedDraws = useMemo(() => {
    const start = (safePage - 1) * ROWS_PER_PAGE;
    return filteredDraws.slice(start, start + ROWS_PER_PAGE);
  }, [filteredDraws, safePage]);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, selectedYear]);

  const latestDraw = draws.length > 0 ? draws[0] : null;
  const firstDraw = draws.length > 0 ? draws[draws.length - 1] : null;

  if (!authReady || !adminChecked) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500 flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin" />
          <span>Se verifică sesiunea...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 text-slate-900">
              <Lock className="w-5 h-5 text-slate-700 shrink-0" />
              <h1 className="text-xl font-bold tracking-tight">Eurojackpot Registru</h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Zonă privată de administrare. Autentifică-te cu contul Google de administrator pentru a vedea și gestiona extragerile.
            </p>
          </div>

          {authError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogIn className="w-4 h-4" />
            <span>Autentificare Google</span>
          </button>

          <p className="text-xs text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
            Datele JSON publice rămân disponibile pentru aplicația principală la{' '}
            <a href="/api/draws.json" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">
              /api/draws.json
            </a>{' '}
            și{' '}
            <a href="/api/years-dates.json" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">
              /api/years-dates.json
            </a>
            .
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#extrageri"
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Eurojackpot Registru
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#extrageri" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Extrageri
            </a>
            <a href="#import-export" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Import / Export
            </a>
            <a href="#api-public" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              API Public
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">Se verifică...</span>
            ) : user ? (
              <button
                type="button"
                onClick={handleSignOut}
                title={`Conectat ca ${user.email ?? user.uid}`}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Deconectare</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Autentificare Google</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Heading + Session note */}
        <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
              Administrare extrageri Eurojackpot
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl">
              Arhivă publică sincronizată cu Firebase Firestore, validare strictă 5/50 + 2/12 și actualizare automată din surse HTTP statice.
            </p>
          </div>
          {user && (
            <p className="text-xs text-slate-500 whitespace-nowrap">
              {user.email} · {isAdmin ? 'Administrator verificat' : 'Acces doar citire'}
            </p>
          )}
        </section>

        {authError && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        {user && !isAdmin && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              Contul <strong>{user.email}</strong> poate vizualiza și exporta datele, dar nu are drepturi de administrator pentru sincronizare, adăugare, editare sau ștergere.
            </span>
          </div>
        )}

        {/* 4-column flat KPI strip */}
        <section
          aria-label="Statistici principale"
          className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
        >
          <div className="p-5 sm:p-6">
            <p className="text-xs font-medium text-slate-500">Total extrageri</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {loadingDraws ? '—' : draws.length}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              {availableYears.length > 0 ? `${availableYears.length} ani acoperiți` : 'Nicio înregistrare'}
            </p>
          </div>

          <div className="p-5 sm:p-6">
            <p className="text-xs font-medium text-slate-500">Prima extragere</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {loadingDraws ? '—' : firstDraw ? firstDraw.date : '—'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {firstDraw ? `${getRomanianWeekday(firstDraw.id)} · ID ${firstDraw.id}` : 'Așteaptă import sau sync'}
            </p>
          </div>

          <div className="p-5 sm:p-6">
            <p className="text-xs font-medium text-slate-500">Ultima extragere</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {loadingDraws ? '—' : latestDraw ? latestDraw.date : '—'}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              {latestDraw
                ? `${latestDraw.mainNumbers.join('-')} + ${latestDraw.euroNumbers.join('-')}`
                : 'Așteaptă sincronizare'}
            </p>
          </div>

          <div className="p-5 sm:p-6">
            <p className="text-xs font-medium text-slate-500">Verificare integritate</p>
            {loadingDraws ? (
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">—</p>
            ) : integrityStats.totalIssues === 0 ? (
              <div className="flex items-center gap-2 mt-2 text-emerald-700">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span className="text-lg font-semibold">Fără anomalii</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 mt-2 text-red-700">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span className="text-lg font-semibold font-mono tabular-nums">
                  {integrityStats.totalIssues} probleme
                </span>
              </div>
            )}
            <p className="text-xs text-slate-500 mt-1">
              {integrityStats.totalIssues === 0
                ? '0 duplicate · format valid 5+2'
                : integrityStats.issues[0]}
            </p>
          </div>
        </section>

        {/* Action Toast */}
        {actionMessage && (
          <div
            className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border text-sm ${
              actionMessage.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {actionMessage.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            )}
            <span>{actionMessage.text}</span>
          </div>
        )}

        {/* Sync Report Panel */}
        <SyncReportPanel report={syncReport} onDismiss={() => setSyncReport(null)} />

        {/* Main Draws Workspace */}
        <section id="extrageri" className="scroll-mt-24 space-y-4">
          {/* Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleAutoSync}
                disabled={!isAdmin || syncing}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${syncingMode === 'current' ? 'animate-spin' : ''}`} />
                {syncingMode === 'current' ? 'Se actualizează...' : 'Actualizează automat extrageri'}
              </button>
              <button
                type="button"
                onClick={handleSyncAllYears}
                disabled={!isAdmin || syncing}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${syncingMode === 'all' ? 'animate-spin' : ''}`} />
                {syncingMode === 'all' ? 'Se descarcă 2012–2026...' : 'Toată arhiva (2012–2026)'}
              </button>
              <button
                type="button"
                onClick={handleOpenCreate}
                disabled={!isAdmin}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Adaugă manual
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Caută după dată (25.12.2026)"
                  aria-label="Caută extragere după dată"
                  className="w-full sm:w-60 pl-9 pr-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                aria-label="Filtrează după an"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 cursor-pointer"
              >
                <option value="all">Toți anii ({draws.length})</option>
                {availableYears.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    Anul {yr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!isAdmin && !user && (
            <p className="text-xs text-slate-500">
              Autentifică-te cu Google din bara de sus pentru a activa sincronizarea automată, adăugarea, editarea, ștergerea și importul JSON.
            </p>
          )}

          {/* Table Container */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingDraws ? (
              <div className="divide-y divide-slate-100">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4 animate-pulse">
                    <div className="space-y-1.5">
                      <div className="h-4 w-24 bg-slate-200 rounded" />
                      <div className="h-3 w-16 bg-slate-100 rounded" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      {Array.from({ length: 7 }).map((__, b) => (
                        <div key={b} className="w-8 h-8 rounded-full bg-slate-200" />
                      ))}
                    </div>
                    <div className="hidden sm:block h-4 w-16 bg-slate-100 rounded" />
                  </div>
                ))}
              </div>
            ) : loadError ? (
              <div className="p-10 text-center space-y-3">
                <AlertCircle className="w-6 h-6 text-red-600 mx-auto" />
                <p className="text-sm font-medium text-slate-900">Eroare la citirea datelor din Firestore</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">{loadError}</p>
                <button
                  type="button"
                  onClick={() => void fetchDraws()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Reîncearcă
                </button>
              </div>
            ) : draws.length === 0 ? (
              <div className="p-12 text-center space-y-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900">Nu există încă extrageri în baza de date</h2>
                  <p className="text-sm text-slate-500 max-w-md mx-auto">
                    {isAdmin
                      ? 'Apasă „Actualizează automat extrageri” pentru a descărca extragerile reale ale anului curent, adaugă una manual sau importă fișierul draws.json.'
                      : user
                        ? `Ești conectat ca ${user.email}, dar acest cont nu are rol de administrator. Conectează-te cu contul de administrator pentru a încărca extragerile.`
                        : 'Autentifică-te cu contul de administrator pentru a încărca extragerile reale în Firestore.'}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2.5 flex-wrap">
                  {isAdmin ? (
                    <>
                      <button
                        type="button"
                        onClick={handleAutoSync}
                        disabled={syncing}
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                        Actualizează automat extrageri
                      </button>
                      <a
                        href="#import-export"
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        Importă draws.json
                      </a>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSignIn}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      {user ? 'Schimbă contul Google' : 'Autentificare Google'}
                    </button>
                  )}
                </div>
              </div>
            ) : filteredDraws.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-900">Niciun rezultat pentru filtrul selectat</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedYear('all');
                  }}
                  className="text-xs font-medium text-slate-700 underline hover:text-slate-900 cursor-pointer"
                >
                  Resetează căutarea și filtrul
                </button>
              </div>
            ) : (
              <>
                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                        <th className="py-3 px-6">Data extragerii</th>
                        <th className="py-3 px-6">Numere câștigătoare (5/50 + 2/12)</th>
                        <th className="py-3 px-6">Sursă</th>
                        {isAdmin && <th className="py-3 px-6 text-right">Acțiuni</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedDraws.map((draw) => (
                        <tr key={draw.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-6 whitespace-nowrap">
                            <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                              {draw.date}
                            </div>
                            <div className="text-xs text-slate-500">
                              {getRomanianWeekday(draw.id)} · <span className="font-mono tabular-nums">{draw.id}</span>
                            </div>
                          </td>
                          <td className="py-3 px-6">
                            <DrawBalls mainNumbers={draw.mainNumbers} euroNumbers={draw.euroNumbers} size="sm" />
                          </td>
                          <td className="py-3 px-6 whitespace-nowrap text-xs font-medium text-slate-600">
                            {SOURCE_LABELS[draw.source]}
                          </td>
                          {isAdmin && (
                            <td className="py-3 px-6 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(draw)}
                                  aria-label={`Editează extragerea ${draw.date}`}
                                  className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingDraw(draw)}
                                  aria-label={`Șterge extragerea ${draw.date}`}
                                  className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile stacked rows */}
                <div className="md:hidden divide-y divide-slate-100">
                  {paginatedDraws.map((draw) => (
                    <div key={draw.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">{draw.date}</p>
                          <p className="text-xs text-slate-500">
                            {getRomanianWeekday(draw.id)} · {SOURCE_LABELS[draw.source]}
                          </p>
                        </div>
                        {isAdmin && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(draw)}
                              aria-label={`Editează extragerea ${draw.date}`}
                              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingDraw(draw)}
                              aria-label={`Șterge extragerea ${draw.date}`}
                              className="p-2 text-slate-500 hover:text-red-700 rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                      <DrawBalls mainNumbers={draw.mainNumbers} euroNumbers={draw.euroNumbers} size="sm" />
                    </div>
                  ))}
                </div>

                {/* Pagination bar */}
                <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-between gap-4 bg-slate-50/50 text-xs text-slate-600">
                  <span className="font-mono tabular-nums">
                    Afișate {(safePage - 1) * ROWS_PER_PAGE + 1}–
                    {Math.min(safePage * ROWS_PER_PAGE, filteredDraws.length)} din {filteredDraws.length}
                  </span>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={safePage <= 1}
                        aria-label="Pagina anterioară"
                        className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-mono tabular-nums whitespace-nowrap">
                        {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        disabled={safePage >= totalPages}
                        aria-label="Pagina următoare"
                        className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        {/* Import / Export & Public API */}
        <ImportExportSection draws={draws} isAdmin={isAdmin} onImportComplete={handleImportComplete} />
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>Eurojackpot Registru · Firebase Firestore</span>
          <div className="flex items-center gap-4">
            <a href="/api/draws.json" target="_blank" rel="noreferrer" className="hover:text-slate-900 transition-colors">
              /api/draws.json
            </a>
            <a href="/api/years-dates.json" target="_blank" rel="noreferrer" className="hover:text-slate-900 transition-colors">
              /api/years-dates.json
            </a>
          </div>
        </div>
      </footer>

      {/* Create / Edit Modal */}
      <DrawFormModal
        open={modalOpen}
        mode={modalMode}
        initialDraw={editingDraw}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveDraw}
      />

      {/* Delete Confirmation Modal */}
      {deletingDraw && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg p-6 space-y-4">
            <h2 id="delete-dialog-title" className="text-base font-semibold text-slate-900">
              Confirmă ștergerea extragerii
            </h2>
            <p className="text-sm text-slate-600">
              Ești sigur că vrei să ștergi definitiv extragerea din{' '}
              <strong className="font-mono tabular-nums text-slate-900">{deletingDraw.date}</strong>? Această acțiune nu poate fi anulată.
            </p>
            <DrawBalls mainNumbers={deletingDraw.mainNumbers} euroNumbers={deletingDraw.euroNumbers} size="sm" />
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeletingDraw(null)}
                disabled={deleteBusy}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Anulează
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleteBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {deleteBusy ? 'Se șterge...' : 'Șterge definitiv'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
