import React from 'react';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { formatPct, formatUsd } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface TickerBarProps {
  selectedSymbol: MarketSymbol;
  onSelectSymbol: (symbol: MarketSymbol) => void;
}

export const TickerBar: React.FC<TickerBarProps> = ({ selectedSymbol, onSelectSymbol }) => {
  const { state, tickSeq, lastTickDir } = useMockProtocol();

  return (
    <div
      aria-label="Stock tickers"
      className="no-scrollbar flex h-9 shrink-0 items-center overflow-x-auto overflow-y-hidden border-t border-[var(--separator)] bg-[var(--surface-1)] px-2"
    >
      <div className="flex h-full items-center divide-x divide-[var(--separator)]">
        {MARKET_LIST.map((sym) => {
          const asset = state.assets[sym];
          const snap = state.snapshots[sym];
          const isSelected = sym === selectedSymbol;
          const dir = lastTickDir[sym];

          return (
            <button
              key={sym}
              type="button"
              onClick={() => onSelectSymbol(sym)}
              className={cn(
                'flex h-9 shrink-0 items-center gap-2 px-3 text-[12px] transition-colors',
                isSelected
                  ? 'bg-[var(--surface-2)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--text-primary)]',
              )}
            >
              <img src={asset.logoPath} alt={sym} className="h-4 w-4 rounded-[4px]" />
              <span className="font-semibold">{sym}</span>
              <span
                key={`tb-${sym}-${tickSeq}`}
                className={cn(
                  'tabular-nums font-medium text-[var(--text-primary)]',
                  dir === 'up' && 'animate-flash-up',
                  dir === 'down' && 'animate-flash-down',
                )}
              >
                {formatUsd(snap.price)}
              </span>
              <span
                className={cn(
                  'tabular-nums font-medium',
                  snap.change24hPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                )}
              >
                {formatPct(snap.change24hPct, true, 1)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
