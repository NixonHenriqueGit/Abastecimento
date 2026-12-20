import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { ClipboardList, Fuel, Loader2, LogOut, Plus } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ReceiptModal } from './components/ReceiptModal.tsx';
import { RefuelForm } from './components/RefuelForm.tsx';
import {
  fetchAuthStatus,
  fetchPlates,
  fetchRecords,
  setAuthToken,
} from './lib/api.ts';
import {
  deletePlateFromFirestore,
  deleteRecordFromFirestore,
  upsertPlateToFirestore,
  upsertRecordToFirestore,
} from './lib/cloudSync.ts';
import { auth } from './lib/firebase.ts';
import type {
  AuthStatusResponse,
  AuthUser,
  FuelRecord,
  RecordsSummary,
} from './types.ts';

type ActiveTab = 'registrar' | 'historico';

const EMPTY_SUMMARY: RecordsSummary = {
  totalRecords: 0,
  totalLiters: 0,
  conferidosCount: 0,
  divergentesCount: 0,
  revisaoCount: 0,
  lastKmByPlate: {},
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [statusError, setStatusError] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('registrar');

  const [plates, setPlates] = useState<string[]>([]);
  const [records, setRecords] = useState<FuelRecord[]>([]);
  const [summary, setSummary] = useState<RecordsSummary>(EMPTY_SUMMARY);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState('');
  const [cloudError, setCloudError] = useState('');
  const fbUserRef = useRef<User | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      fbUserRef.current = fbUser;
    });
    return unsubscribe;
  }, []);

  // Receipt modal state
  const [receiptState, setReceiptState] = useState<{
    record: FuelRecord;
    kmPhoto?: string | null;
    litersPhoto?: string | null;
    platePhoto?: string | null;
    fromNewSave: boolean;
  } | null>(null);

  const loadAuthStatus = useCallback(async () => {
    setStatusError('');
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao servidor.'
      );
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    setDataError('');
    try {
      const [platesRes, recordsRes] = await Promise.all([
        fetchPlates(),
        fetchRecords(),
      ]);
      setPlates(platesRes.plates);
      setRecords(recordsRes.records);
      setSummary(recordsRes.summary);
    } catch (err) {
      setDataError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar dados da frota.'
      );
    } finally {
      setLoadingData(false);
    }
  }, []);

  function handleAuthenticated(token: string, loggedUser: AuthUser) {
    setAuthToken(token);
    setUser(loggedUser);
    setActiveTab(loggedUser.role === 'admin' ? 'historico' : 'registrar');
    loadWorkspaceData();
  }

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setReceiptState(null);
    setRecords([]);
    setSummary(EMPTY_SUMMARY);
    loadAuthStatus();
  }

  function handleRecordSaved(
    record: FuelRecord,
    newSummary: RecordsSummary,
    kmPhotoDataUrl: string,
    litersPhotoDataUrl: string,
    platePhotoDataUrl: string
  ) {
    setRecords((prev) => [record, ...prev]);
    setSummary(newSummary);
    setReceiptState({
      record,
      kmPhoto: kmPhotoDataUrl,
      litersPhoto: litersPhotoDataUrl,
      platePhoto: platePhotoDataUrl,
      fromNewSave: true,
    });
    const fbUser = fbUserRef.current;
    if (fbUser) {
      setCloudError('');
      void upsertRecordToFirestore(fbUser, record).catch(() => {
        setCloudError(
          'Registro salvo localmente, mas não foi possível sincronizar agora com o Firebase.'
        );
      });
    }
  }

  function handleRecordsChanged(deletedId: string, newSummary: RecordsSummary) {
    setRecords((prev) => prev.filter((r) => r.id !== deletedId));
    setSummary(newSummary);
    const fbUser = fbUserRef.current;
    if (fbUser) {
      setCloudError('');
      void deleteRecordFromFirestore(fbUser, deletedId).catch(() => {
        setCloudError(
          'Registro removido localmente, mas não foi possível remover agora no Firebase.'
        );
      });
    }
  }

  function handlePlatesChanged(newPlates: string[]) {
    const prevSet = new Set(plates);
    const nextSet = new Set(newPlates);
    const added = newPlates.filter((p) => !prevSet.has(p));
    const removed = plates.filter((p) => !nextSet.has(p));
    setPlates(newPlates);

    const fbUser = fbUserRef.current;
    if (fbUser && (added.length > 0 || removed.length > 0)) {
      setCloudError('');
      void Promise.all([
        ...added.map((p) => upsertPlateToFirestore(fbUser, p)),
        ...removed.map((p) => deletePlateFromFirestore(fbUser, p)),
      ]).catch(() => {
        setCloudError(
          'Alteração de placas salva localmente, mas não foi possível sincronizar agora com o Firebase.'
        );
      });
    }
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 text-center">
        {statusError ? (
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-4">
            <div className="mx-auto h-11 w-11 rounded-xl bg-red-50 text-red-700 flex items-center justify-center">
              <Fuel className="h-5 w-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-lg font-semibold text-slate-900">
                Não foi possível conectar ao servidor
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">{statusError}</p>
            </div>
            <button
              type="button"
              onClick={loadAuthStatus}
              className="h-11 px-5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-6 w-6 animate-spin text-slate-600" />
            <span className="text-sm text-slate-600">Carregando sistema...</span>
          </div>
        )}
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        authStatus={authStatus}
        onAuthenticated={handleAuthenticated}
        onRefreshStatus={loadAuthStatus}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-20 md:pb-0">
      {/* Top Bar: Clean 3-zone contract */}
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setActiveTab('registrar')}
          className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          PostoControle
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('registrar')}
            className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'registrar'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Novo abastecimento
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('historico')}
            className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'historico'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            {user.role === 'admin' ? 'Painel Adm' : 'Registros recentes'}
          </button>
        </nav>

        <button
          type="button"
          onClick={handleLogout}
          className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sair
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {activeTab === 'registrar'
                ? 'Registrar abastecimento'
                : user.role === 'admin'
                  ? 'Histórico e conferência da frota'
                  : 'Abastecimentos recentes'}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              {user.name} · {user.role === 'admin' ? 'Administrador' : 'Manobrista'} ·{' '}
              {plates.length} placas ativas
            </p>
          </div>
        </div>

        {dataError && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3">
            <span>{dataError}</span>
            <button
              type="button"
              onClick={loadWorkspaceData}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Recarregar
            </button>
          </div>
        )}

        {cloudError && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center justify-between gap-3">
            <span>{cloudError}</span>
            <button
              type="button"
              onClick={() => setCloudError('')}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {activeTab === 'registrar' ? (
          <RefuelForm
            plates={plates}
            lastKmByPlate={summary.lastKmByPlate}
            onRecordSaved={handleRecordSaved}
          />
        ) : (
          <AdminDashboard
            user={user}
            authStatus={authStatus}
            records={records}
            summary={summary}
            plates={plates}
            loading={loadingData}
            onOpenReceipt={(record) =>
              setReceiptState({ record, fromNewSave: false })
            }
            onRecordsChanged={handleRecordsChanged}
            onPlatesChanged={handlePlatesChanged}
            onStartNewRefuel={() => setActiveTab('registrar')}
          />
        )}
      </main>

      {/* Mobile Bottom Nav (compact height ~60px < 15% cap) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white border-t border-slate-200 grid grid-cols-2"
        aria-label="Navegação principal"
      >
        <button
          type="button"
          onClick={() => setActiveTab('registrar')}
          className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === 'registrar' ? 'text-slate-900' : 'text-slate-500'
          }`}
        >
          <div className="relative">
            {activeTab === 'registrar' ? (
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            ) : (
              <Fuel className="h-5 w-5" />
            )}
          </div>
          <span>Abastecer</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('historico')}
          className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === 'historico' ? 'text-slate-900' : 'text-slate-500'
          }`}
        >
          <ClipboardList className="h-5 w-5" />
          <span>{user.role === 'admin' ? 'Painel Adm' : 'Registros'}</span>
        </button>
      </nav>

      {/* Receipt / WhatsApp Print Modal */}
      {receiptState && (
        <ReceiptModal
          record={receiptState.record}
          initialKmPhoto={receiptState.kmPhoto}
          initialLitersPhoto={receiptState.litersPhoto}
          initialPlatePhoto={receiptState.platePhoto}
          onClose={() => setReceiptState(null)}
          onNewRefuel={
            receiptState.fromNewSave
              ? () => {
                  setReceiptState(null);
                  setActiveTab('registrar');
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
