import type { OhlcvProvider } from '@/services/interfaces/providers';
import type { MarketSymbol, OhlcvCandle, Timeframe } from '@/types/protocol';

/**
 * Future live adapter stub for GeckoTerminal OHLCV API for Base Aerodrome CL pools.
 */
export class GeckoTerminalOhlcvProvider implements OhlcvProvider {
  readonly sourceName = 'geckoterminal' as const;

  async getCandles(_symbol: MarketSymbol, _timeframe: Timeframe, _limit?: number): Promise<OhlcvCandle[]> {
    throw new Error('GeckoTerminalOhlcvProvider is disabled in Demo Mode.');
  }
}
