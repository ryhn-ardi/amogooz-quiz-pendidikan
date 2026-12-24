import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ActiveQuizRequest } from '../game/types';

interface QuizModalProps {
  request: ActiveQuizRequest;
  onSubmitAnswer: (selectedIndex: number) => void;
  onCancel: () => void;
  result?: { correct: boolean; message: string } | null;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

export const QuizModal: React.FC<QuizModalProps> = ({
  request,
  onSubmitAnswer,
  onCancel,
  result,
}) => {
  const [selected, setSelected] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleChoose = (idx: number) => {
    if (submitted || result) return;
    setSelected(idx);
    setSubmitted(true);
    onSubmitAnswer(idx);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#131C31] border border-slate-700 rounded-2xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <div className="text-xs text-amber-400 font-medium">
              {request.stationLabel} · {request.question.subject}
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-white mt-1 leading-snug">
              {request.question.prompt}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="min-w-[44px] min-h-[44px] shrink-0 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 cursor-pointer"
            aria-label="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-2.5">
          {request.question.options.map((opt, idx) => {
            const isPicked = selected === idx;
            let cls = 'bg-slate-900 border-slate-700 hover:border-amber-400 text-slate-100';
            if (isPicked && result) {
              cls = result.correct
                ? 'bg-emerald-950/70 border-emerald-400 text-emerald-100'
                : 'bg-red-950/70 border-red-400 text-red-100';
            } else if (isPicked) {
              cls = 'bg-amber-950/50 border-amber-400 text-amber-100';
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={submitted}
                onClick={() => handleChoose(idx)}
                className={`w-full min-h-[52px] px-4 py-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer disabled:cursor-default ${cls}`}
              >
                <span className="w-7 h-7 rounded-md bg-slate-800 text-xs font-mono font-bold flex items-center justify-center shrink-0">
                  {LETTERS[idx] ?? idx + 1}
                </span>
                <span className="text-sm sm:text-base font-medium">{opt}</span>
              </button>
            );
          })}
        </div>

        {result && (
          <div
            className={`mt-5 rounded-xl px-4 py-3 text-sm font-medium border ${
              result.correct
                ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
                : 'bg-red-950/60 border-red-700 text-red-200'
            }`}
          >
            {result.message}
          </div>
        )}

        {result && (
          <button
            type="button"
            onClick={onCancel}
            className="mt-4 w-full min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
          >
            Lanjutkan Bermain
          </button>
        )}
      </div>
    </div>
  );
};
