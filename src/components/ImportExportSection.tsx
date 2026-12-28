import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Upload,
} from 'lucide-react';
import {
  formatDrawExportJson,
  formatYearsDatesExportJson,
  type EurojackpotDrawRecord,
} from '../lib/drawValidation';
import {
  analyzeImportJson,
  importDrawsInBatches,
  type ImportSummary,
  type ParsedImportPreview,
} from '../services/drawsService';

interface ImportExportSectionProps {
  draws: EurojackpotDrawRecord[];
  isAdmin: boolean;
  onImportComplete: () => Promise<void>;
}

export function ImportExportSection({ draws, isAdmin, onImportComplete }: ImportExportSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<ParsedImportPreview | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [copiedKey, setCopiedKey] = useState<'draws' | 'years' | null>(null);

  const drawsApiUrl = `${window.location.origin}/api/draws.json`;
  const yearsDatesApiUrl = `${window.location.origin}/api/years-dates.json`;

  const downloadJsonFile = (filename: string, payload: unknown) => {
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setSummary(null);
    setParseError(null);
    setPreview(null);
    if (!file) {
      setSelectedFileName(null);
      return;
    }

    setSelectedFileName(file.name);
    try {
      const text = await file.text();
      const json = JSON.parse(text) as unknown;
      const existingIds = new Set(draws.map((d) => d.id));
      const analyzed = analyzeImportJson(json, existingIds);
      setPreview(analyzed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fișierul JSON nu a putut fi citit.';
      setParseError(msg);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || !isAdmin || preview.validNew.length === 0) return;
    setImporting(true);
    setParseError(null);
    setProgress({ done: 0, total: preview.validNew.length });

    try {
      const result = await importDrawsInBatches(preview, (done, total) => {
        setProgress({ done, total });
      });
      setSummary(result);
      setPreview(null);
      setSelectedFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onImportComplete();
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Importul în Firestore a eșuat.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // leave raw
      }
      setParseError(msg);
    } finally {
      setImporting(false);
    }
  };

  const handleCancelImport = () => {
    setPreview(null);
    setParseError(null);
    setSelectedFileName(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleExportDrawsJson = () => {
    downloadJsonFile('draws.json', formatDrawExportJson(draws));
  };

  const handleExportYearsDatesJson = () => {
    downloadJsonFile('years-dates.json', formatYearsDatesExportJson(draws));
  };

  const handleCopyUrl = async (key: 'draws' | 'years', url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const sampleDrawsOutput = JSON.stringify(formatDrawExportJson(draws.slice(0, 2)), null, 2);
  const yearsData = formatYearsDatesExportJson(draws);
  const sampleYearsOutput = JSON.stringify(
    {
      years: yearsData.years.slice(-2).map((entry) => ({
        year: entry.year,
        dates: entry.dates.slice(-3),
      })),
    },
    null,
    2,
  );

  return (
    <div className="space-y-8">
      <section id="import-export" className="scroll-mt-24">
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Import & Export (draws.json · years-dates.json)</h2>
              <p className="text-sm text-slate-500 mt-1">
                Înlocuiește complet fișierele generate anterior din GitHub Actions. Suportă import în loturi Firestore (1.000+ extrageri fără duplicate).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleExportDrawsJson}
                disabled={draws.length === 0}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                draws.json ({draws.length})
              </button>
              <button
                type="button"
                onClick={handleExportYearsDatesJson}
                disabled={draws.length === 0}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                years-dates.json ({yearsData.years.length} ani)
              </button>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <input
                ref={fileInputRef}
                id="draws-import-input"
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                disabled={!isAdmin || importing}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={!isAdmin || importing}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                Încarcă fișier draws.json
              </button>
              <span className="text-xs text-slate-500">
                {!isAdmin
                  ? 'Autentifică-te cu contul Google de administrator pentru a importa date.'
                  : selectedFileName
                    ? `Fișier selectat: ${selectedFileName}`
                    : 'Opțional: poți importa un fișier local draws.json, sau poți folosi direct butonul „Sincronizează toată arhiva (2012–2026)”.'}
              </span>
            </div>

            {parseError && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {preview && (
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Total în fișier</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">{preview.totalInFile}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Extrageri noi valide</p>
                    <p className="font-mono font-semibold tabular-nums text-emerald-700 mt-0.5">
                      {preview.validNew.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Deja în baza de date</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-700 mt-0.5">
                      {preview.existingCount + preview.duplicateInFileCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Invalide ignorate</p>
                    <p className="font-mono font-semibold tabular-nums text-amber-700 mt-0.5">
                      {preview.invalidCount}
                    </p>
                  </div>
                </div>

                {preview.sampleErrors.length > 0 && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-1">
                    <p className="font-medium">Exemple rânduri ignorate:</p>
                    {preview.sampleErrors.map((err, i) => (
                      <p key={i} className="font-mono">
                        {err}
                      </p>
                    ))}
                  </div>
                )}

                {importing ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-600">
                      <span>Se salvează în loturi Firestore...</span>
                      <span>
                        {progress.done} / {progress.total}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-900 transition-all duration-150"
                        style={{
                          width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleConfirmImport}
                      disabled={preview.validNew.length === 0}
                      className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Confirmă importul ({preview.validNew.length} extrageri noi)
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelImport}
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Renunță
                    </button>
                  </div>
                )}
              </div>
            )}

            {summary && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                <span className="font-mono tabular-nums text-xs leading-relaxed">
                  Import finalizat: {summary.importedCount} adăugate ·{' '}
                  {summary.skippedExistingCount + summary.skippedDuplicateInFileCount} duplicate omise ·{' '}
                  {summary.invalidCount} invalide ignorate (din {summary.totalInFile} totale).
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      <section id="api-public" className="scroll-mt-24">
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">API JSON Public (Server principal)</h2>
              <p className="text-sm text-slate-500 mt-1">
                Rute publice cu CORS activat și cache scurt (60s) generate direct din Firebase Firestore — înlocuiesc complet fișierele statice din GitHub.
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-700">1. Toate extragerile (sortate descrescător)</p>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <code className="flex-1 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 break-all">
                    {drawsApiUrl}
                  </code>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl('draws', drawsApiUrl)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'draws' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'draws' ? 'Copiat' : 'Copiază URL'}
                    </button>
                    <a
                      href="/api/draws.json"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Deschide
                    </a>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-700">2. Indexul anilor și datelor (format years-dates.json)</p>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <code className="flex-1 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 break-all">
                    {yearsDatesApiUrl}
                  </code>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl('years', yearsDatesApiUrl)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'years' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'years' ? 'Copiat' : 'Copiază URL'}
                    </button>
                    <a
                      href="/api/years-dates.json"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Deschide
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-2">
                Previzualizare draws.json ({draws.length > 0 ? 'primele 2 extrageri' : 'format țintă'})
              </p>
              <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto leading-relaxed">
                {draws.length > 0
                  ? sampleDrawsOutput
                  : `{\n  "draws": [\n    { "year": 2026, "date": "25.12.2026", "mainNumbers": [8, 29, 34, 44, 49], "euroNumbers": [2, 6] }\n  ]\n}`}
              </pre>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 mb-2">
                Previzualizare years-dates.json ({yearsData.years.length > 0 ? 'ultimii 2 ani, ultimele date' : 'format țintă'})
              </p>
              <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto leading-relaxed">
                {yearsData.years.length > 0
                  ? sampleYearsOutput
                  : `{\n  "years": [\n    { "year": 2012, "dates": ["23.03.2012", "30.03.2012"] },\n    { "year": 2026, "dates": ["02.01.2026", "25.12.2026"] }\n  ]\n}`}
              </pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
