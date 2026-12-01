import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatPct, formatUsd, type OpenOrderPreview } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OrderSummaryProps {
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  preview: OpenOrderPreview;
  liquidationDistancePct: number | null;
  borrowAprPct: number;
  slippageBps: number;
}

export const OrderSummary: React.FC<OrderSummaryProps> = ({
  symbol,
  direction,
  preview,
  liquidationDistancePct,
  borrowAprPct,
  slippageBps,
}) => {
  const { t } = useTranslation();

  const absDist = liquidationDistancePct !== null ? Math.abs(liquidationDistancePct) : null;
  const barFillPct = absDist !== null ? Math.min(100, Math.max(4, absDist)) : 0;
  const isDanger = absDist !== null && absDist < 10;
  const isWarning = absDist !== null && absDist >= 10 && absDist <= 25;

  return (
    <div className="space-y-1 border-t border-[var(--separator)] pt-2.5 text-[12px]">
      <div className="flex h-[22px] items-center justify-between gap-2 whitespace-nowrap">
        <span className="text-[var(--text-secondary)]">{t('trade.positionSizeLabel')}</span>
        <span className="tabular-nums font-medium text-[var(--text-primary)]">
          {formatUsd(preview.grossNotionalUsdc)}{' '}
          <span className="text-[var(--text-tertiary)]">
            · {formatNumber(preview.estimatedShares, 2)} {symbol}
          </span>
        </span>
      </div>

      <div className="flex h-[22px] items-center justify-between gap-2 whitespace-nowrap">
        <span className="text-[var(--text-secondary)]">{t('trade.estimatedEntryPrice')}</span>
        <span className="tabular-nums font-medium text-[var(--text-primary)]">
          {formatUsd(preview.estimatedExecPrice)}
        </span>
      </div>

      <div className="flex h-[22px] items-center justify-between gap-2 whitespace-nowrap">
        <span className="text-[var(--text-secondary)]">{t('trade.liqPriceLabel')}</span>
        <span className="tabular-nums">
          <span className="font-medium text-[var(--negative)]">
            {preview.estimatedLiqPrice > 0 ? formatUsd(preview.estimatedLiqPrice) : '—'}
          </span>
          {liquidationDistancePct !== null && (
            <span className="ml-1 text-[var(--text-secondary)]">
              ({liquidationDistancePct >= 0 ? '+' : ''}
              {liquidationDistancePct.toFixed(1)}%)
            </span>
          )}
        </span>
      </div>

      {/* 3px Liquidation Distance Bar */}
      <div className="py-1">
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-200',
              isDanger
                ? 'bg-[var(--negative)]'
                : isWarning
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--text-secondary)]',
            )}
            style={{ width: `${barFillPct}%` }}
          />
        </div>
        {isDanger && (
          <p className="mt-1 text-[11px] font-medium text-[var(--negative)]">
            {t('trade.liqWarningClose')}
          </p>
        )}
      </div>

      <div className="flex h-[22px] items-center justify-between gap-2 whitespace-nowrap">
        <span className="text-[var(--text-secondary)]">
          {t('trade.borrowApr')} · {t('trade.fundedByVault')}
        </span>
        <span className="tabular-nums text-[var(--text-primary)]">
          {borrowAprPct.toFixed(2)}%
          {direction === 'LONG' && (
            <span className="text-[var(--text-tertiary)]"> · {formatUsd(preview.borrowedUsdc)}</span>
          )}
        </span>
      </div>

      <div className="flex h-[22px] items-center justify-between gap-2 whitespace-nowrap text-[11px]">
        <span className="min-w-0 truncate text-[var(--text-secondary)]">
          {t('trade.protocolFeeShort')} · {t('trade.priceImpactShort')} · {t('trade.maxSlippageShort')}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-primary)]">
          {formatUsd(preview.openFeeUsdc)} · {formatPct(preview.estimatedImpactPct)} ·{' '}
          {(slippageBps / 100).toFixed(1)}%
        </span>
      </div>
    </div>
  );
};
