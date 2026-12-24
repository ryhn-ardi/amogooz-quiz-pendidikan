import React, { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import rtdbRules from '../../database.rules.json';

interface FirebaseGuideModalProps {
  onClose: () => void;
}

export const FirebaseGuideModal: React.FC<FirebaseGuideModalProps> = ({ onClose }) => {
  const [copied, setCopied] = useState(false);

  const handleCopyRules = () => {
    navigator.clipboard
      ?.writeText(JSON.stringify(rtdbRules, null, 2))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] bg-[#131C31] border border-slate-700 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Panduan Setup Firebase Realtime Database</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-300 leading-relaxed">
          <p className="text-slate-200">
            Saat belum diisi <code className="font-mono text-amber-300">VITE_FIREBASE_*</code>,
            game otomatis berjalan dalam <strong>Mode Lokal (Offline / Multi-Tab)</strong> memakai
            BroadcastChannel agar langsung bisa dimainkan. Untuk dipakai satu kelas secara online:
          </p>

          <ol className="list-decimal list-inside space-y-3">
            <li>
              Buat project baru di <strong>Firebase Console</strong>.
            </li>
            <li>
              Buka <strong>Build &gt; Realtime Database</strong> (BUKAN Firestore) lalu pilih region{' '}
              <strong className="text-amber-300 font-mono">asia-southeast1 (Singapura)</strong>{' '}
              agar ping di Indonesia rendah.
            </li>
            <li>
              Salin Security Rules di bawah ke tab <strong>Rules</strong> di Realtime Database lalu
              klik <strong>Publish</strong>.
            </li>
            <li>
              Buka <strong>Build &gt; Authentication &gt; Sign-in method</strong> lalu aktifkan{' '}
              <strong>Email/Password</strong> dan <strong>Anonymous</strong>.
            </li>
            <li>
              Di tab <strong>Users</strong>, buat user admin secara manual:{' '}
              <code className="font-mono text-emerald-300">admin@quizsurvivor.app</code> dengan
              password pilihan Anda (jangan menulis password di kode client).
            </li>
            <li>
              Salin nilai <code className="font-mono">firebaseConfig</code> ke variabel environment{' '}
              <code className="font-mono text-amber-300">VITE_FIREBASE_*</code> (lihat{' '}
              <code className="font-mono">.env.example</code> dan{' '}
              <code className="font-mono">FIREBASE_SETUP_ID.md</code>).
            </li>
          </ol>

          <div className="pt-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-300">database.rules.json</span>
              <button
                type="button"
                onClick={handleCopyRules}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Disalin' : 'Salin Rules'}
              </button>
            </div>
            <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56">
              {JSON.stringify(rtdbRules, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
