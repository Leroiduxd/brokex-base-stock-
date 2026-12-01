import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatUsd } from '@/lib/math';
import { SlippagePopover } from '@/components/trading/order-panel/SlippagePopover';
import type { CloseOrderMode } from '@/components/trading/order-panel/useOrderPanelState';
import type { MarketSymbol, TraderPosition } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface CloseFormProps {
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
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

  return (
    <div className="flex flex-col gap-5">
      {/* Inline Market · Limit · SL · TP quiet text toggles + Slippage gear */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px]">
          {CLOSE_MODES.map(([mode, label], idx) => (
            <React.Fragment key={mode}>
              {idx > 0 && <span className="text-[var(--text-tertiary)]">·</span>}
              <button
                type="button"
                onClick={() => onChangeCloseMode(mode)}
                className={cn(
                  'transition-colors duration-200',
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

      {/* Hero Quantity Field */}
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <input
            id="close-qty-input"
            aria-label={t('trade.quantityToClose')}
            type="number"
            min={0}
            step="0.5"
            value={closeSharesInput}
            onChange={(e) => onChangeCloseShares(e.target.value)}
            placeholder="0.00"
            className="w-full min-w-0 bg-transparent text-[28px] font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)] tabular-nums focus:outline-none"
          />
          <span className="shrink-0 text-[15px] font-medium text-[var(--text-secondary)]">
            {symbol}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="tabular-nums text-[var(--text-tertiary)]">
            {activePosition
              ? `${t('trade.closableUnreserved')}: ${formatNumber(freeCloseShares, 4)}`
              : t('trade.noOpenPositionForSide', { direction, symbol })}
          </span>

          <div className="flex items-center gap-3">
            {PCT_SHORTCUTS.map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={!activePosition}
                onClick={() => onChangeCloseShares(((freeCloseShares * pct) / 100).toFixed(4))}
                className="tabular-nums font-medium text-[var(--text-secondary)] transition-colors duration-200 hover:text-[var(--accent)] disabled:opacity-40"
              >
                {pct === 100 ? t('trade.max') : `${pct}%`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Trigger price & expiry when Limit / SL / TP */}
      {closeMode !== 'MARKET' && (
        <div className="space-y-2 border-t border-[var(--separator)] pt-3.5">
          <div className="flex items-center justify-between text-[12px]">
            <label htmlFor="trigger-price-input" className="text-[var(--text-secondary)]">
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
          <div className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
            <input
              id="trigger-price-input"
              type="number"
              min={0}
              step="0.05"
              value={limitPriceInput}
              onChange={(e) => onChangeLimitPrice(e.target.value)}
              className="w-full bg-transparent tabular-nums text-[15px] font-medium text-[var(--text-primary)] focus:outline-none"
            />
            <span className="text-[12px] text-[var(--text-tertiary)]">USD</span>
          </div>

          <div className="flex items-center justify-between pt-1 text-[12px]">
            <span className="text-[var(--text-tertiary)]">{t('trade.expiry')}</span>
            <select
              value={expiryHours}
              onChange={(e) => onChangeExpiryHours(Number(e.target.value))}
              className="rounded-[6px] bg-[var(--surface-2)] px-2 py-1 text-[12px] text-[var(--text-primary)] focus:outline-none"
            >
              <option value={24}>24 Hours</option>
              <option value={168}>7 Days</option>
              <option value={720}>30 Days</option>
              <option value={0}>Good Til Cancelled</option>
            </select>
          </div>
        </div>
      )}

      {/* Irrevocable Pending Long Close option */}
      {closeMode === 'MARKET' && direction === 'LONG' && activePosition && (
        <label className="flex cursor-pointer items-center gap-2.5 border-t border-[var(--separator)] pt-3.5 text-[12px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={usePendingClose}
            onChange={(e) => onChangeUsePendingClose(e.target.checked)}
            className="h-4 w-4 rounded-[4px] accent-[var(--accent)]"
          />
          <span>{t('trade.pendingCloseToggle')}</span>
        </label>
      )}

      {/* Close Summary */}
      <div className="space-y-1.5 border-t border-[var(--separator)] pt-4 text-[12px]">
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.estimatedCloseValue')}</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {formatUsd(closePreview.estValue)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.estimatedFees')}</span>
          <span className="tabular-nums text-[var(--text-secondary)]">
            {formatUsd(closePreview.estFee)}
          </span>
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-[var(--text-tertiary)]">{t('trade.estimatedPnl')}</span>
          <span
            className={cn(
              'tabular-nums text-[15px] font-semibold',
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
