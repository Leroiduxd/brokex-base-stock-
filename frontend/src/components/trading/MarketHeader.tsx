import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  ChevronDown,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { formatCompactUsd, formatNumber, formatPct, formatUsd } from '@/lib/math';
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

  const rangeSpan = Math.max(0.01, snap.high24h - snap.low24h);
  const rangePct = Math.max(4, Math.min(96, ((snap.price - snap.low24h) / rangeSpan) * 100));

  const filteredMarkets = MARKET_LIST.filter((sym) => {
    const a = state.assets[sym];
    const q = query.trim().toLowerCase();
    return !q || sym.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
  });

  return (
    <div className="terminal-panel flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        {/* Market Selector Popover */}
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="flex items-center gap-2.5 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 transition-colors duration-200 hover:bg-[var(--surface-3)]"
            >
              <img src={asset.logoPath} alt={asset.symbol} className="h-6 w-6 rounded-[6px]" />
              <div className="text-left">
                <div className="flex items-center gap-1.5">
                  <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                    {asset.symbol}
                  </span>
                  {asset.verifiedPool && (
                    <span
                      title={t('trade.verifiedPool')}
                      className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--positive-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--positive)]"
                    >
                      <ShieldCheck className="h-3 w-3" />
                      Base
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-tertiary)]">{asset.name}</div>
              </div>
              <ChevronDown className="ml-1 h-4 w-4 text-[var(--text-tertiary)]" />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={8}
              className="animate-modal-rise z-50 w-[380px] max-w-[92vw] rounded-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-2.5"
            >
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search NVDAc, Apple, Tesla..."
                  className="w-full rounded-[10px] border border-[var(--separator)] bg-[var(--surface-1)] py-2 pl-8.5 pr-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="max-h-[320px] space-y-0.5 overflow-y-auto">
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
                        'flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left transition-colors duration-200',
                        isSelected ? 'bg-[var(--surface-3)]' : 'hover:bg-[var(--surface-3)]/60',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img src={a.logoPath} alt={sym} className="h-6 w-6 shrink-0 rounded-[6px]" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-medium text-[var(--text-primary)]">{sym}</span>
                            {!a.verifiedPool && (
                              <span className="rounded-[6px] bg-[var(--warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--warning)]">
                                Unverified
                              </span>
                            )}
                            {!a.active && (
                              <span className="rounded-[6px] bg-[var(--negative-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--negative)]">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-tertiary)]">
                            {a.name} · Liq {formatCompactUsd(s.poolLiquidityUsdc)}
                          </div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {formatUsd(s.price)}
                        </div>
                        <div
                          className={cn(
                            'text-[11px] font-medium',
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

        {/* Mark Price & 24h Change */}
        <div className="flex items-baseline gap-2 border-r border-[var(--separator)] pr-4">
          <div>
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.markPrice')}</div>
            <div
              key={`mark-${selectedSymbol}-${tickSeq}`}
              className={cn(
                'tabular-nums text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]',
                dir === 'up' && 'animate-flash-up',
                dir === 'down' && 'animate-flash-down',
              )}
            >
              {formatUsd(snap.price)}
            </div>
          </div>
          <span
            className={cn(
              'rounded-[6px] px-2 py-0.5 tabular-nums text-[12px] font-medium',
              snap.change24hPct >= 0
                ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                : 'bg-[var(--negative-bg)] text-[var(--negative)]',
            )}
          >
            {formatPct(snap.change24hPct, true)}
          </span>
        </div>

        {/* 24h Range */}
        <div className="hidden min-w-[128px] border-r border-[var(--separator)] pr-4 2xl:block">
          <div className="flex items-center justify-between tabular-nums text-[11px] text-[var(--text-tertiary)]">
            <span>L {formatUsd(snap.low24h)}</span>
            <span>H {formatUsd(snap.high24h)}</span>
          </div>
          <div className="relative mt-2 h-1 w-full rounded-full bg-[var(--surface-3)]">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-[var(--text-secondary)] transition-all duration-250"
              style={{ width: `${rangePct}%` }}
            />
            <span
              className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--text-primary)] transition-all duration-250"
              style={{ left: `${rangePct}%` }}
            />
          </div>
        </div>

        {/* Key Market Telemetry */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div>
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.dexPoolVolume')}</div>
            <div className="tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {formatCompactUsd(snap.dexPoolVolume24hUsdc)}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.poolLiquidity')}</div>
            <div className="tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {formatCompactUsd(snap.poolLiquidityUsdc)}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.oracleRiskPrice')}</div>
            <div className="tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {formatUsd(snap.oracleRiskPrice)}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[var(--text-tertiary)]">{t('trade.shortAvailable')}</div>
            <div className="tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {formatNumber(snap.availableShortShares, 0)}{' '}
              <span className="font-normal text-[var(--text-tertiary)]">{selectedSymbol}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
