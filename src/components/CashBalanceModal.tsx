import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Info, Loader2 } from 'lucide-react';

interface Props {
  currentBalance: number;
  cashSource?: 'snaptrade' | 'manual' | null;
  onSave: (amount: number) => Promise<void>;
  onClose: () => void;
}

export default function CashBalanceModal({ currentBalance, cashSource, onSave, onClose }: Props) {
  const [value, setValue] = useState(currentBalance > 0 ? currentBalance.toFixed(2) : '');
  const [saving, setSaving] = useState(false);

  const amount = parseFloat(value);
  const isValid = !isNaN(amount) && amount >= 0;

  const handleSave = async () => {
    if (!isValid) return;
    setSaving(true);
    await onSave(amount);
    setSaving(false);
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        onClick={saving ? undefined : onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          className="bg-zinc-900 border border-zinc-800 rounded-xl p-8 max-w-sm w-full shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <h3 className="text-xl font-bold mb-1 text-white">Cash Balance</h3>
          <p className={cashSource === 'snaptrade' ? 'text-xs text-zinc-500 mb-4 leading-relaxed' : 'text-xs text-zinc-500 mb-6 leading-relaxed'}>
            Set your current available cash (USD). This is displayed separately and does not affect portfolio performance calculations.
          </p>

          {cashSource === 'snaptrade' && (
            <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-violet-500/20 bg-violet-500/10 px-3 py-2.5 text-xs text-violet-200/90 leading-relaxed">
              <Info className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
              <span>
                Auto-synced from SnapTrade. Manual edits will be overwritten on your next brokerage sync.
              </span>
            </div>
          )}

          <div className="relative mb-6">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 font-bold text-sm select-none">$</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSave()}
              placeholder="0.00"
              autoFocus
              className="w-full pl-8 pr-14 py-3 bg-zinc-800 border border-zinc-700 rounded-xl text-white text-sm font-mono tabular-nums focus:outline-none focus:border-zinc-500 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-zinc-700/70 text-[10px] font-bold tracking-widest text-zinc-400 select-none">
              USD
            </span>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-3 rounded-xl font-bold bg-zinc-800 text-zinc-300 hover:bg-zinc-700 transition-colors disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={!isValid || saving}
              className="flex-1 py-3 rounded-xl font-bold bg-white text-zinc-900 hover:bg-zinc-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
