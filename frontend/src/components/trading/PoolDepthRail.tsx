import React, { useMemo, useState } from 'react';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { formatCompactUsd, formatUsd } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface PoolDepthRailProps {
  symbol: MarketSymbol;
}

export const PoolDepthRail: React.FC<PoolDepthRailProps> = ({ symbol }) => {
  const { state, tickSeq } = useMockProtocol();
  const [tab, setTab] = useState<'DEPTH' | 'SWAPS'>('DEPTH');

  const snap = state.snapshots[symbol];
  const price = snap.price;

  // Deterministic simulated Aerodrome CL liquidity bands around current Mark Price
  const { asks, bids, maxCum, spreadBps } = useMemo(() => {
    const step = Math.max(0.05, Number((price * 0.0014).toFixed(2)));
    const baseDepth = snap.poolLiquidityUsdc * 0.032;

    const askRows = [];
    const bidRows = [];
    let askCum = 0;
    let bidCum = 0;

    for (let i = 1; i <= 7; i++) {
      const wobbleA = 0.72 + ((Math.sin(tickSeq * 0.7 + i * 1.9 + price) + 1) / 2) * 0.65;
      const wobbleB = 0.72 + ((Math.cos(tickSeq * 0.6 + i * 2.3 + price) + 1) / 2) * 0.65;
      const askSize = Math.round(baseDepth * (0.45 + i * 0.22) * wobbleA);
      const bidSize = Math.round(baseDepth * (0.45 + i * 0.22) * wobbleB);
      askCum += askSize;
      bidCum += bidSize;
      askRows.push({
        price: Number((price + step * i).toFixed(2)),
        sizeUsdc: askSize,
        cumUsdc: askCum,
      });
      bidRows.push({
        price: Number(Math.max(0.5, price - step * i).toFixed(2)),
        sizeUsdc: bidSize,
        cumUsdc: bidCum,
      });
    }

    const bestAsk = askRows[0].price;
    const bestBid = bidRows[0].price;
    const spread = price > 0 ? ((bestAsk - bestBid) / price) * 10_000 : 10;

    return {
      asks: askRows.reverse(),
      bids: bidRows,
      maxCum: Math.max(askCum, bidCum, 1),
      spreadBps: spread,
    };
  }, [price, snap.poolLiquidityUsdc, tickSeq]);

  // Simulated recent Aerodrome CL pool swaps tape
  const recentSwaps = useMemo(() => {
    const rows = [];
    const now = Date.now();
    for (let i = 0; i < 14; i++) {
      const idx = tickSeq + 14 - i;
      const isBuy = Math.sin(idx * 2.13 + price) >= -0.08;
      const offset = Math.sin(idx * 1.17) * price * 0.0018;
      const px = Number(Math.max(0.5, price + offset).toFixed(2));
      const size = Math.round(1_800 + ((Math.cos(idx * 3.1) + 1) / 2) * 28_500);
      const ts = new Date(now - i * 2_400);
      rows.push({
        id: `${symbol}-${idx}-${i}`,
        side: isBuy ? ('BUY' as const) : ('SELL' as const),
        price: px,
        sizeUsdc: size,
        time: ts.toLocaleTimeString('en-US', {
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      });
    }
    return rows;
  }, [symbol, price, tickSeq]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-transparent">
      {/* Segmented Header */}
      <div className="border-b border-[var(--separator)] px-3 py-2.5">
        <div className="relative grid w-full grid-cols-2 rounded-[10px] bg-[var(--surface-2)] p-0.5">
          <div
            className={cn(
              'pointer-events-none absolute inset-y-0.5 w-[calc(50%-2px)] rounded-[8px] bg-[var(--surface-3)] transition-transform duration-200',
              tab === 'DEPTH' ? 'translate-x-0.5' : 'translate-x-[calc(100%+2px)]',
            )}
            style={{ transitionTimingFunction: 'var(--ease-apple)' }}
          />
          <button
            type="button"
            onClick={() => setTab('DEPTH')}
            className={cn(
              'relative z-10 py-1 text-[12px] font-medium transition-colors',
              tab === 'DEPTH' ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]',
            )}
          >
            CL Depth
          </button>
          <button
            type="button"
            onClick={() => setTab('SWAPS')}
            className={cn(
              'relative z-10 py-1 text-[12px] font-medium transition-colors',
              tab === 'SWAPS' ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]',
            )}
          >
            Pool Swaps
          </button>
        </div>
      </div>

      {tab === 'DEPTH' ? (
        <div className="flex flex-1 flex-col justify-between p-3">
          <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] text-[var(--text-tertiary)]">
            <span>Price (USDC)</span>
            <span>Depth</span>
          </div>

          {/* Ask Liquidity Bands */}
          <div className="space-y-0.5">
            {asks.map((row) => (
              <div
                key={`ask-${row.price}`}
                className="relative flex items-center justify-between overflow-hidden rounded-[6px] px-1.5 py-[3px] tabular-nums text-[12px]"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--negative-bg)] transition-all duration-250"
                  style={{ width: `${(row.cumUsdc / maxCum) * 100}%` }}
                />
                <span className="relative z-10 font-medium text-[var(--negative)]">
                  {formatUsd(row.price)}
                </span>
                <span className="relative z-10 text-[var(--text-secondary)]">
                  {formatCompactUsd(row.sizeUsdc)}
                </span>
              </div>
            ))}
          </div>

          {/* Mid-Price Spread Divider */}
          <div className="my-2 flex items-center justify-between rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1.5">
            <span className="tabular-nums text-[13px] font-semibold text-[var(--text-primary)]">
              {formatUsd(price)}
            </span>
            <span className="tabular-nums text-[11px] text-[var(--text-tertiary)]">
              {spreadBps.toFixed(1)} bps
            </span>
          </div>

          {/* Bid Liquidity Bands */}
          <div className="space-y-0.5">
            {bids.map((row) => (
              <div
                key={`bid-${row.price}`}
                className="relative flex items-center justify-between overflow-hidden rounded-[6px] px-1.5 py-[3px] tabular-nums text-[12px]"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--positive-bg)] transition-all duration-250"
                  style={{ width: `${(row.cumUsdc / maxCum) * 100}%` }}
                />
                <span className="relative z-10 font-medium text-[var(--positive)]">
                  {formatUsd(row.price)}
                </span>
                <span className="relative z-10 text-[var(--text-secondary)]">
                  {formatCompactUsd(row.sizeUsdc)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-2.5 border-t border-[var(--separator)] pt-2 text-center text-[11px] text-[var(--text-tertiary)]">
            Simulated Aerodrome CL Depth
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden p-3">
          <div className="mb-1.5 grid grid-cols-3 px-1 text-[11px] text-[var(--text-tertiary)]">
            <span>Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Time</span>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto">
            {recentSwaps.map((s) => (
              <div
                key={s.id}
                className="grid grid-cols-3 items-center rounded-[6px] px-1 py-1 tabular-nums text-[12px] transition-colors hover:bg-[var(--surface-2)]"
              >
                <span
                  className={cn(
                    'font-medium',
                    s.side === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                  )}
                >
                  {formatUsd(s.price)}
                </span>
                <span className="text-right text-[var(--text-primary)]">
                  {formatCompactUsd(s.sizeUsdc)}
                </span>
                <span className="text-right text-[11px] text-[var(--text-tertiary)]">{s.time}</span>
              </div>
            ))}
          </div>
          <div className="mt-2.5 border-t border-[var(--separator)] pt-2 text-center text-[11px] text-[var(--text-tertiary)]">
            Simulated DEX Swaps
          </div>
        </div>
      )}
    </div>
  );
};
