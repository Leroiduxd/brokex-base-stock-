import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatUsd } from '@/lib/math';

interface AmountFieldProps {
  value: string;
  onChange: (value: string) => void;
  availableUsdc: number;
}

const SHORTCUT_PCTS = [25, 50, 75, 100] as const;

export const AmountField: React.FC<AmountFieldProps> = ({ value, onChange, availableUsdc }) => {
  const { t } = useTranslation();

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <input
          id="collateral-input"
          aria-label={t('trade.collateral')}
          type="number"
          min={0}
          step="100"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0"
          className="w-full min-w-0 bg-transparent text-[28px] font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)] tabular-nums focus:outline-none"
        />

        <div className="flex shrink-0 items-center gap-1.5">
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="h-5 w-5 shrink-0 text-[var(--accent)]"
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
          <span className="text-[15px] font-medium tracking-[-0.01em] text-[var(--text-secondary)]">
            USDC
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="tabular-nums text-[var(--text-tertiary)]">
          {t('trade.available')} {formatUsd(availableUsdc)}
        </span>

        <div className="flex items-center gap-3">
          {SHORTCUT_PCTS.map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => onChange(Math.floor((availableUsdc * pct) / 100).toString())}
              className="tabular-nums font-medium text-[var(--text-secondary)] transition-colors duration-200 hover:text-[var(--accent)]"
            >
              {pct === 100 ? t('trade.max') : `${pct}%`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
