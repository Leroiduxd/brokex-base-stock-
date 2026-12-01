import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SLIPPAGE_PRESETS } from '@/components/trading/order-panel/useOrderPanelState';
import { cn } from '@/lib/cn';

interface SlippagePopoverProps {
  slippageBps: number;
  onChange: (bps: number) => void;
}

export const SlippagePopover: React.FC<SlippagePopoverProps> = ({ slippageBps, onChange }) => {
  const { t } = useTranslation();
  const [customInput, setCustomInput] = useState<string>('');

  const handleCustomChange = (val: string) => {
    setCustomInput(val);
    const num = Number(val);
    if (!Number.isNaN(num) && num > 0 && num <= 10) {
      onChange(Math.round(num * 100));
    }
  };

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={t('trade.slippage')}
          title={`${t('trade.slippage')}: ${(slippageBps / 100).toFixed(1)}%`}
          className="flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text-tertiary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
        >
          <span className="tabular-nums">{(slippageBps / 100).toFixed(1)}%</span>
          <Settings2 className="h-3.5 w-3.5" />
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="animate-modal-rise z-50 w-[236px] rounded-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-3"
        >
          <div className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {t('trade.slippage')}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {SLIPPAGE_PRESETS.map((bps) => (
              <button
                key={bps}
                type="button"
                onClick={() => {
                  onChange(bps);
                  setCustomInput('');
                }}
                className={cn(
                  'rounded-[8px] py-1.5 tabular-nums text-[12px] font-medium transition-colors duration-200',
                  slippageBps === bps && customInput === ''
                    ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                    : 'bg-[var(--surface-1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {(bps / 100).toFixed(1)}%
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--separator)] bg-[var(--surface-1)] px-2.5 py-1.5">
            <span className="text-[11px] text-[var(--text-tertiary)]">{t('trade.custom')}</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={customInput}
                onChange={(e) => handleCustomChange(e.target.value)}
                placeholder={(slippageBps / 100).toFixed(1)}
                className="w-12 bg-transparent text-right tabular-nums text-[12px] font-medium text-[var(--text-primary)] focus:outline-none"
              />
              <span className="text-[11px] text-[var(--text-tertiary)]">%</span>
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
