export const PROTOCOL_CONSTANTS = {
  BPS: 10_000,
  USDC_DECIMALS: 6,
  BRK_USDC_DECIMALS: 9,
  STOCK_DECIMALS: 8,
  PRICE_DECIMALS: 18,
  MAX_ASSETS: 32,
  MAX_FIFO_BATCH: 50,
  BASE_CHAIN_ID: 8453,
} as const;

export type OrderType =
  | 'LIMIT_OPEN_LONG'
  | 'LIMIT_OPEN_SHORT'
  | 'LIMIT_CLOSE_LONG'
  | 'LIMIT_CLOSE_SHORT'
  | 'STOP_LOSS_LONG'
  | 'TAKE_PROFIT_LONG'
  | 'STOP_LOSS_SHORT'
  | 'TAKE_PROFIT_SHORT';

export type MarketSymbol =
  | 'NVDAc'
  | 'AAPLc'
  | 'MSFTc'
  | 'GOOGLc'
  | 'AMZNc'
  | 'METAc'
  | 'TSLAc';

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1D';

export type VaultRange = '24H' | '7D' | '30D' | '90D' | 'ALL';

export interface AssetConfig {
  symbol: MarketSymbol;
  name: string;
  logoPath: string;
  assetAddress: string;
  poolAddress: string | null;
  verifiedPool: boolean;
  chainlinkFeed: string | null;
  chainlinkDescription: string | null;
  chainlinkMaxAge: number;
  twapWindowSeconds: number;
  maxDeviationBps: number;
  minLeverageBps: number;
  maxLongLeverageBps: number;
  maxShortLeverageBps: number;
  longMaxLtvBps: number;
  longLiqLtvBps: number;
  shortLiqMarginBps: number;
  shortAprBps: number;
  maxShortBorrowBps: number;
  provisionHaircutBps: number;
  maxLiquidationSlippageBps: number;
  assetDecimals: number;
  feedDecimals: number;
  usdcIsToken0: boolean;
  active: boolean;
  longEnabled: boolean;
  shortEnabled: boolean;
  chainlinkEnabled: boolean;
  twapEnabled: boolean;
}

export interface FeeConfig {
  longOpenFeeBps: number;
  longCloseFeeBps: number;
  longOpenBrokexShareBps: number;
  longCloseBrokexShareBps: number;
  shortOpenFeeBps: number;
  shortCloseFeeBps: number;
}

export interface LongRateConfig {
  minAprBps: number;
  optimalAprBps: number;
  maxAprBps: number;
  optimalUtilizationBps: number;
}

export interface AaveCompartmentConfig {
  enabled: boolean;
  localReserveBps: number;
  maxUtilStopDepositBps: number;
  criticalUtilWithdrawBps: number;
  minDepositUsdc: number;
}

export interface MarketSnapshot {
  symbol: MarketSymbol;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  dexPoolVolume24hUsdc: number;
  poolLiquidityUsdc: number;
  txCount24h: number;
  longOpenInterestUsdc: number;
  shortOpenInterestUsdc: number;
  totalLongShares: number;
  totalBorrowedShares: number;
  availableShortShares: number;
  oracleRiskPrice: number;
  chainlinkPrice: number | null;
  chainlinkUpdatedAgoSec: number | null;
  twapPrice: number;
}

export interface OhlcvCandle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // DEX pool volume in USDC
}

export interface PoolDepthLevel {
  price: number;
  sizeUsdc: number;
  cumulativeUsdc: number;
}

export interface PoolDepth {
  symbol: MarketSymbol;
  bids: PoolDepthLevel[];
  asks: PoolDepthLevel[];
  midPrice: number;
}

export interface TraderPosition {
  id: string;
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  shares: number;
  reservedCloseShares: number;
  collateralUsdc: number; // Net margin for Long; isolated margin + sale proceeds for Short
  debtUsdc: number; // Borrowed USDC + accrued interest for Long; 0 for Short
  notionalEntryUsdc: number;
  entryPrice: number;
  leverageBps: number;
  accruedInterestUsdc: number;
  aprBps: number;
  positionEpoch: number;
  openedAt: number;
}

export interface TraderOrder {
  orderId: number;
  symbol: MarketSymbol;
  orderType: OrderType;
  direction: 'LONG' | 'SHORT';
  triggerPrice: number;
  amount: number; // Margin USDC for open orders, shares for close/SL/TP
  amountUnit: 'USDC' | 'SHARES';
  leverageBps: number;
  maxSlippageBps: number;
  expiry: number | null;
  status: 'ACTIVE' | 'FILLED' | 'CANCELLED' | 'EXPIRED';
  createdAt: number;
}

export interface PendingLongCloseItem {
  id: string;
  symbol: MarketSymbol;
  requestedShares: number;
  remainingShares: number;
  minUsdcOut: number;
  deadline: number;
  status: 'AWAITING_RECALL' | 'READY_TO_EXECUTE' | 'EXPIRED';
  createdAt: number;
}

export interface TradeHistoryEntry {
  id: string;
  timestamp: number;
  symbol: MarketSymbol;
  direction: 'LONG' | 'SHORT';
  action: 'OPEN' | 'INCREASE' | 'PARTIAL_CLOSE' | 'CLOSE' | 'ADD_MARGIN' | 'LIMIT_FILL';
  shares: number;
  entryPrice: number;
  exitPrice: number | null;
  notionalUsdc: number;
  realizedPnlUsdc: number | null;
  feesUsdc: number;
  txRef: string;
}

export type WithdrawalStatus = 'PENDING' | 'PARTIALLY_FILLED' | 'COMPLETED' | 'CLAIMABLE';

export interface WithdrawalQueueEntry {
  requestId: number;
  owner: string;
  isCurrentUser: boolean;
  requestedAt: number;
  originalShares: number;
  sharesRemaining: number;
  originalUsdcEstimate: number;
  usdcPaid: number;
  status: WithdrawalStatus;
}

export interface VaultState {
  idleUsdc: number; // Excludes unclaimed fallback payouts
  aaveSuppliedUsdc: number; // Vault Aave V4 compartment ONLY
  aaveHubUtilizationBps: number;
  outstandingLongLoansUsdc: number;
  totalCreditProvisionsUsdc: number;
  totalSupplyShares: number; // brkUSDC (9 dec conceptual, stored as display units)
  userBrkUsdcBalance: number;
  userClaimableFallbackUsdc: number;
  totalUnclaimedFallbackUsdc: number;
  cumulativeRealizedLongBadDebt: number;
  cumulativeRealizedShortBackstop: number;
  withdrawalQueue: WithdrawalQueueEntry[];
}

export interface ShortManagerAccounting {
  totalShortCollateralUsdc: number;
  localUsdcBalance: number;
  aaveSuppliedUsdc: number; // Independent ShortManager Aave compartment
  aaveHubUtilizationBps: number;
  shortFeeRevenueUsdc: number;
  shortInterestRevenueUsdc: number;
  shortAaveYieldUsdc: number;
}

export interface LongManagerAccounting {
  longDebtIndex: number;
  brokexLongFeeRevenueUsdc: number;
  lpLongFeeRevenueUsdc: number;
}

export interface ProtocolAdminState {
  opensPaused: boolean;
  globalAaveEnabled: boolean;
  treasuryAddress: string;
  operatorAddress: string;
  ownerAddress: string;
  feeConfig: FeeConfig;
  longRateConfig: LongRateConfig;
  vaultAaveConfig: AaveCompartmentConfig;
  shortAaveConfig: AaveCompartmentConfig;
}

export interface HistoricalPoint {
  date: string;
  timestamp: number;
  sharePrice: number;
  tvlUsdc: number;
  utilizationPct: number;
  deployedUsdc: number;
  availableUsdc: number;
  tradingVolumeUsdc: number;
  longOiUsdc: number;
  shortOiUsdc: number;
  protocolRevenueUsdc: number;
}
