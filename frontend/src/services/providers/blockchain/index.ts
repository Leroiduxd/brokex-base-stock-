import type { PoolDepthProvider, PoolLiquidityProvider } from '@/services/interfaces/providers';
import type { MarketSymbol, PoolDepth } from '@/types/protocol';

/**
 * Future live Base RPC adapter stub for Aerodrome CLPool state & BROKEX V1 contract reads.
 * Compiled ABIs live in brokex-v1/out/<Contract>.sol/<Contract>.json.
 */
export class BaseRpcPoolProvider implements PoolLiquidityProvider, PoolDepthProvider {
  readonly sourceName = 'aerodrome-rpc' as const;

  async getPoolLiquidityUsdc(_symbol: MarketSymbol): Promise<number> {
    throw new Error('BaseRpcPoolProvider is disabled in Demo Mode.');
  }

  async getPoolDepth(_symbol: MarketSymbol): Promise<PoolDepth> {
    throw new Error('BaseRpcPoolProvider is disabled in Demo Mode.');
  }
}
