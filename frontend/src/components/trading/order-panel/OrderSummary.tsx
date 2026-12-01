import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatUsd, type OpenOrderPreview } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OrderSummaryProps {
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  preview: OpenOrderPreview;
  liquidationDistancePct: number | null;
  borrowAprPct: number;
}

export const OrderSummary: React.FC<OrderSummaryProps> = ({
  symbol,
  direction,
  preview,
  liquidationDistancePct,
  borrowAprPct,
}) => {
  const { t } = useTranslation();

  const absDist = liquidationDistancePct !== null ? Math.abs(liquidationDistancePct) : null;
  const barFillPct = absDist !== null ? Math.min(100, Math.max(4, absDist)) : 0;
  const isDanger = absDist !== null && absDist < 10;
  const isWarning = absDist !== null && absDist >= 10 && absDist <= 25;

  return (
    <div className="space-y-3.5 border-t border-[var(--separator)] pt-4">
      {/* Two-column key outputs */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="text-[12px] text-[var(--text-tertiary)]">{t('trade.positionSizeLabel')}</div>
          <div className="mt-0.5 tabular-nums text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {formatUsd(preview.grossNotionalUsdc)}
          </div>
          <div className="mt-0.5 tabular-nums text-[12px] text-[var(--text-secondary)]">
            {formatNumber(preview.estimatedShares, 2)} {symbol}
          </div>
        </div>

        <div className="text-right">
          <div className="text-[12px] text-[var(--text-tertiary)]">{t('trade.liqPriceLabel')}</div>
          <div className="mt-0.5 tabular-nums text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {preview.estimatedLiqPrice > 0 ? formatUsd(preview.estimatedLiqPrice) : '—'}
          </div>
          <div
            className={cn(
              'mt-0.5 tabular-nums text-[12px]',
              isDanger
                ? 'text-[var(--negative)]'
                : isWarning
                  ? 'text-[var(--warning)]'
                  : 'text-[var(--text-secondary)]',
            )}
          >
            {liquidationDistancePct !== null
              ? `${liquidationDistancePct >= 0 ? '+' : ''}${liquidationDistancePct.toFixed(1)}%`
              : '—'}
          </div>
        </div>
      </div>

      {/* 4px Liquidation-distance bar */}
      <div className="space-y-1.5">
        <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-250',
              isDanger
                ? 'bg-[var(--negative)]'
                : isWarning
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--text-secondary)]',
            )}
            style={{
              width: `${barFillPct}%`,
              transitionTimingFunction: 'var(--ease-apple)',
            }}
          />
        </div>

        {isDanger && (
          <p className="text-[12px] font-medium text-[var(--negative)]">
            {t('trade.liqWarningClose')}
          </p>
        )}
      </div>

      {/* Quiet secondary breakdown */}
      <div className="space-y-1.5 border-t border-[var(--separator)] pt-3 text-[12px]">
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.estimatedEntryPrice')}</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {formatUsd(preview.estimatedExecPrice)}
          </span>
        </div>

        {direction === 'LONG' && (
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-tertiary)]">{t('trade.borrowFromVault')}</span>
            <span className="tabular-nums text-[var(--text-secondary)]">
              {formatUsd(preview.borrowedUsdc)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.borrowApr')}</span>
          <span className="tabular-nums text-[var(--text-secondary)]">{borrowAprPct.toFixed(2)}%</span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.estimatedFees')}</span>
          <span className="tabular-nums text-[var(--text-secondary)]">
            {formatUsd(preview.openFeeUsdc)}
          </span>
        </div>
      </div>
    </div>
  );
};
