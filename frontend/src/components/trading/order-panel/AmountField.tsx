import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '@/lib/math';

interface AmountFieldProps {
  value: string;
  onChange: (value: string) => void;
  availableUsdc: number;
}

const SHORTCUT_PCTS = [25, 50, 75, 100] as const;

export const AmountField: React.FC<AmountFieldProps> = ({ value, onChange, availableUsdc }) => {
  const { t } = useTranslation();

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <label htmlFor="collateral-input" className="text-[var(--text-tertiary)]">
          {t('trade.collateral')}
        </label>
        <span className="tabular-nums text-[var(--text-tertiary)]">
          {t('trade.available')} {formatNumber(availableUsdc, 2)}
        </span>
      </div>

      {/* Max 1 bordered container in Order Panel: this input on focus */}
      <div className="flex h-10 items-center justify-between gap-2 rounded-[10px] border border-transparent bg-[var(--surface-2)] px-3 transition-colors focus-within:border-[var(--accent)]">
        <input
          id="collateral-input"
          aria-label={t('trade.collateral')}
          type="number"
          min={0}
          step="100"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0"
          className="w-full min-w-0 bg-transparent text-[16px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] tabular-nums focus:outline-none"
        />

        <div className="flex shrink-0 items-center gap-1">
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[var(--accent)]"
            fill="none"
          >
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.75" />
            <path
              d="M12 6.5v11M14.75 9.25c0-1.1-1.23-1.75-2.75-1.75s-2.75.65-2.75 1.75c0 2.5 5.5 1.75 5.5 4.5 0 1.1-1.23 1.75-2.75 1.75s-2.75-.65-2.75-1.75"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">USDC</span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-3 pt-0.5 text-[11px]">
        {SHORTCUT_PCTS.map((pct) => (
          <button
            key={pct}
            type="button"
            onClick={() => onChange(Math.floor((availableUsdc * pct) / 100).toString())}
            className="tabular-nums font-medium text-[var(--text-tertiary)] transition-colors hover:text-[var(--accent)]"
          >
            {pct === 100 ? t('trade.max') : `${pct}%`}
          </button>
        ))}
      </div>
    </div>
  );
};
