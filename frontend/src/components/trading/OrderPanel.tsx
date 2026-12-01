import React from 'react';
import { useTranslation } from 'react-i18next';
import { OpenForm } from '@/components/trading/order-panel/OpenForm';
import { CloseForm } from '@/components/trading/order-panel/CloseForm';
import { ConfirmSheet } from '@/components/trading/order-panel/ConfirmSheet';
import { useOrderPanelState } from '@/components/trading/order-panel/useOrderPanelState';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OrderPanelProps {
  symbol: MarketSymbol;
  presetCloseTarget?: { symbol: MarketSymbol; direction: 'LONG' | 'SHORT'; pct?: number } | null;
  onClearPreset?: () => void;
}

export const OrderPanel: React.FC<OrderPanelProps> = ({ symbol, presetCloseTarget, onClearPreset }) => {
  const { t } = useTranslation();
  const {
    state,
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
    validationError,
    handleConfirmExecute,
  } = useOrderPanelState(symbol, presetCloseTarget, onClearPreset);

  const ctaLabel =
    actionTab === 'OPEN'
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
    <div className="terminal-panel flex h-full flex-col overflow-hidden">
      {/* 1. Open | Close: small text tabs with sliding 2px accent underline */}
      <div className="relative grid grid-cols-2 border-b border-[var(--separator)]">
        <div
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-[2px] w-1/2 bg-[var(--accent)] transition-transform duration-250',
            actionTab === 'OPEN' ? 'translate-x-0' : 'translate-x-full',
          )}
          style={{ transitionTimingFunction: 'var(--ease-apple)' }}
        />
        <button
          type="button"
          onClick={() => setActionTab('OPEN')}
          className={cn(
            'py-3 text-[13px] font-medium transition-colors duration-200',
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
            'py-3 text-[13px] font-medium transition-colors duration-200',
            actionTab === 'CLOSE'
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          {t('trade.close')}
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        {/* 2. Direction: ONE segmented control (40px high, surface-2 track, low-opacity direction fill + border) */}
        <div className="relative grid h-10 shrink-0 grid-cols-2 rounded-[10px] bg-[var(--surface-2)] p-1">
          <div
            className={cn(
              'pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-[8px] border transition-transform duration-250',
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
              'relative z-10 rounded-[8px] text-[13px] font-semibold transition-colors duration-200',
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
              'relative z-10 rounded-[8px] text-[13px] font-semibold transition-colors duration-200',
              direction === 'SHORT'
                ? 'text-[var(--negative)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {actionTab === 'OPEN' ? t('trade.short') : t('trade.closeShort')}
          </button>
        </div>

        {/* 3-6. Open or Close form */}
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

        {/* Validation notice & Single Primary CTA */}
        <div className="mt-auto space-y-2.5 pt-2">
          {validationError && (
            <p className="text-[12px] text-[var(--warning)]">{validationError}</p>
          )}

          <button
            type="button"
            disabled={Boolean(validationError)}
            onClick={() => setConfirmOpen(true)}
            className="btn-tactile-primary h-11 w-full rounded-[10px] bg-[var(--accent)] text-[14px] font-semibold text-[var(--text-inverse)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {ctaLabel}
          </button>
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
        closeSharesNum={closeSharesNum}
        closePreview={closePreview}
      />
    </div>
  );
};
