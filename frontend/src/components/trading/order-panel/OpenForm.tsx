import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatUsd, type OpenOrderPreview } from '@/lib/math';
import { AmountField } from '@/components/trading/order-panel/AmountField';
import { LeverageControl } from '@/components/trading/order-panel/LeverageControl';
import { OrderSummary } from '@/components/trading/order-panel/OrderSummary';
import { SlippagePopover } from '@/components/trading/order-panel/SlippagePopover';
import type { OpenOrderMode } from '@/components/trading/order-panel/useOrderPanelState';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OpenFormProps {
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  openMode: OpenOrderMode;
  onChangeOpenMode: (mode: OpenOrderMode) => void;
  collateralInput: string;
  onChangeCollateral: (val: string) => void;
  availableUsdc: number;
  limitPriceInput: string;
  onChangeLimitPrice: (val: string) => void;
  markPrice: number;
  expiryHours: number;
  onChangeExpiryHours: (hours: number) => void;
  leverageX: number;
  minLevX: number;
  maxLevX: number;
  onChangeLeverage: (val: number) => void;
  slippageBps: number;
  onChangeSlippageBps: (bps: number) => void;
  openPreview: OpenOrderPreview;
  liquidationDistancePct: number | null;
  borrowAprPct: number;
}

export const OpenForm: React.FC<OpenFormProps> = ({
  symbol,
  direction,
  openMode,
  onChangeOpenMode,
  collateralInput,
  onChangeCollateral,
  availableUsdc,
  limitPriceInput,
  onChangeLimitPrice,
  markPrice,
  expiryHours,
  onChangeExpiryHours,
  leverageX,
  minLevX,
  maxLevX,
  onChangeLeverage,
  slippageBps,
  onChangeSlippageBps,
  openPreview,
  liquidationDistancePct,
  borrowAprPct,
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      {/* Inline Market · Limit quiet text toggles + Slippage gear */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px]">
          <button
            type="button"
            onClick={() => onChangeOpenMode('MARKET')}
            className={cn(
              'transition-colors duration-200',
              openMode === 'MARKET'
                ? 'font-semibold text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {t('trade.market')}
          </button>
          <span className="text-[var(--text-tertiary)]">·</span>
          <button
            type="button"
            onClick={() => onChangeOpenMode('LIMIT')}
            className={cn(
              'transition-colors duration-200',
              openMode === 'LIMIT'
                ? 'font-semibold text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {t('trade.limit')}
          </button>
        </div>

        <SlippagePopover slippageBps={slippageBps} onChange={onChangeSlippageBps} />
      </div>

      {/* Hero Pay Field */}
      <AmountField
        value={collateralInput}
        onChange={onChangeCollateral}
        availableUsdc={availableUsdc}
      />

      {/* Trigger / Limit Price when Limit selected */}
      {openMode === 'LIMIT' && (
        <div className="space-y-2 border-t border-[var(--separator)] pt-3.5">
          <div className="flex items-center justify-between text-[12px]">
            <label htmlFor="limit-price-input" className="text-[var(--text-secondary)]">
              {t('trade.limitPrice')}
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
              id="limit-price-input"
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

      {/* Leverage Control */}
      <LeverageControl
        value={leverageX}
        min={minLevX}
        max={maxLevX}
        onChange={onChangeLeverage}
      />

      {/* Key Outputs & Liquidation Distance */}
      <OrderSummary
        symbol={symbol}
        direction={direction}
        preview={openPreview}
        liquidationDistancePct={liquidationDistancePct}
        borrowAprPct={borrowAprPct}
      />
    </div>
  );
};
