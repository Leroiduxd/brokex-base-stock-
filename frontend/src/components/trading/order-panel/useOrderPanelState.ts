import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import {
  calculateLongAprBps,
  calculatePositionMetrics,
  calculateVaultUtilizationPct,
  formatNumber,
  previewLongOpen,
  previewShortOpen,
} from '@/lib/math';
import type { MarketSymbol, OrderType } from '@/types/protocol';

export type ActionTab = 'OPEN' | 'CLOSE';
export type OpenOrderMode = 'MARKET' | 'LIMIT';
export type CloseOrderMode = 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';

export const SLIPPAGE_PRESETS = [50, 100, 200] as const;

export function useOrderPanelState(
  symbol: MarketSymbol,
  presetCloseTarget?: { symbol: MarketSymbol; direction: 'LONG' | 'SHORT'; pct?: number } | null,
  onClearPreset?: () => void,
) {
  const { t } = useTranslation();
  const {
    state,
    wrongNetworkSim,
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

  useEffect(() => {
    if (leverageX > maxLevX) setLeverageX(maxLevX);
    if (leverageX < minLevX) setLeverageX(minLevX);
  }, [maxLevX, minLevX, leverageX]);

  useEffect(() => {
    const offset = direction === 'LONG' ? 0.985 : 1.015;
    setLimitPriceInput((snap.price * offset).toFixed(2));
  }, [symbol, direction, snap.price]);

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
  }, [
    collateralNum,
    leverageBps,
    openMode,
    limitPriceNum,
    snap.price,
    snap.poolLiquidityUsdc,
    direction,
    assetCfg,
    state.admin.feeConfig,
  ]);

  const borrowAprPct = useMemo(() => {
    if (direction === 'LONG') {
      const utilBps = Math.round(calculateVaultUtilizationPct(state.vault) * 100);
      return calculateLongAprBps(utilBps, state.admin.longRateConfig) / 100;
    }
    return assetCfg.shortAprBps / 100;
  }, [direction, state.vault, state.admin.longRateConfig, assetCfg.shortAprBps]);

  const liquidationDistancePct = useMemo(() => {
    if (openPreview.estimatedLiqPrice <= 0 || openPreview.estimatedExecPrice <= 0) return null;
    return ((openPreview.estimatedLiqPrice - openPreview.estimatedExecPrice) / openPreview.estimatedExecPrice) * 100;
  }, [openPreview.estimatedLiqPrice, openPreview.estimatedExecPrice]);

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

  const accountSummary = useMemo(() => {
    let marginUsed = 0;
    let unrealizedPnl = 0;
    for (const p of state.positions) {
      const col =
        p.direction === 'LONG'
          ? p.collateralUsdc
          : Math.max(0, p.collateralUsdc - p.notionalEntryUsdc);
      marginUsed += col;
      const m = calculatePositionMetrics(p, state.snapshots[p.symbol].price, state.assets[p.symbol]);
      unrealizedPnl += m.unrealizedPnlUsdc;
    }
    return {
      balance: state.walletUsdcBalance,
      marginUsed,
      unrealizedPnl,
    };
  }, [state.positions, state.snapshots, state.assets, state.walletUsdcBalance]);

  const validationError = useMemo(() => {
    if (wrongNetworkSim) return t('trade.wrongNetworkError');
    if (!state.walletConnected) return t('trade.connectWalletError');
    if (!assetCfg.chainlinkEnabled && !assetCfg.twapEnabled) return t('trade.oracleStaleError');
    if (actionTab === 'OPEN') {
      if (state.admin.opensPaused) return t('trade.opensPausedError');
      if (!assetCfg.active) return t('trade.marketInactiveError');
      if (direction === 'SHORT' && !assetCfg.shortEnabled) return t('trade.shortDisabledError');
      if (collateralNum <= 0) return t('trade.enterCollateralError');
      if (collateralNum > state.walletUsdcBalance) return t('trade.exceedsBalanceError');
      if (leverageX > maxLevX + 1e-6) return t('trade.leverageAboveMaxError', { max: maxLevX.toFixed(2) });
      if (leverageX < minLevX - 1e-6) return t('trade.leverageBelowMinError', { min: minLevX.toFixed(2) });
      if (openMode === 'LIMIT' && limitPriceNum <= 0) return t('trade.invalidLimitPriceError');
    } else {
      if (!activePosition) return t('trade.noOpenPositionForSide', { direction, symbol });
      if (closeSharesNum <= 0) return t('trade.enterCloseQtyError');
      if (closeSharesNum > freeCloseShares + 1e-6) {
        return t('trade.maxClosableError', { max: formatNumber(freeCloseShares, 4) });
      }
      if (closeMode !== 'MARKET' && limitPriceNum <= 0) return t('trade.invalidTriggerPriceError');
    }
    return null;
  }, [
    wrongNetworkSim,
    state.walletConnected,
    state.admin.opensPaused,
    state.walletUsdcBalance,
    actionTab,
    assetCfg.active,
    assetCfg.shortEnabled,
    assetCfg.chainlinkEnabled,
    assetCfg.twapEnabled,
    direction,
    collateralNum,
    leverageX,
    maxLevX,
    minLevX,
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

  return {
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
    collateralNum,
    closeSharesNum,
    openPreview,
    borrowAprPct,
    liquidationDistancePct,
    closePreview,
    accountSummary,
    validationError,
    handleConfirmExecute,
  };
}
