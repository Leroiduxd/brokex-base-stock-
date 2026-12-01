import { createContext, useContext } from 'react';
import type { DemoSnapshot } from '@/services/providers/mock/fixtures';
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

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface MockProtocolContextValue {
  state: DemoSnapshot;
  history: HistoricalPoint[];
  toasts: ToastMessage[];
  selectedSymbol: MarketSymbol;
  setSelectedSymbol: (symbol: MarketSymbol) => void;
  liveSimEnabled: boolean;
  toggleLiveSim: () => void;
  wrongNetworkSim: boolean;
  toggleWrongNetworkSim: () => void;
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

export const MockProtocolContext = createContext<MockProtocolContextValue | null>(null);

export function useMockProtocol(): MockProtocolContextValue {
  const ctx = useContext(MockProtocolContext);
  if (!ctx) throw new Error('useMockProtocol must be used inside MockProtocolProvider');
  return ctx;
}
