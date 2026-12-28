import { useEffect, useState, type FormEvent } from 'react';
import { X, AlertCircle } from 'lucide-react';
import {
  isoDateToDisplay,
  validateDrawPayload,
  type EurojackpotDrawInput,
  type EurojackpotDrawRecord,
} from '../lib/drawValidation';
import { DrawBalls } from './DrawBalls';

interface DrawFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialDraw?: EurojackpotDrawRecord | null;
  onClose: () => void;
  onSubmit: (payload: EurojackpotDrawInput) => Promise<void>;
}

export function DrawFormModal({ open, mode, initialDraw, onClose, onSubmit }: DrawFormModalProps) {
  const [isoDate, setIsoDate] = useState('');
  const [mainInputs, setMainInputs] = useState<string[]>(['', '', '', '', '']);
  const [euroInputs, setEuroInputs] = useState<string[]>(['', '']);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (mode === 'edit' && initialDraw) {
      setIsoDate(initialDraw.id);
      setMainInputs(initialDraw.mainNumbers.map(String));
      setEuroInputs(initialDraw.euroNumbers.map(String));
    } else {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      setIsoDate(`${y}-${m}-${d}`);
      setMainInputs(['', '', '', '', '']);
      setEuroInputs(['', '']);
    }
  }, [open, mode, initialDraw]);

  if (!open) return null;

  const displayDate = isoDateToDisplay(isoDate);
  const previewCheck =
    displayDate !== null
      ? validateDrawPayload({
          year: Number(isoDate.slice(0, 4)),
          date: displayDate,
          mainNumbers: mainInputs.map((v) => v.trim()),
          euroNumbers: euroInputs.map((v) => v.trim()),
        })
      : { valid: false };

  const handleMainChange = (index: number, value: string) => {
    const cleaned = value.replace(/[^0-9]/g, '').slice(0, 2);
    setMainInputs((prev) => prev.map((item, i) => (i === index ? cleaned : item)));
    if (error) setError(null);
  };

  const handleEuroChange = (index: number, value: string) => {
    const cleaned = value.replace(/[^0-9]/g, '').slice(0, 2);
    setEuroInputs((prev) => prev.map((item, i) => (i === index ? cleaned : item)));
    if (error) setError(null);
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!displayDate) {
      setError('Selectează o dată calendaristică validă.');
      return;
    }

    const parsedYear = Number(isoDate.slice(0, 4));
    const check = validateDrawPayload({
      year: parsedYear,
      date: displayDate,
      mainNumbers: mainInputs,
      euroNumbers: euroInputs,
    });

    if (!check.valid || !check.normalized) {
      setError(check.error || 'Datele introduse nu respectă regulile Eurojackpot.');
      return;
    }

    setSaving(true);
    try {
      await onSubmit({
        year: check.normalized.year,
        date: check.normalized.date,
        mainNumbers: check.normalized.mainNumbers,
        euroNumbers: check.normalized.euroNumbers,
      });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Nu s-a putut salva extragerea.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="draw-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="draw-modal-title" className="text-base font-semibold text-slate-900">
              {mode === 'create' ? 'Adaugă extragere manuală' : `Editează extragerea ${initialDraw?.date ?? ''}`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              5 numere principale unice (1–50) · 2 numere Euro unice (1–12)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide fereastra"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-6 space-y-5">
          <div>
            <label htmlFor="draw-date-input" className="block text-sm font-medium text-slate-700 mb-1.5">
              Data extragerii
            </label>
            <div className="flex items-center gap-3">
              <input
                id="draw-date-input"
                type="date"
                value={isoDate}
                disabled={mode === 'edit'}
                onChange={(e) => {
                  setIsoDate(e.target.value);
                  if (error) setError(null);
                }}
                min="2012-01-01"
                max="2100-12-31"
                required
                className="flex-1 px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
              />
              {displayDate && (
                <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                  {displayDate}
                </span>
              )}
            </div>
            {mode === 'edit' && (
              <p className="text-xs text-slate-500 mt-1">
                Data identifică unic documentul Firestore și nu poate fi modificată.
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Numere principale (1–50)
            </label>
            <div className="grid grid-cols-5 gap-2.5">
              {mainInputs.map((val, idx) => (
                <input
                  key={`main-${idx}`}
                  type="text"
                  inputMode="numeric"
                  aria-label={`Număr principal ${idx + 1}`}
                  placeholder={`${idx + 1}`}
                  value={val}
                  onChange={(e) => handleMainChange(idx, e.target.value)}
                  required
                  className="w-full h-11 text-center font-mono text-sm font-semibold tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Numere Euro (1–12)
            </label>
            <div className="grid grid-cols-2 gap-2.5 max-w-[200px]">
              {euroInputs.map((val, idx) => (
                <input
                  key={`euro-${idx}`}
                  type="text"
                  inputMode="numeric"
                  aria-label={`Număr Euro ${idx + 1}`}
                  placeholder={`E${idx + 1}`}
                  value={val}
                  onChange={(e) => handleEuroChange(idx, e.target.value)}
                  required
                  className="w-full h-11 text-center font-mono text-sm font-semibold tabular-nums border border-amber-300 bg-amber-50/40 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
                />
              ))}
            </div>
          </div>

          {previewCheck.valid && previewCheck.normalized && (
            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-4 flex-wrap">
              <span className="text-xs font-medium text-slate-500">Previzualizare sortată</span>
              <DrawBalls
                mainNumbers={previewCheck.normalized.mainNumbers}
                euroNumbers={previewCheck.normalized.euroNumbers}
                size="sm"
              />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Anulează
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving ? 'Se salvează...' : mode === 'create' ? 'Salvează extragerea' : 'Actualizează'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
