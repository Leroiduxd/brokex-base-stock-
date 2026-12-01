import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, Search, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import {
  calculateLongAprBps,
  calculateVaultUtilizationPct,
  formatCompactUsd,
  formatNumber,
  formatPct,
  formatUsd,
} from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface MarketHeaderProps {
  selectedSymbol: MarketSymbol;
  onSelectSymbol: (symbol: MarketSymbol) => void;
}

export const MarketHeader: React.FC<MarketHeaderProps> = ({ selectedSymbol, onSelectSymbol }) => {
  const { t } = useTranslation();
  const { state, tickSeq, lastTickDir } = useMockProtocol();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const asset = state.assets[selectedSymbol];
  const snap = state.snapshots[selectedSymbol];
  const dir = lastTickDir[selectedSymbol];

  const utilBps = Math.round(calculateVaultUtilizationPct(state.vault) * 100);
  const borrowAprPct = calculateLongAprBps(utilBps, state.admin.longRateConfig) / 100;

  const filteredMarkets = MARKET_LIST.filter((sym) => {
    const a = state.assets[sym];
    const q = query.trim().toLowerCase();
    return !q || sym.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
  });

  return (
    <div className="relative flex h-[52px] shrink-0 items-center border-b border-[var(--separator)] bg-[var(--surface-1)]">
      {/* Market Selector */}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="flex h-full shrink-0 items-center gap-2.5 border-r border-[var(--separator)] px-3.5 transition-colors hover:bg-[var(--surface-2)]/70"
          >
            <img src={asset.logoPath} alt={asset.symbol} className="h-6 w-6 rounded-[6px]" />
            <div className="text-left leading-tight">
              <div className="flex items-center gap-1">
                <span className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  {asset.symbol}
                </span>
                {asset.verifiedPool && (
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--positive)]" />
                )}
              </div>
              <div className="text-[11px] text-[var(--text-tertiary)]">{asset.name}</div>
            </div>
            <ChevronDown className="ml-0.5 h-3.5 w-3.5 text-[var(--text-tertiary)]" />
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            className="liquid-glass animate-modal-rise z-50 w-[348px] max-w-[92vw] rounded-[12px] p-2.5"
          >
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-tertiary)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search NVDAc, Apple, Tesla..."
                className="h-8 w-full rounded-[8px] border border-[var(--separator)] bg-[var(--surface-1)] pl-8 pr-3 text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="max-h-[300px] space-y-0.5 overflow-y-auto">
              {filteredMarkets.map((sym) => {
                const a = state.assets[sym];
                const s = state.snapshots[sym];
                const isSelected = sym === selectedSymbol;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      onSelectSymbol(sym);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left transition-colors',
                      isSelected ? 'bg-[var(--surface-3)]' : 'hover:bg-[var(--surface-3)]/60',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <img src={a.logoPath} alt={sym} className="h-5 w-5 shrink-0 rounded-[4px]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] font-semibold text-[var(--text-primary)]">{sym}</span>
                          {!a.active && (
                            <span className="rounded-[4px] bg-[var(--negative-bg)] px-1 py-0.5 text-[10px] text-[var(--negative)]">
                              Inactive
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-tertiary)]">{a.name}</div>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-[12px] font-medium text-[var(--text-primary)]">
                        {formatUsd(s.price)}
                      </div>
                      <div
                        className={cn(
                          'text-[11px]',
                          s.change24hPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                        )}
                      >
                        {formatPct(s.change24hPct, true)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {/* Mark Price (18px semibold) + 24h directional pill (never color alone) */}
      <div className="flex shrink-0 items-center gap-2 border-r border-[var(--separator)] px-3.5">
        <span
          key={`mark-${selectedSymbol}-${tickSeq}`}
          className={cn(
            'tabular-nums text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]',
            dir === 'up' && 'animate-flash-up',
            dir === 'down' && 'animate-flash-down',
          )}
        >
          {formatUsd(snap.price)}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-0.5 rounded-[6px] px-1.5 py-0.5 tabular-nums text-[11px] font-semibold',
            snap.change24hPct >= 0
              ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
              : 'bg-[var(--negative-bg)] text-[var(--negative)]',
          )}
        >
          <span aria-hidden="true" className="text-[9px]">
            {snap.change24hPct >= 0 ? '▲' : '▼'}
          </span>
          {formatPct(snap.change24hPct, true)}
        </span>
      </div>

      {/* Inline Stat Blocks (scrollable with right fade if narrow) */}
      <div className="flex min-w-0 flex-1 items-center overflow-x-auto no-scrollbar">
        <div className="flex shrink-0 items-center divide-x divide-[var(--separator)]">
          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">24h High / Low</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {formatUsd(snap.high24h)} / {formatUsd(snap.low24h)}
            </div>
          </div>

          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.dexPoolVolume')}</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {formatCompactUsd(snap.dexPoolVolume24hUsdc)}
            </div>
          </div>

          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.poolLiquidity')}</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {formatCompactUsd(snap.poolLiquidityUsdc)}
            </div>
          </div>

          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.oracleRiskPrice')}</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {formatUsd(snap.oracleRiskPrice)}
            </div>
          </div>

          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.shortAvailable')}</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {formatNumber(snap.availableShortShares, 0)} {selectedSymbol}
            </div>
          </div>

          <div className="px-3 leading-tight">
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.borrowApr')}</div>
            <div className="tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
              {borrowAprPct.toFixed(2)}%
            </div>
          </div>
        </div>
      </div>

      {/* Right fade edge for narrow viewports */}
      <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-[var(--surface-1)] to-transparent" />
    </div>
  );
};
