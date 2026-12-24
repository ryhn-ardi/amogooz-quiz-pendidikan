import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { ParsedWordQuestion } from '../host/wordQuizParser';

interface WordImportModalProps {
  fileName: string;
  slotId: string;
  initialQuestions: ParsedWordQuestion[];
  warnings: string[];
  onConfirm: (questions: ParsedWordQuestion[], mode: 'append' | 'overwrite') => Promise<void>;
  onClose: () => void;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

export const WordImportModal: React.FC<WordImportModalProps> = ({
  fileName,
  slotId,
  initialQuestions,
  warnings,
  onConfirm,
  onClose,
}) => {
  const [items, setItems] = useState<ParsedWordQuestion[]>(initialQuestions);
  const [mode, setMode] = useState<'append' | 'overwrite'>('append');
  const [saving, setSaving] = useState(false);

  const handleSetCorrect = (tempId: string, correctIndex: number) => {
    setItems((prev) =>
      prev.map((q) => (q.tempId === tempId ? { ...q, correctIndex, warning: undefined } : q))
    );
  };

  const handleRemove = (tempId: string) => {
    setItems((prev) => prev.filter((q) => q.tempId !== tempId));
  };

  const handleSave = async () => {
    if (items.length === 0) return;
    setSaving(true);
    try {
      await onConfirm(items, mode);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[88vh] bg-[#131C31] border border-slate-700 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-white">Pratinjau Impor Soal Word</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {fileName} · {items.length} soal siap masuk ke <strong className="font-mono text-amber-300">{slotId}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 cursor-pointer"
            aria-label="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4 flex-1">
          {warnings.length > 0 && (
            <div className="bg-amber-950/40 border border-amber-700/60 rounded-xl p-3.5 text-xs text-amber-200 space-y-1">
              <div className="font-semibold">Catatan pembacaan file:</div>
              {warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              Tidak ada soal valid yang tersisa untuk diimpor.
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((q, idx) => (
                <div
                  key={q.tempId}
                  className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-xs text-amber-400 font-medium">
                        Soal {idx + 1} · {q.subject}
                      </span>
                      <p className="text-sm font-semibold text-white mt-0.5">{q.prompt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove(q.tempId)}
                      className="p-2 rounded-lg hover:bg-red-950 text-slate-400 hover:text-red-300 cursor-pointer shrink-0"
                      aria-label="Hapus soal ini"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, oi) => {
                      const active = q.correctIndex === oi;
                      return (
                        <button
                          key={oi}
                          type="button"
                          onClick={() => handleSetCorrect(q.tempId, oi)}
                          className={`text-left px-3 py-2 rounded-lg border text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-950/70 border-emerald-500 text-emerald-100 font-semibold'
                              : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <span className="font-mono font-bold">{LETTERS[oi] ?? oi + 1}.</span>
                          <span className="truncate">{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  {q.warning && (
                    <div className="text-[11px] text-amber-300">{q.warning}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-800 bg-[#0F172A] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 text-xs text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="importMode"
                checked={mode === 'append'}
                onChange={() => setMode('append')}
                className="accent-amber-500"
              />
              Tambahkan ke {slotId}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="importMode"
                checked={mode === 'overwrite'}
                onChange={() => setMode('overwrite')}
                className="accent-red-500"
              />
              Ganti seluruh isi {slotId}
            </label>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={saving || items.length === 0}
              onClick={handleSave}
              className="min-h-[42px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : `Simpan ${items.length} Soal`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
