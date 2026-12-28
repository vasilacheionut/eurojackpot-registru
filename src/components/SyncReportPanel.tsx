import { CheckCircle2, XCircle, X } from 'lucide-react';
import { type SyncResponse } from '../services/drawsService';
import { DrawBalls } from './DrawBalls';

interface SyncReportPanelProps {
  report: SyncResponse | null;
  onDismiss: () => void;
}

export function SyncReportPanel({ report, onDismiss }: SyncReportPanelProps) {
  if (!report) return null;

  const sources = report.sources ?? [];
  const mainSources = sources.filter((s) => s.id !== 'euro-jackpot.net/archive');
  const archiveSources = sources.filter((s) => s.id === 'euro-jackpot.net/archive');
  const archiveOkCount = archiveSources.filter((s) => s.ok).length;
  const archiveFailed = archiveSources.filter((s) => !s.ok);
  const yearStats = report.yearStats ?? [];

  return (
    <div
      className={`border rounded-xl p-5 bg-white ${
        report.ok ? 'border-emerald-200' : 'border-red-200'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          {report.ok ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900">
              {report.ok
                ? report.addedCount && report.addedCount > 0
                  ? `${report.addedCount} ${
                      report.addedCount === 1 ? 'extragere nouă adăugată' : 'extrageri noi adăugate'
                    } în Firestore`
                  : 'Baza de date este deja completă și la zi'
                : 'Sincronizarea automată a eșuat'}
            </h3>
            {report.ok ? (
              <p className="text-xs text-slate-600 font-mono tabular-nums">
                {report.mode === 'all' ? 'Arhivă completă 2012–prezent' : 'Sincronizare rapidă'} · Sursă principală:{' '}
                {report.primarySourceUsed ?? '—'} · Din lottoland: {report.addedFromLottoland ?? 0} · Din
                euro-jackpot.net: {report.addedFromEuroJackpotNet ?? 0} · Deja existente:{' '}
                {report.skippedExistingCount ?? 0} · Unice verificate: {report.totalFetchedUnique ?? 0}
              </p>
            ) : (
              <p className="text-sm text-red-800">{report.error}</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Închide raportul"
          className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {sources.length > 0 && (
        <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3">
          {mainSources.map((src) => (
            <div key={src.id} className="text-xs space-y-0.5">
              <div className="flex items-center gap-1.5 font-medium text-slate-900">
                {src.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                )}
                <span className="truncate">{src.label}</span>
              </div>
              <p className="text-slate-500 font-mono tabular-nums pl-5">
                {src.ok
                  ? `HTTP ${src.httpStatus ?? 200} · ${src.parsedCount} extrageri citite`
                  : src.error || `HTTP ${src.httpStatus ?? '—'}`}
              </p>
            </div>
          ))}
          {archiveSources.length > 0 && (
            <div className="text-xs space-y-0.5">
              <div className="flex items-center gap-1.5 font-medium text-slate-900">
                {archiveFailed.length === 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                )}
                <span className="truncate">
                  {archiveSources.length === 1
                    ? archiveSources[0].label
                    : `euro-jackpot.net (${archiveSources.length} arhive anuale)`}
                </span>
              </div>
              <p className="text-slate-500 font-mono tabular-nums pl-5">
                {archiveSources.length === 1
                  ? archiveSources[0].ok
                    ? `HTTP ${archiveSources[0].httpStatus ?? 200} · ${archiveSources[0].parsedCount} extrageri citite`
                    : archiveSources[0].error || `HTTP ${archiveSources[0].httpStatus ?? '—'}`
                  : `${archiveOkCount}/${archiveSources.length} ani OK · ${archiveSources.reduce((acc, s) => acc + s.parsedCount, 0)} extrageri citite`}
              </p>
            </div>
          )}
        </div>
      )}

      {archiveFailed.length > 0 && archiveSources.length > 1 && (
        <div className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 font-mono">
          Arhive cu erori: {archiveFailed.map((s) => `${s.year ?? s.label} (${s.error ?? s.httpStatus})`).join(', ')}
        </div>
      )}

      {report.ok && yearStats.length > 1 && (
        <div className="mt-4 pt-3 border-t border-slate-100">
          <p className="text-xs font-medium text-slate-500 mb-2">Situație pe ani</p>
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-2">
            {yearStats.map((ys) => (
              <div
                key={ys.year}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono tabular-nums ${
                  !ys.archiveOk
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : ys.addedCount > 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                <div className="font-semibold">{ys.year}</div>
                <div className="text-[11px]">
                  {ys.addedCount > 0 ? `+${ys.addedCount} noi` : `${ys.fetchedCount} OK`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {report.ok && report.addedDraws && report.addedDraws.length > 0 && (
        <div className="mt-4 pt-3 border-t border-slate-100">
          <p className="text-xs font-medium text-slate-500 mb-2">
            Cele mai recente extrageri adăugate
            {report.addedCount && report.addedCount > report.addedDraws.length
              ? ` (primele ${report.addedDraws.length} din ${report.addedCount})`
              : ''}
          </p>
          <div className="space-y-2">
            {report.addedDraws.slice(0, 5).map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-4 flex-wrap text-xs">
                <div className="flex items-center gap-2 font-mono tabular-nums text-slate-700">
                  <span className="font-semibold text-slate-900">{d.date}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-500">{d.sourceName}</span>
                </div>
                <DrawBalls mainNumbers={d.mainNumbers} euroNumbers={d.euroNumbers} size="sm" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
