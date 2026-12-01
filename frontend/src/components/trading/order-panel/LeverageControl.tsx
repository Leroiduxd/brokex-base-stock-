import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';

interface LeverageControlProps {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

export const LeverageControl: React.FC<LeverageControlProps> = ({ value, min, max, onChange }) => {
  const { t } = useTranslation();

  const ticks = useMemo(() => {
    const span = max - min;
    if (span <= 0.05) return [Number(min.toFixed(2))];
    const count = 4;
    const raw: number[] = [];
    for (let i = 0; i <= count; i++) {
      raw.push(Number((min + (span * i) / count).toFixed(2)));
    }
    return Array.from(new Set(raw));
  }, [min, max]);

  const handleSliderChange = (rawVal: number) => {
    const nearest = ticks.find((tick) => Math.abs(tick - rawVal) <= 0.04);
    onChange(nearest !== undefined ? nearest : Number(rawVal.toFixed(2)));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <label htmlFor="leverage-slider" className="text-[11px] font-medium text-[var(--text-tertiary)]">
          {t('trade.leverage')}
        </label>
        <span className="tabular-nums text-[13px] font-semibold text-[var(--text-primary)]">
          {value.toFixed(2)}x
        </span>
      </div>

      <input
        id="leverage-slider"
        type="range"
        min={min}
        max={max}
        step={0.05}
        value={value}
        onChange={(e) => handleSliderChange(Number(e.target.value))}
        aria-valuetext={`${value.toFixed(2)}x`}
        className="brokex-slider block w-full"
      />

      <div className="flex items-center justify-between">
        {ticks.map((tick) => {
          const isNear = Math.abs(value - tick) < 0.03;
          return (
            <button
              key={tick}
              type="button"
              onClick={() => onChange(tick)}
              className={cn(
                'tabular-nums text-[10px] transition-colors',
                isNear
                  ? 'font-semibold text-[var(--text-primary)]'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]',
              )}
            >
              {tick % 1 === 0 ? `${tick.toFixed(0)}x` : `${tick}x`}
            </button>
          );
        })}
      </div>
    </div>
  );
};
