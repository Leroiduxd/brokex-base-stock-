import type { MarketSnapshot, MarketSymbol, OhlcvCandle, PoolDepth, Timeframe } from '@/types/protocol';

/**
 * Independent provider contracts designed so Demo Mode can be swapped for
 * live integrations (DexScreener snapshots, GeckoTerminal OHLCV, Aerodrome CL RPC)
 * without changing any chart or trading UI components.
 */
export interface MarketSnapshotProvider {
  readonly sourceName: 'mock' | 'dexscreener';
  getSnapshots(): Promise<Record<MarketSymbol, MarketSnapshot>>;
  getSnapshot(symbol: MarketSymbol): Promise<MarketSnapshot>;
}

export interface OhlcvProvider {
  readonly sourceName: 'mock' | 'geckoterminal';
  getCandles(symbol: MarketSymbol, timeframe: Timeframe, limit?: number): Promise<OhlcvCandle[]>;
}

export interface PoolLiquidityProvider {
  readonly sourceName: 'mock' | 'aerodrome-rpc';
  getPoolLiquidityUsdc(symbol: MarketSymbol): Promise<number>;
}

export interface PoolDepthProvider {
  readonly sourceName: 'mock' | 'aerodrome-rpc';
  getPoolDepth(symbol: MarketSymbol): Promise<PoolDepth>;
}
