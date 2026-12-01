import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatUsd } from '@/lib/math';
import { SlippagePopover } from '@/components/trading/order-panel/SlippagePopover';
import type { CloseOrderMode } from '@/components/trading/order-panel/useOrderPanelState';
import type { AssetConfig, MarketSymbol, TraderPosition } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface CloseFormProps {
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  assetCfg: AssetConfig;
  closeMode: CloseOrderMode;
  onChangeCloseMode: (mode: CloseOrderMode) => void;
  activePosition: TraderPosition | null;
  freeCloseShares: number;
  closeSharesInput: string;
  onChangeCloseShares: (val: string) => void;
  limitPriceInput: string;
  onChangeLimitPrice: (val: string) => void;
  markPrice: number;
  expiryHours: number;
  onChangeExpiryHours: (hours: number) => void;
  usePendingClose: boolean;
  onChangeUsePendingClose: (val: boolean) => void;
  slippageBps: number;
  onChangeSlippageBps: (bps: number) => void;
  closePreview: { estValue: number; estFee: number; estPnl: number };
}

const CLOSE_MODES: ReadonlyArray<readonly [CloseOrderMode, string]> = [
  ['MARKET', 'Market'],
  ['LIMIT', 'Limit'],
  ['STOP_LOSS', 'SL'],
  ['TAKE_PROFIT', 'TP'],
];

const PCT_SHORTCUTS = [25, 50, 75, 100] as const;

export const CloseForm: React.FC<CloseFormProps> = ({
  symbol,
  direction,
  assetCfg,
  closeMode,
  onChangeCloseMode,
  activePosition,
  freeCloseShares,
  closeSharesInput,
  onChangeCloseShares,
  limitPriceInput,
  onChangeLimitPrice,
  markPrice,
  expiryHours,
  onChangeExpiryHours,
  usePendingClose,
  onChangeUsePendingClose,
  slippageBps,
  onChangeSlippageBps,
  closePreview,
}) => {
  const { t } = useTranslation();

  const currentPct =
    freeCloseShares > 0
      ? Math.min(100, Math.max(0, Math.round(((Number(closeSharesInput) || 0) / freeCloseShares) * 100)))
      : 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Inline Market · Limit · SL · TP quiet text toggles + Slippage gear */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[12px]">
          {CLOSE_MODES.map(([mode, label], idx) => (
            <React.Fragment key={mode}>
              {idx > 0 && <span className="text-[var(--text-tertiary)]">·</span>}
              <button
                type="button"
                onClick={() => onChangeCloseMode(mode)}
                className={cn(
                  'transition-colors',
                  closeMode === mode
                    ? 'font-semibold text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {label}
              </button>
            </React.Fragment>
          ))}
        </div>

        <SlippagePopover slippageBps={slippageBps} onChange={onChangeSlippageBps} />
      </div>

      {/* Position Selector Row (logo, direction, size) */}
      <div className="flex h-9 items-center justify-between rounded-[8px] bg-[var(--surface-2)] px-2.5 text-[12px]">
        <div className="flex items-center gap-2">
          <img src={assetCfg.logoPath} alt={symbol} className="h-4 w-4 rounded-[3px]" />
          <span className="font-medium text-[var(--text-primary)]">{symbol}</span>
          <span
            className={cn(
              'text-[11px] font-semibold',
              direction === 'LONG' ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
            )}
          >
            {direction}
          </span>
        </div>
        <span className="tabular-nums text-[var(--text-secondary)]">
          {activePosition ? `${formatNumber(freeCloseShares, 4)} sh` : '0.0000 sh'}
        </span>
      </div>

      {/* % Slider + 25/50/75/100 shortcuts */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <label htmlFor="close-qty-input" className="text-[var(--text-tertiary)]">
            {t('trade.quantityToClose')} ({symbol})
          </label>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">{currentPct}%</span>
        </div>

        <div className="flex h-9 items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-2)] px-2.5">
          <input
            id="close-qty-input"
            aria-label={t('trade.quantityToClose')}
            type="number"
            min={0}
            step="0.5"
            value={closeSharesInput}
            onChange={(e) => onChangeCloseShares(e.target.value)}
            placeholder="0.00"
            className="w-full min-w-0 bg-transparent text-[15px] font-semibold text-[var(--text-primary)] tabular-nums focus:outline-none"
          />
          <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">{symbol}</span>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          step={5}
          disabled={!activePosition}
          value={currentPct}
          onChange={(e) => {
            const pct = Number(e.target.value);
            onChangeCloseShares(((freeCloseShares * pct) / 100).toFixed(4));
          }}
          className="brokex-slider block w-full disabled:opacity-40"
        />

        <div className="flex items-center justify-end gap-3 text-[11px]">
          {PCT_SHORTCUTS.map((pct) => (
            <button
              key={pct}
              type="button"
              disabled={!activePosition}
              onClick={() => onChangeCloseShares(((freeCloseShares * pct) / 100).toFixed(4))}
              className="tabular-nums font-medium text-[var(--text-tertiary)] transition-colors hover:text-[var(--accent)] disabled:opacity-40"
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>

      {/* Trigger price & expiry when Limit / SL / TP */}
      {closeMode !== 'MARKET' && (
        <div className="space-y-1.5 border-t border-[var(--separator)] pt-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <label htmlFor="trigger-price-input" className="text-[var(--text-tertiary)]">
              {t('trade.triggerPrice')}
            </label>
            <button
              type="button"
              onClick={() => onChangeLimitPrice(markPrice.toFixed(2))}
              className="tabular-nums font-medium text-[var(--accent)] hover:underline"
            >
              Mark {formatUsd(markPrice)}
            </button>
          </div>
          <div className="flex h-9 items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-2)] px-2.5">
            <input
              id="trigger-price-input"
              type="number"
              min={0}
              step="0.05"
              value={limitPriceInput}
              onChange={(e) => onChangeLimitPrice(e.target.value)}
              className="w-full bg-transparent tabular-nums text-[13px] font-medium text-[var(--text-primary)] focus:outline-none"
            />
            <span className="text-[11px] text-[var(--text-tertiary)]">USD</span>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[var(--text-tertiary)]">{t('trade.expiry')}</span>
            <select
              value={expiryHours}
              onChange={(e) => onChangeExpiryHours(Number(e.target.value))}
              className="rounded-[6px] bg-[var(--surface-2)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none"
            >
              <option value={24}>24 Hours</option>
              <option value={168}>7 Days</option>
              <option value={720}>30 Days</option>
              <option value={0}>Good Til Cancelled</option>
            </select>
          </div>
        </div>
      )}

      {/* Irrevocable Pending Long Close option + inline notice (no cancel button) */}
      {closeMode === 'MARKET' && direction === 'LONG' && activePosition && (
        <div className="space-y-1.5 border-t border-[var(--separator)] pt-2.5">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={usePendingClose}
              onChange={(e) => onChangeUsePendingClose(e.target.checked)}
              className="h-3.5 w-3.5 rounded-[4px] accent-[var(--accent)]"
            />
            <span>{t('trade.pendingCloseToggle')}</span>
          </label>
          {usePendingClose && (
            <p className="text-[11px] text-[var(--warning)]">{t('trade.pendingCloseNotice')}</p>
          )}
        </div>
      )}

      {/* Close Summary (22px rows) */}
      <div className="space-y-1 border-t border-[var(--separator)] pt-2.5 text-[12px]">
        <div className="flex h-[22px] items-center justify-between">
          <span className="text-[var(--text-secondary)]">{t('trade.youReceive')}</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {formatUsd(closePreview.estValue)}
          </span>
        </div>
        <div className="flex h-[22px] items-center justify-between">
          <span className="text-[var(--text-secondary)]">{t('trade.estimatedFees')}</span>
          <span className="tabular-nums text-[var(--text-primary)]">
            {formatUsd(closePreview.estFee)}
          </span>
        </div>
        <div className="flex h-[22px] items-center justify-between">
          <span className="text-[var(--text-secondary)]">{t('trade.estimatedPnl')}</span>
          <span
            className={cn(
              'tabular-nums font-semibold',
              closePreview.estPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
            )}
          >
            {closePreview.estPnl >= 0 ? '+' : ''}
            {formatUsd(closePreview.estPnl)}
          </span>
        </div>
      </div>
    </div>
  );
};
