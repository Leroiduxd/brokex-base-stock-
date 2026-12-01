import type { MarketSnapshotProvider } from '@/services/interfaces/providers';
import type { MarketSnapshot, MarketSymbol } from '@/types/protocol';

/**
 * Future live adapter stub for DexScreener API (market snapshots, prices,
 * 24h DEX pool volume, liquidity, tx counts — NOT historical OHLCV).
 */
export class DexScreenerSnapshotProvider implements MarketSnapshotProvider {
  readonly sourceName = 'dexscreener' as const;

  async getSnapshots(): Promise<Record<MarketSymbol, MarketSnapshot>> {
    throw new Error('DexScreenerSnapshotProvider is disabled in Demo Mode.');
  }

  async getSnapshot(_symbol: MarketSymbol): Promise<MarketSnapshot> {
    throw new Error('DexScreenerSnapshotProvider is disabled in Demo Mode.');
  }
}
