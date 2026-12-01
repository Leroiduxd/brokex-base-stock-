import React, { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, Loader2, ShieldAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import {
  calculatePositionMetrics,
  formatNumber,
  formatPct,
  formatUsd,
  previewLongOpen,
  previewShortOpen,
} from '@/lib/math';
import type { MarketSymbol, OrderType } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface OrderPanelProps {
  symbol: MarketSymbol;
  presetCloseTarget?: { symbol: MarketSymbol; direction: 'LONG' | 'SHORT'; pct?: number } | null;
  onClearPreset?: () => void;
}

type ActionTab = 'OPEN' | 'CLOSE';
type OpenOrderMode = 'MARKET' | 'LIMIT';
type CloseOrderMode = 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';

const SLIPPAGE_PRESETS = [50, 100, 200]; // bps: 0.5%, 1%, 2%

export const OrderPanel: React.FC<OrderPanelProps> = ({ symbol, presetCloseTarget, onClearPreset }) => {
  const { t } = useTranslation();
  const {
    state,
    openPosition,
    closePosition,
    requestPendingLongClose,
    createLimitOpenOrder,
    createCloseOrder,
  } = useMockProtocol();

  const [actionTab, setActionTab] = useState<ActionTab>('OPEN');
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [openMode, setOpenMode] = useState<OpenOrderMode>('MARKET');
  const [closeMode, setCloseMode] = useState<CloseOrderMode>('MARKET');

  const [collateralInput, setCollateralInput] = useState<string>('2500');
  const [leverageX, setLeverageX] = useState<number>(1.75);
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [limitPriceInput, setLimitPriceInput] = useState<string>('');
  const [expiryHours, setExpiryHours] = useState<number>(168);

  const [closeSharesInput, setCloseSharesInput] = useState<string>('');
  const [usePendingClose, setUsePendingClose] = useState<boolean>(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const assetCfg = state.assets[symbol];
  const snap = state.snapshots[symbol];
  const maxLevX = (direction === 'LONG' ? assetCfg.maxLongLeverageBps : assetCfg.maxShortLeverageBps) / 10_000;
  const minLevX = assetCfg.minLeverageBps / 10_000;

  // Keep leverage clamped when switching market/direction
  useEffect(() => {
    if (leverageX > maxLevX) setLeverageX(maxLevX);
    if (leverageX < minLevX) setLeverageX(minLevX);
  }, [maxLevX, minLevX, leverageX]);

  // Update default limit price when market changes
  useEffect(() => {
    const offset = direction === 'LONG' ? 0.985 : 1.015;
    setLimitPriceInput((snap.price * offset).toFixed(2));
  }, [symbol, direction, snap.price]);

  // Apply preset close trigger from Positions table
  useEffect(() => {
    if (presetCloseTarget && presetCloseTarget.symbol === symbol) {
      setActionTab('CLOSE');
      setDirection(presetCloseTarget.direction);
      setCloseMode('MARKET');
      setUsePendingClose(false);
      const pos = state.positions.find(
        (p) => p.symbol === symbol && p.direction === presetCloseTarget.direction,
      );
      if (pos) {
        const free = Math.max(0, pos.shares - pos.reservedCloseShares);
        const pct = presetCloseTarget.pct ?? 100;
        setCloseSharesInput(((free * pct) / 100).toFixed(4));
      }
      onClearPreset?.();
    }
  }, [presetCloseTarget, symbol, state.positions, onClearPreset]);

  const activePosition = useMemo(
    () => state.positions.find((p) => p.symbol === symbol && p.direction === direction) ?? null,
    [state.positions, symbol, direction],
  );

  const freeCloseShares = activePosition
    ? Math.max(0, activePosition.shares - activePosition.reservedCloseShares)
    : 0;

  const collateralNum = Math.max(0, Number(collateralInput) || 0);
  const leverageBps = Math.round(leverageX * 10_000);
  const limitPriceNum = Math.max(0, Number(limitPriceInput) || snap.price);
  const closeSharesNum = Math.max(0, Number(closeSharesInput) || 0);

  const openPreview = useMemo(() => {
    const refPrice = openMode === 'LIMIT' ? limitPriceNum : snap.price;
    return direction === 'LONG'
      ? previewLongOpen(collateralNum, leverageBps, refPrice, snap.poolLiquidityUsdc, assetCfg, state.admin.feeConfig)
      : previewShortOpen(collateralNum, leverageBps, refPrice, snap.poolLiquidityUsdc, assetCfg, state.admin.feeConfig);
  }, [collateralNum, leverageBps, openMode, limitPriceNum, snap.price, snap.poolLiquidityUsdc, direction, assetCfg, state.admin.feeConfig]);

  const closePreview = useMemo(() => {
    if (!activePosition || closeSharesNum <= 0) {
      return { estValue: 0, estFee: 0, estPnl: 0 };
    }
    const execPrice = closeMode === 'MARKET' ? snap.price : limitPriceNum;
    const estValue = closeSharesNum * execPrice;
    const feeBps =
      direction === 'LONG' ? state.admin.feeConfig.longCloseFeeBps : state.admin.feeConfig.shortCloseFeeBps;
    const estFee = (estValue * feeBps) / 10_000;
    const metrics = calculatePositionMetrics(activePosition, execPrice, assetCfg);
    const ratio = Math.min(1, closeSharesNum / activePosition.shares);
    const estPnl = metrics.unrealizedPnlUsdc * ratio - estFee;
    return { estValue, estFee, estPnl };
  }, [activePosition, closeSharesNum, closeMode, snap.price, limitPriceNum, direction, state.admin.feeConfig, assetCfg]);

  // Validation guards
  const validationError = useMemo(() => {
    if (!state.walletConnected) return 'Connect your demo wallet in the sidebar to submit orders.';
    if (actionTab === 'OPEN') {
      if (state.admin.opensPaused) return t('trade.opensPausedError');
      if (!assetCfg.active) return t('trade.marketInactiveError');
      if (direction === 'SHORT' && !assetCfg.shortEnabled) return t('trade.shortDisabledError');
      if (collateralNum <= 0) return 'Enter a collateral amount.';
      if (collateralNum > state.walletUsdcBalance) return 'Collateral exceeds available demo USDC.';
      if (openMode === 'LIMIT' && limitPriceNum <= 0) return 'Enter a valid limit price.';
    } else {
      if (!activePosition) return t('trade.noOpenPositionForSide', { direction, symbol });
      if (closeSharesNum <= 0) return 'Enter a quantity to close.';
      if (closeSharesNum > freeCloseShares + 1e-6) {
        return `Maximum unreserved closable shares: ${formatNumber(freeCloseShares, 4)}.`;
      }
      if (closeMode !== 'MARKET' && limitPriceNum <= 0) return 'Enter a valid trigger price.';
    }
    return null;
  }, [
    state.walletConnected,
    state.admin.opensPaused,
    state.walletUsdcBalance,
    actionTab,
    assetCfg.active,
    assetCfg.shortEnabled,
    direction,
    collateralNum,
    openMode,
    limitPriceNum,
    activePosition,
    symbol,
    closeSharesNum,
    freeCloseShares,
    closeMode,
    t,
  ]);

  const handleConfirmExecute = async () => {
    setSubmitting(true);
    try {
      if (actionTab === 'OPEN') {
        if (openMode === 'MARKET') {
          await openPosition({
            symbol,
            direction,
            marginUsdc: collateralNum,
            leverageBps,
            slippageBps,
          });
        } else {
          await createLimitOpenOrder({
            symbol,
            direction,
            marginUsdc: collateralNum,
            leverageBps,
            limitPrice: limitPriceNum,
            expiryHours,
          });
        }
      } else {
        if (closeMode === 'MARKET') {
          if (direction === 'LONG' && usePendingClose) {
            const minUsdcOut = closePreview.estValue * (1 - slippageBps / 10_000);
            await requestPendingLongClose({
              symbol,
              sharesToClose: closeSharesNum,
              minUsdcOut,
              deadlineHours: 24,
            });
          } else {
            await closePosition({
              symbol,
              direction,
              sharesToClose: closeSharesNum,
              slippageBps,
            });
          }
        } else {
          let orderType: OrderType = 'LIMIT_CLOSE_LONG';
          if (closeMode === 'LIMIT') {
            orderType = direction === 'LONG' ? 'LIMIT_CLOSE_LONG' : 'LIMIT_CLOSE_SHORT';
          } else if (closeMode === 'STOP_LOSS') {
            orderType = direction === 'LONG' ? 'STOP_LOSS_LONG' : 'STOP_LOSS_SHORT';
          } else {
            orderType = direction === 'LONG' ? 'TAKE_PROFIT_LONG' : 'TAKE_PROFIT_SHORT';
          }
          await createCloseOrder({
            symbol,
            orderType,
            shares: closeSharesNum,
            triggerPrice: limitPriceNum,
            maxSlippageBps: closeMode === 'LIMIT' ? 0 : slippageBps,
            expiryHours,
          });
        }
      }
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const totalUnrealizedPnl = useMemo(() => {
    return state.positions.reduce((sum, p) => {
      const m = calculatePositionMetrics(p, state.snapshots[p.symbol].price, state.assets[p.symbol]);
      return sum + m.unrealizedPnlUsdc;
    }, 0);
  }, [state.positions, state.snapshots, state.assets]);

  const leverageRatioPct =
    maxLevX > minLevX ? Math.min(100, Math.max(0, ((leverageX - minLevX) / (maxLevX - minLevX)) * 100)) : 0;

  return (
    <div className="terminal-panel flex h-full flex-col overflow-hidden">
      {/* Open / Close Top Switch */}
      <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60">
        <button
          type="button"
          onClick={() => setActionTab('OPEN')}
          className={cn(
            'py-2.5 text-xs font-semibold transition-all duration-150 border-b-2',
            actionTab === 'OPEN'
              ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--bg-surface)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          {t('trade.open')}
        </button>
        <button
          type="button"
          onClick={() => setActionTab('CLOSE')}
          className={cn(
            'py-2.5 text-xs font-semibold transition-all duration-150 border-b-2',
            actionTab === 'CLOSE'
              ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--bg-surface)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          {t('trade.close')}
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4">
        {/* Sliding Segmented Direction Switch */}
        <div className="relative grid grid-cols-2 rounded-lg bg-[var(--bg-subtle)] p-1">
          <div
            className={cn(
              'pointer-events-none absolute inset-y-1 w-[calc(50%-4px)] rounded-md shadow-[var(--shadow-xs)] transition-all duration-200 ease-out',
              direction === 'LONG'
                ? 'translate-x-1 bg-[var(--positive)]'
                : 'translate-x-[calc(100%+4px)] bg-[var(--negative)]',
            )}
          />
          <button
            type="button"
            onClick={() => setDirection('LONG')}
            className={cn(
              'relative z-10 rounded-md py-1.5 text-xs font-semibold transition-colors duration-150',
              direction === 'LONG' ? 'text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {actionTab === 'OPEN' ? t('trade.long') : t('trade.closeLong')}
          </button>
          <button
            type="button"
            onClick={() => setDirection('SHORT')}
            className={cn(
              'relative z-10 rounded-md py-1.5 text-xs font-semibold transition-colors duration-150',
              direction === 'SHORT' ? 'text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {actionTab === 'OPEN' ? t('trade.short') : t('trade.closeShort')}
          </button>
        </div>

        {/* Order Type Selector */}
        {actionTab === 'OPEN' ? (
          <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] pb-2">
            {(['MARKET', 'LIMIT'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setOpenMode(m)}
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                  openMode === m
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]',
                )}
              >
                {m === 'MARKET' ? t('trade.market') : t('trade.limit')}
              </button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-1 border-b border-[var(--border-subtle)] pb-2">
            {(
              [
                ['MARKET', 'Market'],
                ['LIMIT', 'Limit'],
                ['STOP_LOSS', 'SL'],
                ['TAKE_PROFIT', 'TP'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setCloseMode(mode)}
                className={cn(
                  'rounded px-1.5 py-1 text-[11px] font-medium transition-colors',
                  closeMode === mode
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Form Inputs */}
        {actionTab === 'OPEN' ? (
          <>
            {/* Collateral Input */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <label htmlFor="collateral-input" className="font-medium text-[var(--text-secondary)]">
                  {t('trade.collateral')}
                </label>
                <span className="font-mono-num text-[var(--text-muted)]">
                  Bal: {formatUsd(state.walletUsdcBalance)}
                </span>
              </div>
              <div className="relative">
                <input
                  id="collateral-input"
                  type="number"
                  min={0}
                  step="100"
                  value={collateralInput}
                  onChange={(e) => setCollateralInput(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] py-2 pl-3 pr-14 font-mono-num text-sm font-medium text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
                <span className="pointer-events-none absolute right-3 top-2.5 text-xs font-medium text-[var(--text-muted)]">
                  USDC
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1">
                {[10, 25, 50, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() =>
                      setCollateralInput(Math.floor((state.walletUsdcBalance * pct) / 100).toString())
                    }
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-0.5 font-mono-num text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            {/* Limit Price when Limit Open */}
            {openMode === 'LIMIT' && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <label htmlFor="limit-price-input" className="font-medium text-[var(--text-secondary)]">
                    {t('trade.limitPrice')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setLimitPriceInput(snap.price.toFixed(2))}
                    className="text-[var(--accent-primary)] hover:underline"
                  >
                    Mark ({formatUsd(snap.price)})
                  </button>
                </div>
                <input
                  id="limit-price-input"
                  type="number"
                  min={0}
                  step="0.05"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-num text-sm font-medium text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </div>
            )}

            {/* Leverage Slider + Preset Ticks + Live Risk Gauge */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">{t('trade.leverage')}</span>
                <span className="rounded bg-[var(--accent-subtle)] px-1.5 py-0.5 font-mono-num font-semibold text-[var(--accent-primary)]">
                  {leverageX.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={minLevX}
                max={maxLevX}
                step={0.05}
                value={leverageX}
                onChange={(e) => setLeverageX(Number(e.target.value))}
                className="brokex-slider w-full"
              />
              <div className="mt-1.5 grid grid-cols-5 gap-1">
                {[1.0, 1.25, 1.5, 1.75, maxLevX].map((preset, idx) => {
                  const clamped = Math.min(maxLevX, Math.max(minLevX, preset));
                  const isActive = Math.abs(leverageX - clamped) < 0.03;
                  return (
                    <button
                      key={`${preset}-${idx}`}
                      type="button"
                      onClick={() => setLeverageX(clamped)}
                      className={cn(
                        'rounded border py-0.5 font-mono-num text-[10px] font-medium transition-colors',
                        isActive
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]',
                      )}
                    >
                      {clamped.toFixed(2).replace(/\.00$/, '.0')}x
                    </button>
                  );
                })}
              </div>

              {/* Risk / Leverage Utilization Micro-Gauge */}
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] text-[var(--text-muted)]">Risk</span>
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-200',
                      leverageRatioPct < 55
                        ? 'bg-[var(--positive)]'
                        : leverageRatioPct < 82
                          ? 'bg-[var(--warning)]'
                          : 'bg-[var(--negative)]',
                    )}
                    style={{ width: `${Math.max(8, leverageRatioPct)}%` }}
                  />
                </div>
                <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                  {leverageRatioPct < 55 ? 'Conservative' : leverageRatioPct < 82 ? 'Moderate' : 'Elevated'}
                </span>
              </div>
            </div>

            {/* Slippage Tolerance */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                {t('trade.slippage')}
              </span>
              <div className="flex items-center gap-1">
                {SLIPPAGE_PRESETS.map((bps) => (
                  <button
                    key={bps}
                    type="button"
                    onClick={() => setSlippageBps(bps)}
                    className={cn(
                      'rounded border px-2 py-0.5 font-mono-num text-[11px] transition-colors',
                      slippageBps === bps
                        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-medium'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]',
                    )}
                  >
                    {(bps / 100).toFixed(1)}%
                  </button>
                ))}
              </div>
            </div>

            {/* Execution Summary — Clearly separating Collateral vs Notional */}
            <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedCollateral')}</span>
                <span className="font-mono-num font-medium text-[var(--text-primary)]">
                  {formatUsd(openPreview.collateralUsdc)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedPositionSize')}</span>
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {formatUsd(openPreview.grossNotionalUsdc)}{' '}
                  <span className="text-[11px] font-normal text-[var(--text-muted)]">
                    ({formatNumber(openPreview.estimatedShares, 2)} {symbol})
                  </span>
                </span>
              </div>
              {direction === 'LONG' && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">{t('trade.borrowFromVault')}</span>
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    {formatUsd(openPreview.borrowedUsdc)}
                  </span>
                </div>
              )}
              <div className="border-t border-[var(--border-subtle)] pt-1.5 flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedEntryPrice')}</span>
                <span className="font-mono-num text-[var(--text-primary)]">
                  {formatUsd(openPreview.estimatedExecPrice)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedLiqPrice')}</span>
                <span className="font-mono-num font-medium text-[var(--negative)]">
                  {openPreview.estimatedLiqPrice > 0 ? formatUsd(openPreview.estimatedLiqPrice) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedFees')}</span>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {formatUsd(openPreview.openFeeUsdc)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedImpact')}</span>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {formatPct(openPreview.estimatedImpactPct)}
                </span>
              </div>
            </div>
          </>
        ) : (
          /* CLOSE MODE */
          <>
            {activePosition ? (
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {activePosition.symbol} {activePosition.direction}
                  </span>
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    {formatNumber(activePosition.shares, 4)} sh
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Closable (unreserved)</span>
                  <span className="font-mono-num">{formatNumber(freeCloseShares, 4)} sh</span>
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-muted)]">
                {t('trade.noOpenPositionForSide', { direction, symbol })}
              </div>
            )}

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <label htmlFor="close-qty-input" className="font-medium text-[var(--text-secondary)]">
                  {t('trade.quantityToClose')} ({symbol})
                </label>
              </div>
              <input
                id="close-qty-input"
                type="number"
                min={0}
                step="0.5"
                value={closeSharesInput}
                onChange={(e) => setCloseSharesInput(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-num text-sm font-medium text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
              />
              <div className="mt-1.5 grid grid-cols-4 gap-1">
                {[25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={!activePosition}
                    onClick={() => setCloseSharesInput(((freeCloseShares * pct) / 100).toFixed(4))}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-0.5 font-mono-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            {closeMode !== 'MARKET' && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <label htmlFor="trigger-price-input" className="font-medium text-[var(--text-secondary)]">
                    {t('trade.triggerPrice')}
                  </label>
                  <span className="font-mono-num text-[var(--text-muted)]">Mark {formatUsd(snap.price)}</span>
                </div>
                <input
                  id="trigger-price-input"
                  type="number"
                  min={0}
                  step="0.05"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-num text-sm font-medium text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </div>
            )}

            {/* Irrevocable Pending Long Close option */}
            {closeMode === 'MARKET' && direction === 'LONG' && activePosition && (
              <label className="flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={usePendingClose}
                  onChange={(e) => setUsePendingClose(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)] leading-relaxed">
                  Simulate <code className="font-mono-num text-[var(--text-primary)]">requestLongClose()</code>{' '}
                  (irrevocable pending close when shares are borrowed by shorts).
                </span>
              </label>
            )}

            {/* Close Summary */}
            <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedCloseValue')}</span>
                <span className="font-mono-num font-medium text-[var(--text-primary)]">
                  {formatUsd(closePreview.estValue)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedFees')}</span>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {formatUsd(closePreview.estFee)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5">
                <span className="text-[var(--text-muted)]">{t('trade.estimatedPnl')}</span>
                <span
                  className={cn(
                    'font-mono-num font-semibold',
                    closePreview.estPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                  )}
                >
                  {closePreview.estPnl >= 0 ? '+' : ''}
                  {formatUsd(closePreview.estPnl)}
                </span>
              </div>
            </div>
          </>
        )}

        {/* Expiry selector for Limit / SL / TP */}
        {((actionTab === 'OPEN' && openMode === 'LIMIT') || (actionTab === 'CLOSE' && closeMode !== 'MARKET')) && (
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--text-secondary)]">{t('trade.expiry')}</span>
            <select
              value={expiryHours}
              onChange={(e) => setExpiryHours(Number(e.target.value))}
              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)]"
            >
              <option value={24}>24 Hours</option>
              <option value={168}>7 Days</option>
              <option value={720}>30 Days</option>
              <option value={0}>Good Til Cancelled</option>
            </select>
          </div>
        )}

        {/* Validation Warning */}
        {validationError && (
          <div className="flex items-start gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2.5 py-2 text-[11px] text-[var(--warning)]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{validationError}</span>
          </div>
        )}

        {/* Primary Submit Button */}
        <button
          type="button"
          disabled={Boolean(validationError)}
          onClick={() => setConfirmOpen(true)}
          className={cn(
            'btn-tactile-primary mt-auto w-full rounded-lg py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none',
            direction === 'LONG'
              ? 'bg-[var(--positive)] hover:bg-[#0b7749]'
              : 'bg-[var(--negative)] hover:bg-[#b02626]',
          )}
        >
          {actionTab === 'OPEN'
            ? openMode === 'MARKET'
              ? direction === 'LONG'
                ? t('trade.openLongBtn', { symbol })
                : t('trade.openShortBtn', { symbol })
              : t('trade.placeLimitBtn', { direction })
            : closeMode === 'MARKET'
              ? usePendingClose && direction === 'LONG'
                ? t('trade.requestPendingCloseBtn')
                : t('trade.closePositionBtn', { direction, symbol })
              : t('trade.placeCloseOrderBtn', { type: closeMode.replace('_', ' ') })}
        </button>

        {/* Live Account Margin Strip */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
          <span className="text-[var(--text-muted)]">Open Unrealized PnL</span>
          <span
            className={cn(
              'font-mono-num font-semibold transition-colors',
              totalUnrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
            )}
          >
            {totalUnrealizedPnl >= 0 ? '+' : ''}
            {formatUsd(totalUnrealizedPnl)}
          </span>
        </div>
      </div>

      {/* Confirmation Modal */}
      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-md)]">
            <div className="flex items-start justify-between">
              <div>
                <Dialog.Title className="text-sm font-semibold text-[var(--text-primary)]">
                  {t('trade.confirmTitle')}
                </Dialog.Title>
                <Dialog.Description className="mt-1 text-xs text-[var(--text-muted)]">
                  {t('trade.confirmSubtitle')}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close modal"
                  className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="mt-4 space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Market & Side</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {actionTab} {direction} · {symbol}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Router Method</span>
                <span className="font-mono-num text-[var(--accent-primary)]">
                  {actionTab === 'OPEN'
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
                      : 'createCloseOrder()'}
                </span>
              </div>
              {actionTab === 'OPEN' ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Collateral Margin</span>
                    <span className="font-mono-num font-medium">{formatUsd(openPreview.collateralUsdc)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Notional Exposure ({leverageX.toFixed(2)}x)</span>
                    <span className="font-mono-num font-semibold">{formatUsd(openPreview.grossNotionalUsdc)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Est. Liquidation Price</span>
                    <span className="font-mono-num text-[var(--negative)]">
                      {openPreview.estimatedLiqPrice > 0 ? formatUsd(openPreview.estimatedLiqPrice) : '—'}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Shares to Close</span>
                    <span className="font-mono-num font-medium">
                      {formatNumber(closeSharesNum, 4)} {symbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Est. Close Value</span>
                    <span className="font-mono-num font-semibold">{formatUsd(closePreview.estValue)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">Est. Realized PnL</span>
                    <span
                      className={cn(
                        'font-mono-num font-semibold',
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
              <div className="mt-3 flex items-start gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[11px] text-[var(--warning)]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t('trade.pendingCloseNotice')}</span>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={submitting}
                  className="rounded-md border border-[var(--border-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  {t('trade.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmExecute}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('trade.confirmSubmit')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};
