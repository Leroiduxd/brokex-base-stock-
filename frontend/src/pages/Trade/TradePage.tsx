import React, { useState } from 'react';
import { MarketHeader } from '@/components/trading/MarketHeader';
import { TradingChart } from '@/components/charts/TradingChart';
import { PoolDepthRail } from '@/components/trading/PoolDepthRail';
import { OrderPanel } from '@/components/trading/OrderPanel';
import { PositionsPanel } from '@/components/trading/PositionsPanel';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import type { MarketSymbol } from '@/types/protocol';

export const TradePage: React.FC = () => {
  const { state, selectedSymbol, setSelectedSymbol } = useMockProtocol();
  const [presetCloseTarget, setPresetCloseTarget] = useState<{
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    pct?: number;
  } | null>(null);

  const currentSnap = state.snapshots[selectedSymbol];

  return (
    <div className="flex min-h-full flex-col gap-3 bg-[var(--bg-canvas)] p-3">
      {/* Top Market Telemetry Panel */}
      <MarketHeader selectedSymbol={selectedSymbol} onSelectSymbol={setSelectedSymbol} />

      {/* Center Terminal: Only TradingChart resizes; PoolDepthRail (224px) & OrderPanel (348px) stay static */}
      <div className="grid flex-1 grid-cols-1 gap-2.5 xl:grid-cols-[minmax(0,1fr)_224px_348px]">
        <div className="min-h-[450px] min-w-0">
          <TradingChart symbol={selectedSymbol} currentPrice={currentSnap.price} />
        </div>
        <div className="min-h-[340px] w-full xl:min-h-[450px] xl:w-[224px] shrink-0">
          <PoolDepthRail symbol={selectedSymbol} />
        </div>
        <div className="min-h-[450px] w-full xl:w-[348px] shrink-0">
          <OrderPanel
            symbol={selectedSymbol}
            presetCloseTarget={presetCloseTarget}
            onClearPreset={() => setPresetCloseTarget(null)}
          />
        </div>
      </div>

      {/* Bottom Tabbed Portfolio / Orders / Pending Closes / History */}
      <PositionsPanel
        onSelectMarket={setSelectedSymbol}
        onTriggerClose={(symbol, direction, pct) => setPresetCloseTarget({ symbol, direction, pct })}
      />
    </div>
  );
};
