import {
  PROTOCOL_CONSTANTS,
  type AssetConfig,
  type FeeConfig,
  type LongRateConfig,
  type TraderPosition,
  type VaultState,
} from '@/types/protocol';

const { BPS } = PROTOCOL_CONSTANTS;

/**
 * Exact BrokexVault gross assets (idle + Aave V4 Vault compartment + outstanding Long receivables).
 */
export function calculateVaultGrossAssets(vault: VaultState): number {
  return vault.idleUsdc + vault.aaveSuppliedUsdc + vault.outstandingLongLoansUsdc;
}

/**
 * Exact BrokexVault.totalAssets() NAV formula:
 * NAV = idleUsdc + aaveSuppliedUsdc + outstandingLongLoansUsdc
 * Strictly excludes ShortManager collateral, ShortManager Aave yield, unclaimed fallback USDC, and BROKEX fee revenue.
 */
export function calculateVaultNav(vault: VaultState): number {
  return Math.max(0, calculateVaultGrossAssets(vault));
}

/**
 * Share price (USDC per 1.0 brkUSDC share).
 * Note: on-chain USDC = 6 decimals, brkUSDC = 9 decimals (_decimalsOffset = 3).
 * In display units, sharePrice = NAV / totalSupplyShares.
 */
export function calculateSharePrice(vault: VaultState): number {
  if (vault.totalSupplyShares <= 0) return 1.0;
  return calculateVaultNav(vault) / vault.totalSupplyShares;
}

export function calculateVaultUtilizationPct(vault: VaultState): number {
  const gross = calculateVaultGrossAssets(vault);
  if (gross <= 0) return 0;
  return Math.min(100, (vault.outstandingLongLoansUsdc / gross) * 100);
}

export function calculateQueuedWithdrawalAssets(vault: VaultState): number {
  const sharePrice = calculateSharePrice(vault);
  const totalQueuedShares = vault.withdrawalQueue
    .filter((q) => q.status === 'PENDING' || q.status === 'PARTIALLY_FILLED')
    .reduce((sum, q) => sum + q.sharesRemaining, 0);
  return totalQueuedShares * sharePrice;
}

export function calculateAvailableLiquidityForNewLongs(vault: VaultState): number {
  const instantLiquid = vault.idleUsdc + vault.aaveSuppliedUsdc;
  const reservedFifo = calculateQueuedWithdrawalAssets(vault);
  return Math.max(0, instantLiquid - reservedFifo);
}

export function canInstantWithdraw(vault: VaultState): boolean {
  return !vault.withdrawalQueue.some(
    (q) => (q.status === 'PENDING' || q.status === 'PARTIALLY_FILLED') && q.sharesRemaining > 0,
  );
}

/**
 * Exact kinked Long APR curve from LongManager.currentLongAprBps()
 */
export function calculateLongAprBps(utilizationBps: number, rateCfg: LongRateConfig): number {
  const u = Math.max(0, Math.min(BPS, utilizationBps));
  if (u <= rateCfg.optimalUtilizationBps) {
    return (
      rateCfg.minAprBps +
      ((rateCfg.optimalAprBps - rateCfg.minAprBps) * u) / rateCfg.optimalUtilizationBps
    );
  }
  const excess = u - rateCfg.optimalUtilizationBps;
  const denom = BPS - rateCfg.optimalUtilizationBps;
  return rateCfg.optimalAprBps + ((rateCfg.maxAprBps - rateCfg.optimalAprBps) * excess) / denom;
}

/**
 * Preview Long Open matching LongManager._prepareLongOpen & _recordLongOpen
 */
export interface OpenOrderPreview {
  collateralUsdc: number;
  borrowedUsdc: number;
  grossNotionalUsdc: number;
  openFeeUsdc: number;
  brokexFeeUsdc: number;
  lpFeeUsdc: number;
  netSwapUsdc: number;
  estimatedShares: number;
  estimatedExecPrice: number;
  estimatedImpactPct: number;
  estimatedLiqPrice: number;
  resultingLtvPct: number | null;
}

export function previewLongOpen(
  marginUsdc: number,
  leverageBps: number,
  markPrice: number,
  poolLiquidityUsdc: number,
  assetCfg: AssetConfig,
  feeCfg: FeeConfig,
): OpenOrderPreview {
  const borrowedUsdc = (marginUsdc * (leverageBps - BPS)) / BPS;
  const grossNotionalUsdc = marginUsdc + borrowedUsdc;
  const openFeeUsdc = (grossNotionalUsdc * feeCfg.longOpenFeeBps) / BPS;
  const brokexFeeUsdc = (openFeeUsdc * feeCfg.longOpenBrokexShareBps) / BPS;
  const lpFeeUsdc = openFeeUsdc - brokexFeeUsdc;
  const netSwapUsdc = Math.max(0, grossNotionalUsdc - openFeeUsdc);

  // Realistic simulated Aerodrome CL execution price impact
  const impactRatio = poolLiquidityUsdc > 0 ? Math.min(0.03, (netSwapUsdc / poolLiquidityUsdc) * 0.45) : 0.0025;
  const estimatedExecPrice = markPrice * (1 + impactRatio);
  const estimatedShares = estimatedExecPrice > 0 ? netSwapUsdc / estimatedExecPrice : 0;

  const estimatedLiqPrice =
    borrowedUsdc > 0 && estimatedShares > 0
      ? (borrowedUsdc * BPS) / (estimatedShares * assetCfg.longLiqLtvBps)
      : 0;
  const posValue = estimatedShares * estimatedExecPrice;
  const resultingLtvPct = posValue > 0 ? (borrowedUsdc / posValue) * 100 : 0;

  return {
    collateralUsdc: marginUsdc,
    borrowedUsdc,
    grossNotionalUsdc,
    openFeeUsdc,
    brokexFeeUsdc,
    lpFeeUsdc,
    netSwapUsdc,
    estimatedShares,
    estimatedExecPrice,
    estimatedImpactPct: impactRatio * 100,
    estimatedLiqPrice,
    resultingLtvPct,
  };
}

/**
 * Preview Short Open matching ShortManager._executeOpenShort
 */
export function previewShortOpen(
  marginUsdc: number,
  leverageBps: number,
  markPrice: number,
  poolLiquidityUsdc: number,
  assetCfg: AssetConfig,
  feeCfg: FeeConfig,
): OpenOrderPreview {
  const grossNotionalUsdc = (marginUsdc * leverageBps) / BPS;
  const openFeeUsdc = (grossNotionalUsdc * feeCfg.shortOpenFeeBps) / BPS;
  const impactRatio =
    poolLiquidityUsdc > 0 ? Math.min(0.03, (grossNotionalUsdc / poolLiquidityUsdc) * 0.45) : 0.0025;
  const estimatedExecPrice = markPrice * (1 - impactRatio);
  const estimatedShares = estimatedExecPrice > 0 ? grossNotionalUsdc / estimatedExecPrice : 0;
  const totalShortCollateral = Math.max(0, marginUsdc - openFeeUsdc) + grossNotionalUsdc;

  const estimatedLiqPrice =
    estimatedShares > 0
      ? (totalShortCollateral * BPS) / (estimatedShares * (BPS + assetCfg.shortLiqMarginBps))
      : 0;

  return {
    collateralUsdc: marginUsdc,
    borrowedUsdc: 0,
    grossNotionalUsdc,
    openFeeUsdc,
    brokexFeeUsdc: openFeeUsdc, // 100% BROKEX
    lpFeeUsdc: 0,
    netSwapUsdc: grossNotionalUsdc,
    estimatedShares,
    estimatedExecPrice,
    estimatedImpactPct: impactRatio * 100,
    estimatedLiqPrice,
    resultingLtvPct: null,
  };
}

/**
 * Position metrics (mark value, unrealized PnL, health factor, liquidation price)
 */
export interface PositionMetrics {
  positionValueUsdc: number;
  unrealizedPnlUsdc: number;
  unrealizedPnlPct: number;
  liquidationPrice: number;
  healthFactor: number;
  ltvOrMarginPct: number;
  effectiveLeverage: number;
}

export function calculatePositionMetrics(
  pos: TraderPosition,
  markPrice: number,
  assetCfg: AssetConfig,
): PositionMetrics {
  const positionValueUsdc = pos.shares * markPrice;

  if (pos.direction === 'LONG') {
    const equity = positionValueUsdc - pos.debtUsdc;
    const unrealizedPnlUsdc = equity - pos.collateralUsdc;
    const unrealizedPnlPct = pos.collateralUsdc > 0 ? (unrealizedPnlUsdc / pos.collateralUsdc) * 100 : 0;
    const liquidationPrice =
      pos.debtUsdc > 0 && pos.shares > 0
        ? (pos.debtUsdc * BPS) / (pos.shares * assetCfg.longLiqLtvBps)
        : 0;
    const healthFactor =
      pos.debtUsdc > 0
        ? (positionValueUsdc * (assetCfg.longLiqLtvBps / BPS)) / pos.debtUsdc
        : 99;
    const ltvPct = positionValueUsdc > 0 ? (pos.debtUsdc / positionValueUsdc) * 100 : 0;
    const effectiveLeverage = equity > 0 ? positionValueUsdc / equity : 0;

    return {
      positionValueUsdc,
      unrealizedPnlUsdc,
      unrealizedPnlPct,
      liquidationPrice,
      healthFactor,
      ltvOrMarginPct: ltvPct,
      effectiveLeverage,
    };
  }

  // SHORT
  const buybackValueUsdc = positionValueUsdc;
  const remainingEquity = Math.max(0, pos.collateralUsdc - buybackValueUsdc - pos.accruedInterestUsdc);
  const initialMargin = Math.max(1, pos.collateralUsdc - pos.notionalEntryUsdc);
  const unrealizedPnlUsdc = remainingEquity - initialMargin;
  const unrealizedPnlPct = initialMargin > 0 ? (unrealizedPnlUsdc / initialMargin) * 100 : 0;
  const reqBacking = buybackValueUsdc * ((BPS + assetCfg.shortLiqMarginBps) / BPS) + pos.accruedInterestUsdc;
  const healthFactor = reqBacking > 0 ? pos.collateralUsdc / reqBacking : 99;
  const netCollat = Math.max(0, pos.collateralUsdc - pos.accruedInterestUsdc);
  const liquidationPrice =
    pos.shares > 0 ? (netCollat * BPS) / (pos.shares * (BPS + assetCfg.shortLiqMarginBps)) : 0;
  const marginRatioPct = buybackValueUsdc > 0 ? (remainingEquity / buybackValueUsdc) * 100 : 0;
  const effectiveLeverage = remainingEquity > 0 ? buybackValueUsdc / remainingEquity : 0;

  return {
    positionValueUsdc: buybackValueUsdc,
    unrealizedPnlUsdc,
    unrealizedPnlPct,
    liquidationPrice,
    healthFactor,
    ltvOrMarginPct: marginRatioPct,
    effectiveLeverage,
  };
}

export function formatUsd(value: number, decimals = 2): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatCompactUsd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return formatUsd(value, 2);
}

export function formatNumber(value: number, decimals = 2): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPct(value: number, showSign = false, decimals = 2): string {
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function shortenAddress(addr: string | null): string {
  if (!addr) return 'Not configured';
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
