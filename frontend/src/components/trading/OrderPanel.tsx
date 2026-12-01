import React from 'react';
import { useTranslation } from 'react-i18next';
import { OpenForm } from '@/components/trading/order-panel/OpenForm';
import { CloseForm } from '@/components/trading/order-panel/CloseForm';
import { ConfirmSheet } from '@/components/trading/order-panel/ConfirmSheet';
import { useOrderPanelState } from '@/components/trading/order-panel/useOrderPanelState';
import { formatUsd } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OrderPanelProps {
  symbol: MarketSymbol;
  presetCloseTarget?: { symbol: MarketSymbol; direction: 'LONG' | 'SHORT'; pct?: number } | null;
  onClearPreset?: () => void;
  externalDirection?: 'LONG' | 'SHORT' | null;
  onClearExternalDirection?: () => void;
}

export const OrderPanel: React.FC<OrderPanelProps> = ({
  symbol,
  presetCloseTarget,
  onClearPreset,
  externalDirection,
  onClearExternalDirection,
}) => {
  const { t } = useTranslation();
  const {
    state,
    assetCfg,
    snap,
    maxLevX,
    minLevX,
    actionTab,
    setActionTab,
    direction,
    setDirection,
    openMode,
    setOpenMode,
    closeMode,
    setCloseMode,
    collateralInput,
    setCollateralInput,
    leverageX,
    setLeverageX,
    slippageBps,
    setSlippageBps,
    limitPriceInput,
    setLimitPriceInput,
    expiryHours,
    setExpiryHours,
    closeSharesInput,
    setCloseSharesInput,
    usePendingClose,
    setUsePendingClose,
    confirmOpen,
    setConfirmOpen,
    submitting,
    activePosition,
    freeCloseShares,
    closeSharesNum,
    openPreview,
    borrowAprPct,
    liquidationDistancePct,
    closePreview,
    accountSummary,
    validationError,
    handleConfirmExecute,
  } = useOrderPanelState(symbol, presetCloseTarget, onClearPreset);

  React.useEffect(() => {
    if (externalDirection) {
      setActionTab('OPEN');
      setDirection(externalDirection);
      onClearExternalDirection?.();
    }
  }, [externalDirection, setActionTab, setDirection, onClearExternalDirection]);

  const ctaLabel = submitting
    ? t('trade.confirming')
    : actionTab === 'OPEN'
      ? openMode === 'MARKET'
        ? direction === 'LONG'
          ? t('trade.openLongBtn', { symbol })
          : t('trade.openShortBtn', { symbol })
        : t('trade.placeLimitBtn', { direction })
      : closeMode === 'MARKET'
        ? usePendingClose && direction === 'LONG'
          ? t('trade.requestPendingCloseBtn')
          : t('trade.closePositionBtn', { direction, symbol })
        : t('trade.placeCloseOrderBtn', { type: closeMode.replace('_', ' ') });

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--surface-1)]">
      {/* a. Open | Close text tabs, 40px, sliding 2px accent underline */}
      <div className="relative grid h-10 shrink-0 grid-cols-2 border-b border-[var(--separator)]">
        <div
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-[2px] w-1/2 bg-[var(--accent)] transition-transform duration-200',
            actionTab === 'OPEN' ? 'translate-x-0' : 'translate-x-full',
          )}
          style={{ transitionTimingFunction: 'var(--ease-apple)' }}
        />
        <button
          type="button"
          onClick={() => setActionTab('OPEN')}
          className={cn(
            'text-[13px] font-medium transition-colors',
            actionTab === 'OPEN'
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          {t('trade.open')}
        </button>
        <button
          type="button"
          onClick={() => setActionTab('CLOSE')}
          className={cn(
            'text-[13px] font-medium transition-colors',
            actionTab === 'CLOSE'
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          {t('trade.close')}
        </button>
      </div>

      {/* Main Form Body (14px horizontal padding, internal scroll fallback on <720px) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3.5 py-3.5">
        {/* b. Long | Short segmented control, 34px */}
        <div className="relative grid h-[34px] shrink-0 grid-cols-2 rounded-[10px] bg-[var(--surface-2)] p-0.5">
          <div
            className={cn(
              'pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[6px] border transition-transform duration-200',
              direction === 'LONG'
                ? 'translate-x-0 border-[var(--positive)] bg-[var(--positive-bg)]'
                : 'translate-x-full border-[var(--negative)] bg-[var(--negative-bg)]',
            )}
            style={{ transitionTimingFunction: 'var(--ease-apple)' }}
          />
          <button
            type="button"
            onClick={() => setDirection('LONG')}
            className={cn(
              'relative z-10 rounded-[6px] text-[12px] font-semibold transition-colors',
              direction === 'LONG'
                ? 'text-[var(--positive)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {actionTab === 'OPEN' ? t('trade.long') : t('trade.closeLong')}
          </button>
          <button
            type="button"
            onClick={() => setDirection('SHORT')}
            className={cn(
              'relative z-10 rounded-[6px] text-[12px] font-semibold transition-colors',
              direction === 'SHORT'
                ? 'text-[var(--negative)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {actionTab === 'OPEN' ? t('trade.short') : t('trade.closeShort')}
          </button>
        </div>

        {/* c–f. Open or Close form */}
        {actionTab === 'OPEN' ? (
          <OpenForm
            symbol={symbol}
            direction={direction}
            openMode={openMode}
            onChangeOpenMode={setOpenMode}
            collateralInput={collateralInput}
            onChangeCollateral={setCollateralInput}
            availableUsdc={state.walletUsdcBalance}
            limitPriceInput={limitPriceInput}
            onChangeLimitPrice={setLimitPriceInput}
            markPrice={snap.price}
            expiryHours={expiryHours}
            onChangeExpiryHours={setExpiryHours}
            leverageX={leverageX}
            minLevX={minLevX}
            maxLevX={maxLevX}
            onChangeLeverage={setLeverageX}
            slippageBps={slippageBps}
            onChangeSlippageBps={setSlippageBps}
            openPreview={openPreview}
            liquidationDistancePct={liquidationDistancePct}
            borrowAprPct={borrowAprPct}
          />
        ) : (
          <CloseForm
            symbol={symbol}
            direction={direction}
            assetCfg={assetCfg}
            closeMode={closeMode}
            onChangeCloseMode={setCloseMode}
            activePosition={activePosition}
            freeCloseShares={freeCloseShares}
            closeSharesInput={closeSharesInput}
            onChangeCloseShares={setCloseSharesInput}
            limitPriceInput={limitPriceInput}
            onChangeLimitPrice={setLimitPriceInput}
            markPrice={snap.price}
            expiryHours={expiryHours}
            onChangeExpiryHours={setExpiryHours}
            usePendingClose={usePendingClose}
            onChangeUsePendingClose={setUsePendingClose}
            slippageBps={slippageBps}
            onChangeSlippageBps={setSlippageBps}
            closePreview={closePreview}
          />
        )}

        {/* g. Pinned CTA + Disabled Reason */}
        <div className="mt-auto space-y-1.5 pt-2">
          <button
            type="button"
            disabled={Boolean(validationError) || submitting}
            onClick={() => setConfirmOpen(true)}
            className={cn(
              'btn-tactile-primary h-[42px] w-full rounded-[10px] text-[14px] font-semibold text-[var(--text-inverse)] disabled:cursor-not-allowed disabled:opacity-40',
              direction === 'LONG'
                ? 'bg-[var(--positive)] hover:brightness-105'
                : 'bg-[var(--negative)] hover:brightness-105',
            )}
          >
            {ctaLabel}
          </button>

          {validationError && (
            <p className="min-h-[16px] text-center text-[11px] text-[var(--warning)]">
              {validationError}
            </p>
          )}
        </div>
      </div>

      {/* h. Account Block at the very bottom (3 compact rows, 12px) */}
      <div className="shrink-0 space-y-1 border-t border-[var(--separator)] px-3 py-2 text-[12px]">
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.accountBalance')}</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {formatUsd(accountSummary.balance)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.marginUsed')}</span>
          <span className="tabular-nums text-[var(--text-secondary)]">
            {formatUsd(accountSummary.marginUsed)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-tertiary)]">{t('trade.unrealizedPnlShort')}</span>
          <span
            className={cn(
              'tabular-nums font-medium',
              accountSummary.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
            )}
          >
            {accountSummary.unrealizedPnl >= 0 ? '+' : ''}
            {formatUsd(accountSummary.unrealizedPnl)}
          </span>
        </div>
      </div>

      <ConfirmSheet
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        submitting={submitting}
        onConfirm={handleConfirmExecute}
        symbol={symbol}
        actionTab={actionTab}
        direction={direction}
        openMode={openMode}
        closeMode={closeMode}
        usePendingClose={usePendingClose}
        leverageX={leverageX}
        openPreview={openPreview}
        liquidationDistancePct={liquidationDistancePct}
        borrowAprPct={borrowAprPct}
        closeSharesNum={closeSharesNum}
        closePreview={closePreview}
      />
    </div>
  );
};
