import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Loader2, ShieldAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatUsd, type OpenOrderPreview } from '@/lib/math';
import type {
  ActionTab,
  CloseOrderMode,
  OpenOrderMode,
} from '@/components/trading/order-panel/useOrderPanelState';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface ConfirmSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submitting: boolean;
  onConfirm: () => void;
  symbol: MarketSymbol;
  actionTab: ActionTab;
  direction: 'LONG' | 'SHORT';
  openMode: OpenOrderMode;
  closeMode: CloseOrderMode;
  usePendingClose: boolean;
  leverageX: number;
  openPreview: OpenOrderPreview;
  liquidationDistancePct: number | null;
  borrowAprPct: number;
  closeSharesNum: number;
  closePreview: { estValue: number; estFee: number; estPnl: number };
}

export const ConfirmSheet: React.FC<ConfirmSheetProps> = ({
  open,
  onOpenChange,
  submitting,
  onConfirm,
  symbol,
  actionTab,
  direction,
  openMode,
  closeMode,
  usePendingClose,
  leverageX,
  openPreview,
  liquidationDistancePct,
  borrowAprPct,
  closeSharesNum,
  closePreview,
}) => {
  const { t } = useTranslation();

  const routerMethod =
    actionTab === 'OPEN'
      ? openMode === 'MARKET'
        ? direction === 'LONG'
          ? 'openLong()'
          : 'openShort()'
        : 'createLimitOpenOrder()'
      : closeMode === 'MARKET'
        ? usePendingClose && direction === 'LONG'
          ? 'requestLongClose()'
          : direction === 'LONG'
            ? 'closeLong()'
            : 'closeShort()'
        : 'createCloseOrder()';

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[12px]" />
        <Dialog.Content className="animate-modal-rise fixed bottom-0 left-0 right-0 z-50 rounded-t-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-4 sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[12px]">
          <div className="flex items-start justify-between">
            <div>
              <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">
                {t('trade.confirmTitle')}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                {t('trade.confirmSubtitle')}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close modal"
                className="rounded-[6px] p-1 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3 space-y-1.5 border-t border-[var(--separator)] pt-3 text-[12px]">
            <div className="flex justify-between">
              <span className="text-[var(--text-tertiary)]">Market & Side</span>
              <span className="font-medium text-[var(--text-primary)]">
                {actionTab} {direction} · {symbol}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-tertiary)]">Router Method</span>
              <span className="font-mono-addr text-[11px] text-[var(--accent)]">{routerMethod}</span>
            </div>

            {actionTab === 'OPEN' ? (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.estimatedCollateral')}</span>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {formatUsd(openPreview.collateralUsdc)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">
                    {t('trade.positionSizeLabel')} ({leverageX.toFixed(2)}x)
                  </span>
                  <span className="tabular-nums font-semibold text-[var(--text-primary)]">
                    {formatUsd(openPreview.grossNotionalUsdc)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.estimatedEntryPrice')}</span>
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {formatUsd(openPreview.estimatedExecPrice)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.liqPriceLabel')}</span>
                  <span className="tabular-nums text-[var(--negative)]">
                    {openPreview.estimatedLiqPrice > 0 ? formatUsd(openPreview.estimatedLiqPrice) : '—'}
                    {liquidationDistancePct !== null && (
                      <span className="ml-1 text-[var(--text-secondary)]">
                        ({liquidationDistancePct >= 0 ? '+' : ''}
                        {liquidationDistancePct.toFixed(1)}%)
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.borrowApr')}</span>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {borrowAprPct.toFixed(2)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.estimatedFees')}</span>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {formatUsd(openPreview.openFeeUsdc)}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.quantityToClose')}</span>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {formatNumber(closeSharesNum, 4)} {symbol}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.youReceive')}</span>
                  <span className="tabular-nums font-semibold text-[var(--text-primary)]">
                    {formatUsd(closePreview.estValue)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">{t('trade.estimatedPnl')}</span>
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
              </>
            )}
          </div>

          {usePendingClose && actionTab === 'CLOSE' && direction === 'LONG' && (
            <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[11px] text-[var(--warning)]">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t('trade.pendingCloseNotice')}</span>
            </div>
          )}

          <div className="mt-4 flex items-center justify-end gap-2">
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={submitting}
                className="h-9 rounded-[8px] border border-[var(--separator)] px-3.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text-primary)]"
              >
                {t('trade.cancel')}
              </button>
            </Dialog.Close>
            <button
              type="button"
              disabled={submitting}
              onClick={onConfirm}
              className="btn-tactile-primary inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--text-inverse)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {submitting ? t('trade.confirming') : t('trade.confirmSubmit')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
