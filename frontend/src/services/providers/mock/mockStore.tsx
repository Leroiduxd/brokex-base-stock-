import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { MARKET_LIST } from '@/config/markets';
import {
  calculateAvailableLiquidityForNewLongs,
  calculateSharePrice,
  canInstantWithdraw,
  previewLongOpen,
  previewShortOpen,
} from '@/lib/math';
import { createInitialDemoSnapshot, type DemoSnapshot } from '@/services/providers/mock/fixtures';
import { generateProtocolHistory, MARKET_BASE_PRICES } from '@/services/providers/mock/ohlcvGenerator';
import type {
  AaveCompartmentConfig,
  AssetConfig,
  FeeConfig,
  HistoricalPoint,
  LongRateConfig,
  MarketSymbol,
  OrderType,
} from '@/types/protocol';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'error' | 'info';
}

interface ActionResult {
  ok: boolean;
  message: string;
}

interface MockProtocolContextValue {
  state: DemoSnapshot;
  history: HistoricalPoint[];
  toasts: ToastMessage[];
  selectedSymbol: MarketSymbol;
  setSelectedSymbol: (symbol: MarketSymbol) => void;
  liveSimEnabled: boolean;
  toggleLiveSim: () => void;
  tickSeq: number;
  lastTickDir: Record<MarketSymbol, 'up' | 'down' | 'flat'>;
  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  toggleWalletConnection: () => void;
  resetDemo: () => void;

  // Trader actions
  openPosition: (params: {
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    marginUsdc: number;
    leverageBps: number;
    slippageBps: number;
  }) => Promise<ActionResult>;
  closePosition: (params: {
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    sharesToClose: number;
    slippageBps: number;
  }) => Promise<ActionResult>;
  requestPendingLongClose: (params: {
    symbol: MarketSymbol;
    sharesToClose: number;
    minUsdcOut: number;
    deadlineHours: number;
  }) => Promise<ActionResult>;
  executePendingClose: (id: string) => Promise<ActionResult>;
  addMargin: (symbol: MarketSymbol, direction: 'LONG' | 'SHORT', amountUsdc: number) => Promise<ActionResult>;
  createLimitOpenOrder: (params: {
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    marginUsdc: number;
    leverageBps: number;
    limitPrice: number;
    expiryHours: number;
  }) => Promise<ActionResult>;
  createCloseOrder: (params: {
    symbol: MarketSymbol;
    orderType: OrderType;
    shares: number;
    triggerPrice: number;
    maxSlippageBps: number;
    expiryHours: number;
  }) => Promise<ActionResult>;
  cancelOrder: (orderId: number) => Promise<ActionResult>;

  // Vault actions
  depositVault: (amountUsdc: number) => Promise<ActionResult>;
  instantWithdrawVault: (shares: number) => Promise<ActionResult>;
  requestVaultRedeem: (shares: number) => Promise<ActionResult>;
  processFifoWithdrawals: () => Promise<ActionResult>;
  claimFallbackWithdrawal: () => Promise<ActionResult>;

  // Admin actions
  updateAssetConfig: (symbol: MarketSymbol, patch: Partial<AssetConfig>) => void;
  updateFeeConfig: (cfg: FeeConfig) => void;
  updateLongRateConfig: (cfg: LongRateConfig) => void;
  updateVaultAaveConfig: (cfg: AaveCompartmentConfig) => void;
  updateShortAaveConfig: (cfg: AaveCompartmentConfig) => void;
  setOpensPaused: (paused: boolean) => void;
  setGlobalAaveEnabled: (enabled: boolean) => void;
  updateGovernanceAddresses: (treasury: string, operator: string) => void;
  simulateClaimRevenue: (source: 'LONG' | 'SHORT') => void;
}

const MockProtocolContext = createContext<MockProtocolContextValue | null>(null);

const SIM_DELAY_MS = 380;

function makeSimTxHash(seed: number): string {
  const hex = ((seed * 2654435761) >>> 0).toString(16).padStart(8, '0');
  return `0x${hex.slice(0, 4)}...${hex.slice(4, 8)} (sim)`;
}

export const MockProtocolProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<DemoSnapshot>(() => createInitialDemoSnapshot());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<MarketSymbol>('NVDAc');
  const [liveSimEnabled, setLiveSimEnabled] = useState(true);
  const [tickSeq, setTickSeq] = useState(0);
  const [lastTickDir, setLastTickDir] = useState<Record<MarketSymbol, 'up' | 'down' | 'flat'>>({
    NVDAc: 'flat',
    AAPLc: 'flat',
    MSFTc: 'flat',
    GOOGLc: 'flat',
    AMZNc: 'flat',
    METAc: 'flat',
    TSLAc: 'flat',
  });
  const tickCounterRef = useRef(0);
  const history = useMemo(() => generateProtocolHistory(90), []);

  const toggleLiveSim = useCallback(() => {
    setLiveSimEnabled((prev) => !prev);
  }, []);

  // Deterministic live micro-tick simulation for realistic terminal movement
  useEffect(() => {
    if (!liveSimEnabled) return;
    const interval = window.setInterval(() => {
      tickCounterRef.current += 1;
      const step = tickCounterRef.current;

      setState((prev) => {
        const nextSnapshots = { ...prev.snapshots };
        const nextDirs: Record<MarketSymbol, 'up' | 'down' | 'flat'> = {
          NVDAc: 'flat',
          AAPLc: 'flat',
          MSFTc: 'flat',
          GOOGLc: 'flat',
          AMZNc: 'flat',
          METAc: 'flat',
          TSLAc: 'flat',
        };

        for (let i = 0; i < MARKET_LIST.length; i++) {
          const sym = MARKET_LIST[i];
          const base = MARKET_BASE_PRICES[sym];
          const cur = prev.snapshots[sym];
          // Deterministic mean-reverting micro oscillation
          const wave =
            Math.sin(step * 0.65 + base.seed) * 0.0011 +
            Math.cos(step * 1.37 + i * 2.1) * 0.00075;
          const pullToAnchor = (base.price - cur.price) / base.price * 0.18;
          const nextPrice = Number(Math.max(1, cur.price * (1 + wave + pullToAnchor)).toFixed(2));
          const delta = nextPrice - cur.price;
          nextDirs[sym] = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';

          const nextChange = Number(
            (base.change24h + ((nextPrice - base.price) / base.price) * 100).toFixed(2),
          );
          nextSnapshots[sym] = {
            ...cur,
            price: nextPrice,
            change24hPct: nextChange,
            high24h: Math.max(cur.high24h, nextPrice),
            low24h: Math.min(cur.low24h, nextPrice),
            twapPrice: Number((cur.twapPrice * 0.85 + nextPrice * 0.15).toFixed(2)),
            oracleRiskPrice: Number((cur.oracleRiskPrice * 0.88 + nextPrice * 0.12).toFixed(2)),
            dexPoolVolume24hUsdc: cur.dexPoolVolume24hUsdc + Math.round(Math.abs(delta) * 4200 + 850),
          };
        }

        setLastTickDir(nextDirs);
        setTickSeq(step);
        return { ...prev, snapshots: nextSnapshots };
      });
    }, 2100);

    return () => window.clearInterval(interval);
  }, [liveSimEnabled]);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleWalletConnection = useCallback(() => {
    setState((prev) => ({ ...prev, walletConnected: !prev.walletConnected }));
  }, []);

  const resetDemo = useCallback(() => {
    setState(createInitialDemoSnapshot());
    pushToast({
      title: 'Demo Reset',
      description: 'All balances, positions, orders, vault accounting, and admin parameters restored.',
      variant: 'info',
    });
  }, [pushToast]);

  const openPosition = useCallback(
    async ({
      symbol,
      direction,
      marginUsdc,
      leverageBps,
    }: {
      symbol: MarketSymbol;
      direction: 'LONG' | 'SHORT';
      marginUsdc: number;
      leverageBps: number;
      slippageBps: number;
    }): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));

      let result: ActionResult = { ok: false, message: 'Order rejected.' };

      setState((prev) => {
        const assetCfg = prev.assets[symbol];
        const snap = prev.snapshots[symbol];
        if (!prev.walletConnected) {
          result = { ok: false, message: 'Connect demo wallet first.' };
          return prev;
        }
        if (prev.admin.opensPaused) {
          result = { ok: false, message: 'New openings are paused by protocol governance.' };
          return prev;
        }
        if (!assetCfg.active) {
          result = { ok: false, message: `${symbol} market is currently inactive.` };
          return prev;
        }
        if (direction === 'SHORT' && !assetCfg.shortEnabled) {
          result = { ok: false, message: `Shorting is disabled on ${symbol}.` };
          return prev;
        }
        if (marginUsdc <= 0 || marginUsdc > prev.walletUsdcBalance) {
          result = { ok: false, message: 'Insufficient demo USDC balance.' };
          return prev;
        }

        const preview =
          direction === 'LONG'
            ? previewLongOpen(marginUsdc, leverageBps, snap.price, snap.poolLiquidityUsdc, assetCfg, prev.admin.feeConfig)
            : previewShortOpen(marginUsdc, leverageBps, snap.price, snap.poolLiquidityUsdc, assetCfg, prev.admin.feeConfig);

        if (direction === 'LONG') {
          const availLiq = calculateAvailableLiquidityForNewLongs(prev.vault);
          if (preview.borrowedUsdc > availLiq) {
            result = { ok: false, message: 'Insufficient Vault liquidity for leveraged long borrow.' };
            return prev;
          }
        } else {
          if (preview.estimatedShares > snap.availableShortShares) {
            result = { ok: false, message: `Exceeds available borrowable ${symbol} shares for shorting.` };
            return prev;
          }
        }

        const existingIdx = prev.positions.findIndex((p) => p.symbol === symbol && p.direction === direction);
        const nextPositions = [...prev.positions];
        const now = Date.now();
        const isIncrease = existingIdx >= 0;

        if (isIncrease) {
          const cur = nextPositions[existingIdx];
          const newShares = cur.shares + preview.estimatedShares;
          const newNotional = cur.notionalEntryUsdc + preview.grossNotionalUsdc;
          const newEntryPrice = newShares > 0 ? newNotional / newShares : preview.estimatedExecPrice;
          const newCollateral =
            direction === 'LONG'
              ? cur.collateralUsdc + (marginUsdc - preview.openFeeUsdc)
              : cur.collateralUsdc + (marginUsdc - preview.openFeeUsdc) + preview.grossNotionalUsdc;
          const newDebt = direction === 'LONG' ? cur.debtUsdc + preview.borrowedUsdc : 0;
          const newWeightedApr =
            direction === 'SHORT'
              ? Math.round(
                  (cur.notionalEntryUsdc * cur.aprBps + preview.grossNotionalUsdc * assetCfg.shortAprBps) /
                    Math.max(1, newNotional),
                )
              : cur.aprBps;

          nextPositions[existingIdx] = {
            ...cur,
            shares: newShares,
            collateralUsdc: newCollateral,
            debtUsdc: newDebt,
            notionalEntryUsdc: newNotional,
            entryPrice: newEntryPrice,
            leverageBps: Math.round((newNotional / Math.max(1, newNotional - newDebt)) * 10_000),
            aprBps: newWeightedApr,
          };
        } else {
          nextPositions.unshift({
            id: `pos-${direction.toLowerCase()}-${symbol}`,
            symbol,
            direction,
            shares: preview.estimatedShares,
            reservedCloseShares: 0,
            collateralUsdc:
              direction === 'LONG'
                ? marginUsdc - preview.openFeeUsdc
                : marginUsdc - preview.openFeeUsdc + preview.grossNotionalUsdc,
            debtUsdc: direction === 'LONG' ? preview.borrowedUsdc : 0,
            notionalEntryUsdc: preview.grossNotionalUsdc,
            entryPrice: preview.estimatedExecPrice,
            leverageBps,
            accruedInterestUsdc: 0,
            aprBps: direction === 'SHORT' ? assetCfg.shortAprBps : 562,
            positionEpoch: 1,
            openedAt: now,
          });
        }

        const nextVault = { ...prev.vault };
        const nextLongAcc = { ...prev.longAccounting };
        const nextShortAcc = { ...prev.shortAccounting };
        const nextSnapshots = { ...prev.snapshots };

        if (direction === 'LONG') {
          nextVault.idleUsdc = Math.max(0, nextVault.idleUsdc - preview.borrowedUsdc + preview.lpFeeUsdc);
          nextVault.outstandingLongLoansUsdc += preview.borrowedUsdc;
          nextLongAcc.brokexLongFeeRevenueUsdc += preview.brokexFeeUsdc;
          nextLongAcc.lpLongFeeRevenueUsdc += preview.lpFeeUsdc;
          nextSnapshots[symbol] = {
            ...snap,
            longOpenInterestUsdc: snap.longOpenInterestUsdc + preview.grossNotionalUsdc,
            totalLongShares: snap.totalLongShares + preview.estimatedShares,
            availableShortShares:
              snap.availableShortShares + preview.estimatedShares * (assetCfg.maxShortBorrowBps / 10_000),
          };
        } else {
          const addedShortCollat = marginUsdc - preview.openFeeUsdc + preview.grossNotionalUsdc;
          nextShortAcc.totalShortCollateralUsdc += addedShortCollat;
          nextShortAcc.localUsdcBalance += addedShortCollat + preview.openFeeUsdc;
          nextShortAcc.shortFeeRevenueUsdc += preview.openFeeUsdc;
          nextSnapshots[symbol] = {
            ...snap,
            shortOpenInterestUsdc: snap.shortOpenInterestUsdc + preview.grossNotionalUsdc,
            totalBorrowedShares: snap.totalBorrowedShares + preview.estimatedShares,
            availableShortShares: Math.max(0, snap.availableShortShares - preview.estimatedShares),
          };
        }

        const histEntry = {
          id: `tx-${now}`,
          timestamp: now,
          symbol,
          direction,
          action: isIncrease ? ('INCREASE' as const) : ('OPEN' as const),
          shares: preview.estimatedShares,
          entryPrice: preview.estimatedExecPrice,
          exitPrice: null,
          notionalUsdc: preview.grossNotionalUsdc,
          realizedPnlUsdc: null,
          feesUsdc: preview.openFeeUsdc,
          txRef: makeSimTxHash(now),
        };

        result = {
          ok: true,
          message: `${isIncrease ? 'Increased' : 'Opened'} ${direction} ${symbol} (${preview.estimatedShares.toFixed(2)} shares @ $${preview.estimatedExecPrice.toFixed(2)})`,
        };

        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance - marginUsdc,
          positions: nextPositions,
          tradeHistory: [histEntry, ...prev.tradeHistory],
          vault: nextVault,
          longAccounting: nextLongAcc,
          shortAccounting: nextShortAcc,
          snapshots: nextSnapshots,
        };
      });

      pushToast({
        title: result.ok ? 'Order Executed (Simulated)' : 'Order Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const closePosition = useCallback(
    async ({
      symbol,
      direction,
      sharesToClose,
    }: {
      symbol: MarketSymbol;
      direction: 'LONG' | 'SHORT';
      sharesToClose: number;
      slippageBps: number;
    }): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Close failed.' };

      setState((prev) => {
        const idx = prev.positions.findIndex((p) => p.symbol === symbol && p.direction === direction);
        if (idx < 0) {
          result = { ok: false, message: `No open ${direction} position on ${symbol}.` };
          return prev;
        }
        const pos = prev.positions[idx];
        const freePositionShares = Math.max(0, pos.shares - pos.reservedCloseShares);
        if (sharesToClose <= 0 || sharesToClose > freePositionShares + 1e-6) {
          result = {
            ok: false,
            message: `Max closable shares: ${freePositionShares.toFixed(2)} (${pos.reservedCloseShares.toFixed(2)} reserved by active orders).`,
          };
          return prev;
        }

        const snap = prev.snapshots[symbol];
        const ratio = Math.min(1, sharesToClose / pos.shares);
        const isFull = ratio >= 0.9999;
        const execPrice = direction === 'LONG' ? snap.price * 0.999 : snap.price * 1.001;
        const grossValue = sharesToClose * execPrice;
        const closeFeeBps =
          direction === 'LONG' ? prev.admin.feeConfig.longCloseFeeBps : prev.admin.feeConfig.shortCloseFeeBps;
        const closeFee = (grossValue * closeFeeBps) / 10_000;

        let traderPayout = 0;
        let realizedPnl = 0;
        const nextVault = { ...prev.vault };
        const nextLongAcc = { ...prev.longAccounting };
        const nextShortAcc = { ...prev.shortAccounting };

        if (direction === 'LONG') {
          const debtRepaid = isFull ? pos.debtUsdc : pos.debtUsdc * ratio;
          const allocatedMargin = isFull ? pos.collateralUsdc : pos.collateralUsdc * ratio;
          const brokexFee = (closeFee * prev.admin.feeConfig.longCloseBrokexShareBps) / 10_000;
          const lpFee = closeFee - brokexFee;
          traderPayout = Math.max(0, grossValue - debtRepaid - closeFee);
          realizedPnl = traderPayout - allocatedMargin;

          nextVault.outstandingLongLoansUsdc = Math.max(0, nextVault.outstandingLongLoansUsdc - debtRepaid);
          nextVault.idleUsdc += debtRepaid + lpFee;
          nextLongAcc.brokexLongFeeRevenueUsdc += brokexFee;
          nextLongAcc.lpLongFeeRevenueUsdc += lpFee;
        } else {
          const allocatedCollat = isFull ? pos.collateralUsdc : pos.collateralUsdc * ratio;
          const allocatedNotional = isFull ? pos.notionalEntryUsdc : pos.notionalEntryUsdc * ratio;
          const interestDue = isFull ? pos.accruedInterestUsdc : pos.accruedInterestUsdc * ratio;
          const buybackCost = grossValue;
          const remaining = Math.max(0, allocatedCollat - buybackCost);
          const interestPaid = Math.min(remaining, interestDue);
          const feePaid = Math.min(remaining - interestPaid, closeFee);
          traderPayout = Math.max(0, remaining - interestPaid - feePaid);
          const initialMargin = Math.max(0, allocatedCollat - allocatedNotional);
          realizedPnl = traderPayout - initialMargin;

          nextShortAcc.totalShortCollateralUsdc = Math.max(0, nextShortAcc.totalShortCollateralUsdc - allocatedCollat);
          nextShortAcc.localUsdcBalance = Math.max(0, nextShortAcc.localUsdcBalance - traderPayout - buybackCost);
          nextShortAcc.shortFeeRevenueUsdc += feePaid;
          nextShortAcc.shortInterestRevenueUsdc += interestPaid;
        }

        const nextPositions = [...prev.positions];
        if (isFull) {
          nextPositions.splice(idx, 1);
        } else {
          nextPositions[idx] = {
            ...pos,
            shares: pos.shares - sharesToClose,
            collateralUsdc: pos.collateralUsdc * (1 - ratio),
            debtUsdc: pos.debtUsdc * (1 - ratio),
            notionalEntryUsdc: pos.notionalEntryUsdc * (1 - ratio),
            accruedInterestUsdc: pos.accruedInterestUsdc * (1 - ratio),
          };
        }

        const now = Date.now();
        const histEntry = {
          id: `tx-${now}`,
          timestamp: now,
          symbol,
          direction,
          action: isFull ? ('CLOSE' as const) : ('PARTIAL_CLOSE' as const),
          shares: sharesToClose,
          entryPrice: pos.entryPrice,
          exitPrice: execPrice,
          notionalUsdc: grossValue,
          realizedPnlUsdc: realizedPnl,
          feesUsdc: closeFee,
          txRef: makeSimTxHash(now),
        };

        result = {
          ok: true,
          message: `Closed ${sharesToClose.toFixed(2)} ${symbol} (${direction}) · Realized PnL: ${realizedPnl >= 0 ? '+' : '-'}$${Math.abs(realizedPnl).toFixed(2)}`,
        };

        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance + traderPayout,
          positions: nextPositions,
          tradeHistory: [histEntry, ...prev.tradeHistory],
          vault: nextVault,
          longAccounting: nextLongAcc,
          shortAccounting: nextShortAcc,
        };
      });

      pushToast({
        title: result.ok ? 'Position Closed (Simulated)' : 'Close Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const requestPendingLongClose = useCallback(
    async ({
      symbol,
      sharesToClose,
      minUsdcOut,
      deadlineHours,
    }: {
      symbol: MarketSymbol;
      sharesToClose: number;
      minUsdcOut: number;
      deadlineHours: number;
    }): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Unable to create pending close.' };

      setState((prev) => {
        const idx = prev.positions.findIndex((p) => p.symbol === symbol && p.direction === 'LONG');
        if (idx < 0) {
          result = { ok: false, message: `No open LONG position on ${symbol}.` };
          return prev;
        }
        const pos = prev.positions[idx];
        if (sharesToClose <= 0 || sharesToClose > pos.shares - pos.reservedCloseShares) {
          result = { ok: false, message: 'Requested shares exceed unreserved Long position.' };
          return prev;
        }
        const now = Date.now();
        const nextPositions = [...prev.positions];
        nextPositions[idx] = { ...pos, reservedCloseShares: pos.reservedCloseShares + sharesToClose };

        const item = {
          id: `pend-${symbol}-${now}`,
          symbol,
          requestedShares: sharesToClose,
          remainingShares: sharesToClose,
          minUsdcOut,
          deadline: now + deadlineHours * 3600_000,
          status: 'AWAITING_RECALL' as const,
          createdAt: now,
        };
        result = {
          ok: true,
          message: `Irrevocable PendingLongClose created for ${sharesToClose.toFixed(2)} ${symbol}.`,
        };
        return {
          ...prev,
          positions: nextPositions,
          pendingCloses: [item, ...prev.pendingCloses],
        };
      });

      pushToast({
        title: result.ok ? 'Pending Close Created' : 'Request Failed',
        description: result.message,
        variant: result.ok ? 'info' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const executePendingClose = useCallback(
    async (id: string): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Pending close not found.' };

      setState((prev) => {
        const item = prev.pendingCloses.find((p) => p.id === id);
        if (!item) return prev;
        const snap = prev.snapshots[item.symbol];
        const proceeds = item.remainingShares * snap.price;
        const now = Date.now();
        result = {
          ok: true,
          message: `Executed PendingLongClose for ${item.remainingShares.toFixed(2)} ${item.symbol} ($${proceeds.toFixed(2)}).`,
        };
        return {
          ...prev,
          pendingCloses: prev.pendingCloses.filter((p) => p.id !== id),
          walletUsdcBalance: prev.walletUsdcBalance + proceeds * 0.45,
          tradeHistory: [
            {
              id: `tx-${now}`,
              timestamp: now,
              symbol: item.symbol,
              direction: 'LONG',
              action: 'CLOSE',
              shares: item.remainingShares,
              entryPrice: snap.price * 0.96,
              exitPrice: snap.price,
              notionalUsdc: proceeds,
              realizedPnlUsdc: proceeds * 0.038,
              feesUsdc: proceeds * 0.001,
              txRef: makeSimTxHash(now),
            },
            ...prev.tradeHistory,
          ],
        };
      });

      pushToast({
        title: result.ok ? 'Pending Close Executed (Simulated)' : 'Execution Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const addMargin = useCallback(
    async (symbol: MarketSymbol, direction: 'LONG' | 'SHORT', amountUsdc: number): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Unable to add margin.' };

      setState((prev) => {
        if (amountUsdc <= 0 || amountUsdc > prev.walletUsdcBalance) {
          result = { ok: false, message: 'Insufficient demo USDC balance.' };
          return prev;
        }
        const idx = prev.positions.findIndex((p) => p.symbol === symbol && p.direction === direction);
        if (idx < 0) return prev;

        const pos = prev.positions[idx];
        const nextPositions = [...prev.positions];
        const nextVault = { ...prev.vault };
        const nextShortAcc = { ...prev.shortAccounting };
        let actualUsed = amountUsdc;

        if (direction === 'LONG') {
          const repaid = Math.min(amountUsdc, pos.debtUsdc);
          actualUsed = repaid;
          nextPositions[idx] = {
            ...pos,
            debtUsdc: pos.debtUsdc - repaid,
            collateralUsdc: pos.collateralUsdc + repaid,
          };
          nextVault.outstandingLongLoansUsdc = Math.max(0, nextVault.outstandingLongLoansUsdc - repaid);
          nextVault.idleUsdc += repaid;
        } else {
          nextPositions[idx] = {
            ...pos,
            collateralUsdc: pos.collateralUsdc + amountUsdc,
          };
          nextShortAcc.totalShortCollateralUsdc += amountUsdc;
          nextShortAcc.localUsdcBalance += amountUsdc;
        }

        const now = Date.now();
        result = {
          ok: true,
          message: `Added $${actualUsed.toFixed(2)} margin to ${direction} ${symbol}.`,
        };

        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance - actualUsed,
          positions: nextPositions,
          vault: nextVault,
          shortAccounting: nextShortAcc,
          tradeHistory: [
            {
              id: `tx-${now}`,
              timestamp: now,
              symbol,
              direction,
              action: 'ADD_MARGIN',
              shares: pos.shares,
              entryPrice: pos.entryPrice,
              exitPrice: null,
              notionalUsdc: actualUsed,
              realizedPnlUsdc: null,
              feesUsdc: 0,
              txRef: makeSimTxHash(now),
            },
            ...prev.tradeHistory,
          ],
        };
      });

      pushToast({
        title: result.ok ? 'Margin Added (Simulated)' : 'Add Margin Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const createLimitOpenOrder = useCallback(
    async ({
      symbol,
      direction,
      marginUsdc,
      leverageBps,
      limitPrice,
      expiryHours,
    }: {
      symbol: MarketSymbol;
      direction: 'LONG' | 'SHORT';
      marginUsdc: number;
      leverageBps: number;
      limitPrice: number;
      expiryHours: number;
    }): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Could not create limit order.' };

      setState((prev) => {
        if (marginUsdc <= 0 || marginUsdc > prev.walletUsdcBalance) {
          result = { ok: false, message: 'Insufficient demo USDC balance for escrow.' };
          return prev;
        }
        const orderId = prev.nextOrderId;
        const now = Date.now();
        const orderType: OrderType = direction === 'LONG' ? 'LIMIT_OPEN_LONG' : 'LIMIT_OPEN_SHORT';
        result = {
          ok: true,
          message: `Created #${orderId} ${orderType.replaceAll('_', ' ')} on ${symbol} @ $${limitPrice.toFixed(2)}.`,
        };
        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance - marginUsdc,
          nextOrderId: orderId + 1,
          orders: [
            {
              orderId,
              symbol,
              orderType,
              direction,
              triggerPrice: limitPrice,
              amount: marginUsdc,
              amountUnit: 'USDC',
              leverageBps,
              maxSlippageBps: 0,
              expiry: expiryHours > 0 ? now + expiryHours * 3600_000 : null,
              status: 'ACTIVE',
              createdAt: now,
            },
            ...prev.orders,
          ],
        };
      });

      pushToast({
        title: result.ok ? 'Limit Order Placed' : 'Order Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const createCloseOrder = useCallback(
    async ({
      symbol,
      orderType,
      shares,
      triggerPrice,
      maxSlippageBps,
      expiryHours,
    }: {
      symbol: MarketSymbol;
      orderType: OrderType;
      shares: number;
      triggerPrice: number;
      maxSlippageBps: number;
      expiryHours: number;
    }): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Could not create close order.' };

      setState((prev) => {
        const direction = orderType.includes('LONG') ? 'LONG' : 'SHORT';
        const idx = prev.positions.findIndex((p) => p.symbol === symbol && p.direction === direction);
        if (idx < 0) {
          result = { ok: false, message: `No open ${direction} position on ${symbol}.` };
          return prev;
        }
        const pos = prev.positions[idx];
        const free = pos.shares - pos.reservedCloseShares;
        if (shares <= 0 || shares > free + 1e-6) {
          result = { ok: false, message: `Exceeds unreserved position size (${free.toFixed(2)} shares).` };
          return prev;
        }
        const orderId = prev.nextOrderId;
        const now = Date.now();
        const nextPositions = [...prev.positions];
        nextPositions[idx] = { ...pos, reservedCloseShares: pos.reservedCloseShares + shares };

        result = {
          ok: true,
          message: `Placed #${orderId} ${orderType.replaceAll('_', ' ')} (${shares.toFixed(2)} ${symbol} @ $${triggerPrice.toFixed(2)}).`,
        };
        return {
          ...prev,
          nextOrderId: orderId + 1,
          positions: nextPositions,
          orders: [
            {
              orderId,
              symbol,
              orderType,
              direction,
              triggerPrice,
              amount: shares,
              amountUnit: 'SHARES',
              leverageBps: 0,
              maxSlippageBps,
              expiry: expiryHours > 0 ? now + expiryHours * 3600_000 : null,
              status: 'ACTIVE',
              createdAt: now,
            },
            ...prev.orders,
          ],
        };
      });

      pushToast({
        title: result.ok ? 'Close Order Placed' : 'Order Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const cancelOrder = useCallback(
    async (orderId: number): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, 240));
      let result: ActionResult = { ok: false, message: 'Order not found.' };

      setState((prev) => {
        const ord = prev.orders.find((o) => o.orderId === orderId && o.status === 'ACTIVE');
        if (!ord) return prev;

        let refund = 0;
        const nextPositions = [...prev.positions];
        if (ord.amountUnit === 'USDC') {
          refund = ord.amount;
        } else {
          const idx = nextPositions.findIndex((p) => p.symbol === ord.symbol && p.direction === ord.direction);
          if (idx >= 0) {
            nextPositions[idx] = {
              ...nextPositions[idx],
              reservedCloseShares: Math.max(0, nextPositions[idx].reservedCloseShares - ord.amount),
            };
          }
        }

        result = { ok: true, message: `Cancelled order #${orderId}.` };
        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance + refund,
          positions: nextPositions,
          orders: prev.orders.filter((o) => o.orderId !== orderId),
        };
      });

      pushToast({
        title: result.ok ? 'Order Cancelled' : 'Cancel Failed',
        description: result.message,
        variant: result.ok ? 'info' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  // Vault Actions
  const depositVault = useCallback(
    async (amountUsdc: number): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Deposit failed.' };

      setState((prev) => {
        if (amountUsdc <= 0 || amountUsdc > prev.walletUsdcBalance) {
          result = { ok: false, message: 'Insufficient demo USDC balance.' };
          return prev;
        }
        const sharePrice = calculateSharePrice(prev.vault);
        const mintedShares = amountUsdc / sharePrice;
        result = {
          ok: true,
          message: `Deposited $${amountUsdc.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDC → received ${mintedShares.toFixed(4)} brkUSDC.`,
        };
        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance - amountUsdc,
          vault: {
            ...prev.vault,
            idleUsdc: prev.vault.idleUsdc + amountUsdc,
            totalSupplyShares: prev.vault.totalSupplyShares + mintedShares,
            userBrkUsdcBalance: prev.vault.userBrkUsdcBalance + mintedShares,
          },
        };
      });

      pushToast({
        title: result.ok ? 'Vault Deposit Confirmed (Simulated)' : 'Deposit Failed',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const instantWithdrawVault = useCallback(
    async (shares: number): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Instant withdrawal failed.' };

      setState((prev) => {
        if (!canInstantWithdraw(prev.vault)) {
          result = {
            ok: false,
            message: 'QueueNotEmpty: Instant withdrawals require an empty FIFO queue. Use Request Withdrawal instead.',
          };
          return prev;
        }
        if (shares <= 0 || shares > prev.vault.userBrkUsdcBalance) {
          result = { ok: false, message: 'Insufficient brkUSDC balance.' };
          return prev;
        }
        const sharePrice = calculateSharePrice(prev.vault);
        const usdcOut = shares * sharePrice;
        if (usdcOut > prev.vault.idleUsdc + prev.vault.aaveSuppliedUsdc) {
          result = { ok: false, message: 'Insufficient instant Vault liquidity.' };
          return prev;
        }
        let nextIdle = prev.vault.idleUsdc;
        let nextAave = prev.vault.aaveSuppliedUsdc;
        if (nextIdle >= usdcOut) {
          nextIdle -= usdcOut;
        } else {
          const fromAave = usdcOut - nextIdle;
          nextIdle = 0;
          nextAave -= fromAave;
        }
        result = {
          ok: true,
          message: `Instantly redeemed ${shares.toFixed(4)} brkUSDC for $${usdcOut.toFixed(2)} USDC.`,
        };
        return {
          ...prev,
          walletUsdcBalance: prev.walletUsdcBalance + usdcOut,
          vault: {
            ...prev.vault,
            idleUsdc: nextIdle,
            aaveSuppliedUsdc: nextAave,
            totalSupplyShares: prev.vault.totalSupplyShares - shares,
            userBrkUsdcBalance: prev.vault.userBrkUsdcBalance - shares,
          },
        };
      });

      pushToast({
        title: result.ok ? 'Instant Withdrawal Settled' : 'Withdrawal Blocked',
        description: result.message,
        variant: result.ok ? 'success' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const requestVaultRedeem = useCallback(
    async (shares: number): Promise<ActionResult> => {
      await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
      let result: ActionResult = { ok: false, message: 'Request failed.' };

      setState((prev) => {
        if (shares <= 0 || shares > prev.vault.userBrkUsdcBalance) {
          result = { ok: false, message: 'Insufficient brkUSDC balance.' };
          return prev;
        }
        const sharePrice = calculateSharePrice(prev.vault);
        const reqId = prev.nextQueueId;
        const estUsdc = shares * sharePrice;
        result = {
          ok: true,
          message: `Created FIFO Withdrawal Request #${reqId} for ${shares.toFixed(4)} brkUSDC (~$${estUsdc.toFixed(2)}).`,
        };
        return {
          ...prev,
          nextQueueId: reqId + 1,
          vault: {
            ...prev.vault,
            userBrkUsdcBalance: prev.vault.userBrkUsdcBalance - shares,
            withdrawalQueue: [
              {
                requestId: reqId,
                owner: prev.walletAddress,
                isCurrentUser: true,
                requestedAt: Date.now(),
                originalShares: shares,
                sharesRemaining: shares,
                originalUsdcEstimate: estUsdc,
                usdcPaid: 0,
                status: 'PENDING',
              },
              ...prev.vault.withdrawalQueue,
            ],
          },
        };
      });

      pushToast({
        title: result.ok ? 'FIFO Withdrawal Queued' : 'Request Failed',
        description: result.message,
        variant: result.ok ? 'info' : 'error',
      });
      return result;
    },
    [pushToast],
  );

  const processFifoWithdrawals = useCallback(async (): Promise<ActionResult> => {
    await new Promise((r) => setTimeout(r, SIM_DELAY_MS));
    let result: ActionResult = { ok: false, message: 'No pending FIFO requests to process.' };

    setState((prev) => {
      const sharePrice = calculateSharePrice(prev.vault);
      const activeRequests = prev.vault.withdrawalQueue
        .filter((q) => q.status === 'PENDING' || q.status === 'PARTIALLY_FILLED')
        .sort((a, b) => a.requestId - b.requestId);

      if (activeRequests.length === 0) return prev;

      let available = prev.vault.idleUsdc;
      let totalBurned = 0;
      let totalPaid = 0;
      let userPaid = 0;
      const updates = new Map<number, typeof activeRequests[number]>();

      for (const req of activeRequests) {
        if (available <= 1) break;
        const owed = req.sharesRemaining * sharePrice;
        if (available >= owed) {
          available -= owed;
          totalBurned += req.sharesRemaining;
          totalPaid += owed;
          if (req.isCurrentUser) userPaid += owed;
          updates.set(req.requestId, {
            ...req,
            sharesRemaining: 0,
            usdcPaid: req.usdcPaid + owed,
            status: 'COMPLETED',
          });
        } else {
          const sharesFill = available / sharePrice;
          totalBurned += sharesFill;
          totalPaid += available;
          if (req.isCurrentUser) userPaid += available;
          updates.set(req.requestId, {
            ...req,
            sharesRemaining: Math.max(0, req.sharesRemaining - sharesFill),
            usdcPaid: req.usdcPaid + available,
            status: 'PARTIALLY_FILLED',
          });
          available = 0;
          break;
        }
      }

      result = {
        ok: true,
        message: `Keeper processed ${updates.size} FIFO request(s) · Paid $${totalPaid.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDC.`,
      };

      return {
        ...prev,
        walletUsdcBalance: prev.walletUsdcBalance + userPaid,
        vault: {
          ...prev.vault,
          idleUsdc: available,
          totalSupplyShares: Math.max(0, prev.vault.totalSupplyShares - totalBurned),
          withdrawalQueue: prev.vault.withdrawalQueue.map((q) => updates.get(q.requestId) ?? q),
        },
      };
    });

    pushToast({
      title: result.ok ? 'FIFO Queue Processed' : 'Queue Idle',
      description: result.message,
      variant: result.ok ? 'success' : 'info',
    });
    return result;
  }, [pushToast]);

  const claimFallbackWithdrawal = useCallback(async (): Promise<ActionResult> => {
    await new Promise((r) => setTimeout(r, 280));
    let result: ActionResult = { ok: false, message: 'Nothing to claim.' };

    setState((prev) => {
      const amount = prev.vault.userClaimableFallbackUsdc;
      if (amount <= 0) return prev;
      result = { ok: true, message: `Claimed $${amount.toFixed(2)} USDC from push-to-pull fallback bucket.` };
      return {
        ...prev,
        walletUsdcBalance: prev.walletUsdcBalance + amount,
        vault: {
          ...prev.vault,
          userClaimableFallbackUsdc: 0,
          totalUnclaimedFallbackUsdc: Math.max(0, prev.vault.totalUnclaimedFallbackUsdc - amount),
          withdrawalQueue: prev.vault.withdrawalQueue.map((q) =>
            q.isCurrentUser && q.status === 'CLAIMABLE' ? { ...q, status: 'COMPLETED' } : q,
          ),
        },
      };
    });

    pushToast({
      title: result.ok ? 'Fallback Payout Claimed' : 'Nothing Claimable',
      description: result.message,
      variant: result.ok ? 'success' : 'info',
    });
    return result;
  }, [pushToast]);

  // Admin Mutations
  const updateAssetConfig = useCallback(
    (symbol: MarketSymbol, patch: Partial<AssetConfig>) => {
      setState((prev) => ({
        ...prev,
        assets: {
          ...prev.assets,
          [symbol]: { ...prev.assets[symbol], ...patch },
        },
      }));
      pushToast({
        title: `Market Updated (${symbol})`,
        description: 'Simulated BrokexRegistry configuration saved.',
        variant: 'success',
      });
    },
    [pushToast],
  );

  const updateFeeConfig = useCallback(
    (cfg: FeeConfig) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, feeConfig: cfg } }));
      pushToast({ title: 'Fee Configuration Updated', description: 'Simulated setFeeConfig() applied.', variant: 'success' });
    },
    [pushToast],
  );

  const updateLongRateConfig = useCallback(
    (cfg: LongRateConfig) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, longRateConfig: cfg } }));
      pushToast({ title: 'Long Rate Curve Updated', description: 'Simulated setLongRateConfig() applied.', variant: 'success' });
    },
    [pushToast],
  );

  const updateVaultAaveConfig = useCallback(
    (cfg: AaveCompartmentConfig) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, vaultAaveConfig: cfg } }));
      pushToast({ title: 'Vault Aave Compartment Updated', description: 'Independent Vault Aave parameters updated.', variant: 'success' });
    },
    [pushToast],
  );

  const updateShortAaveConfig = useCallback(
    (cfg: AaveCompartmentConfig) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, shortAaveConfig: cfg } }));
      pushToast({ title: 'ShortManager Aave Compartment Updated', description: 'Independent ShortManager Aave parameters updated.', variant: 'success' });
    },
    [pushToast],
  );

  const setOpensPaused = useCallback(
    (paused: boolean) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, opensPaused: paused } }));
      pushToast({
        title: paused ? 'New Openings Paused' : 'New Openings Resumed',
        description: 'Simulated BrokexRegistry.setOpensPaused() executed.',
        variant: 'info',
      });
    },
    [pushToast],
  );

  const setGlobalAaveEnabled = useCallback(
    (enabled: boolean) => {
      setState((prev) => ({ ...prev, admin: { ...prev.admin, globalAaveEnabled: enabled } }));
      pushToast({
        title: enabled ? 'Global Aave Enabled' : 'Global Aave Disabled',
        description: 'Simulated setGlobalAaveEnabled() applied.',
        variant: 'info',
      });
    },
    [pushToast],
  );

  const updateGovernanceAddresses = useCallback(
    (treasury: string, operator: string) => {
      setState((prev) => ({
        ...prev,
        admin: { ...prev.admin, treasuryAddress: treasury, operatorAddress: operator },
      }));
      pushToast({ title: 'Governance Roles Updated', description: 'Simulated treasury/operator addresses updated.', variant: 'success' });
    },
    [pushToast],
  );

  const simulateClaimRevenue = useCallback(
    (source: 'LONG' | 'SHORT') => {
      setState((prev) => {
        if (source === 'LONG') {
          const amt = prev.longAccounting.brokexLongFeeRevenueUsdc;
          if (amt <= 0) return prev;
          pushToast({
            title: 'LongManager Revenue Claimed',
            description: `Transferred $${amt.toFixed(2)} BROKEX long fees to Treasury (LP NAV unaffected).`,
            variant: 'success',
          });
          return {
            ...prev,
            longAccounting: { ...prev.longAccounting, brokexLongFeeRevenueUsdc: 0 },
          };
        }
        const totalSmAssets = prev.shortAccounting.localUsdcBalance + prev.shortAccounting.aaveSuppliedUsdc;
        const claimable = Math.max(0, totalSmAssets - prev.shortAccounting.totalShortCollateralUsdc);
        if (claimable <= 0) return prev;
        pushToast({
          title: 'ShortManager Revenue Claimed',
          description: `Transferred $${claimable.toFixed(2)} surplus to Treasury (short collateral principal ring-fenced).`,
          variant: 'success',
        });
        return {
          ...prev,
          shortAccounting: {
            ...prev.shortAccounting,
            localUsdcBalance: Math.max(0, prev.shortAccounting.localUsdcBalance - claimable),
            shortFeeRevenueUsdc: 0,
            shortInterestRevenueUsdc: 0,
            shortAaveYieldUsdc: 0,
          },
        };
      });
    },
    [pushToast],
  );

  const value = useMemo<MockProtocolContextValue>(
    () => ({
      state,
      history,
      toasts,
      selectedSymbol,
      setSelectedSymbol,
      liveSimEnabled,
      toggleLiveSim,
      tickSeq,
      lastTickDir,
      dismissToast,
      pushToast,
      toggleWalletConnection,
      resetDemo,
      openPosition,
      closePosition,
      requestPendingLongClose,
      executePendingClose,
      addMargin,
      createLimitOpenOrder,
      createCloseOrder,
      cancelOrder,
      depositVault,
      instantWithdrawVault,
      requestVaultRedeem,
      processFifoWithdrawals,
      claimFallbackWithdrawal,
      updateAssetConfig,
      updateFeeConfig,
      updateLongRateConfig,
      updateVaultAaveConfig,
      updateShortAaveConfig,
      setOpensPaused,
      setGlobalAaveEnabled,
      updateGovernanceAddresses,
      simulateClaimRevenue,
    }),
    [
      state,
      history,
      toasts,
      selectedSymbol,
      liveSimEnabled,
      toggleLiveSim,
      tickSeq,
      lastTickDir,
      dismissToast,
      pushToast,
      toggleWalletConnection,
      resetDemo,
      openPosition,
      closePosition,
      requestPendingLongClose,
      executePendingClose,
      addMargin,
      createLimitOpenOrder,
      createCloseOrder,
      cancelOrder,
      depositVault,
      instantWithdrawVault,
      requestVaultRedeem,
      processFifoWithdrawals,
      claimFallbackWithdrawal,
      updateAssetConfig,
      updateFeeConfig,
      updateLongRateConfig,
      updateVaultAaveConfig,
      updateShortAaveConfig,
      setOpensPaused,
      setGlobalAaveEnabled,
      updateGovernanceAddresses,
      simulateClaimRevenue,
    ],
  );

  return <MockProtocolContext.Provider value={value}>{children}</MockProtocolContext.Provider>;
};

export function useMockProtocol(): MockProtocolContextValue {
  const ctx = useContext(MockProtocolContext);
  if (!ctx) throw new Error('useMockProtocol must be used inside MockProtocolProvider');
  return ctx;
}
