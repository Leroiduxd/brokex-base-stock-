import React, { useState } from 'react';
import { MarketHeader } from '@/components/trading/MarketHeader';
import { TradingChart } from '@/components/charts/TradingChart';
import { OrderPanel } from '@/components/trading/OrderPanel';
import { PositionsPanel } from '@/components/trading/PositionsPanel';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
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
    <div className="flex min-h-full flex-col gap-3 bg-[var(--bg-canvas)] p-3 sm:gap-4 sm:p-4">
      {/* Top Market Telemetry Strip */}
      <MarketHeader selectedSymbol={selectedSymbol} onSelectSymbol={setSelectedSymbol} />

      {/* Center Terminal: Chart dominant + OrderPanel on right */}
      <div className="grid flex-1 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_356px]">
        <div className="min-h-[460px] min-w-0">
          <TradingChart symbol={selectedSymbol} currentPrice={currentSnap.price} />
        </div>
        <div className="min-h-[460px] w-full shrink-0 xl:w-[356px]">
          <OrderPanel
            symbol={selectedSymbol}
            presetCloseTarget={presetCloseTarget}
            onClearPreset={() => setPresetCloseTarget(null)}
          />
        </div>
      </div>

      {/* Bottom Tabbed Positions / Orders / Pending Closes / History */}
      <PositionsPanel
        onSelectMarket={setSelectedSymbol}
        onTriggerClose={(symbol, direction, pct) => setPresetCloseTarget({ symbol, direction, pct })}
      />
    </div>
  );
};
