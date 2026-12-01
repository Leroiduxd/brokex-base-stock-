import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  FlaskConical,
  Pause,
  Play,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import { formatCompactUsd, formatNumber, formatPct, formatUsd } from '@/lib/math';
import type { MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface MarketHeaderProps {
  selectedSymbol: MarketSymbol;
  onSelectSymbol: (symbol: MarketSymbol) => void;
}

export const MarketHeader: React.FC<MarketHeaderProps> = ({ selectedSymbol, onSelectSymbol }) => {
  const { t } = useTranslation();
  const { state, liveSimEnabled, toggleLiveSim, tickSeq, lastTickDir } = useMockProtocol();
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
    <div className="terminal-panel flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
        {/* Market Title & Quick Search Popover */}
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="flex items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-all active:scale-[0.99]"
            >
              <div className="text-left">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
                    {asset.symbol} / USDC
                  </span>
                  {asset.verifiedPool ? (
                    <span
                      title={t('trade.verifiedPool')}
                      className="inline-flex items-center gap-0.5 rounded bg-[var(--positive-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--positive)]"
                    >
                      <ShieldCheck className="h-3 w-3" />
                      Base
                    </span>
                  ) : (
                    <span
                      title={t('trade.demoPool')}
                      className="inline-flex items-center gap-0.5 rounded bg-[var(--warning-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--warning)]"
                    >
                      <FlaskConical className="h-3 w-3" />
                      Demo
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">{asset.name}</div>
              </div>
              <ChevronDown className="ml-1 h-4 w-4 text-[var(--text-muted)]" />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={6}
              className="z-50 w-[390px] max-w-[92vw] rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 shadow-[var(--shadow-md)]"
            >
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search NVDAc, Apple, Tesla..."
                  className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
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
                        'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors',
                        isSelected ? 'bg-[var(--accent-subtle)]' : 'hover:bg-[var(--bg-hover)]',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img src={a.logoPath} alt={sym} className="h-6 w-6 shrink-0 rounded-md" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">{sym}</span>
                            {!a.verifiedPool && (
                              <span className="rounded bg-[var(--warning-bg)] px-1 py-0.5 text-[9px] font-medium text-[var(--warning)]">
                                Unverified Pool
                              </span>
                            )}
                            {!a.active && (
                              <span className="rounded bg-[var(--negative-bg)] px-1 py-0.5 text-[9px] font-medium text-[var(--negative)]">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-muted)]">
                            {a.name} · Liq {formatCompactUsd(s.poolLiquidityUsdc)}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono-num">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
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

        {/* Live Flashing Mark Price */}
        <div className="flex items-center gap-2.5 border-r border-[var(--border-subtle)] pr-5">
          <div>
            <div className="text-[10px] font-medium text-[var(--text-muted)]">{t('trade.markPrice')}</div>
            <div
              key={`mark-${selectedSymbol}-${tickSeq}`}
              className={cn(
                '-mx-1 flex items-center gap-1 rounded px-1 font-mono-num text-lg font-bold tracking-tight text-[var(--text-primary)]',
                dir === 'up' && 'animate-flash-up',
                dir === 'down' && 'animate-flash-down',
              )}
            >
              <span>{formatUsd(snap.price)}</span>
              {snap.change24hPct >= 0 ? (
                <ArrowUpRight className="h-4 w-4 text-[var(--positive)]" />
              ) : (
                <ArrowDownRight className="h-4 w-4 text-[var(--negative)]" />
              )}
            </div>
          </div>
          <span
            className={cn(
              'rounded-md px-2 py-0.5 font-mono-num text-xs font-semibold',
              snap.change24hPct >= 0
                ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                : 'bg-[var(--negative-bg)] text-[var(--negative)]',
            )}
          >
            {formatPct(snap.change24hPct, true)}
          </span>
        </div>

        {/* 24h Low–High Range Bar */}
        <div className="hidden min-w-[148px] border-r border-[var(--border-subtle)] pr-5 md:block">
          <div className="flex items-center justify-between font-mono-num text-[10px] text-[var(--text-muted)]">
            <span>L {formatUsd(snap.low24h)}</span>
            <span>H {formatUsd(snap.high24h)}</span>
          </div>
          <div className="relative mt-1.5 h-1.5 w-full rounded-full bg-[var(--bg-subtle)]">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent-primary)] transition-all duration-200"
              style={{ width: `${rangePct}%` }}
            />
            <span
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-surface)] bg-[var(--text-primary)] transition-all duration-200"
              style={{ left: `${rangePct}%` }}
            />
          </div>
        </div>

        {/* Secondary Telemetry */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div>
            <div className="text-[10px] text-[var(--text-muted)]">{t('trade.dexPoolVolume')}</div>
            <div className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
              {formatCompactUsd(snap.dexPoolVolume24hUsdc)}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-[var(--text-muted)]">{t('trade.poolLiquidity')}</div>
            <div className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
              {formatCompactUsd(snap.poolLiquidityUsdc)}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-[var(--text-muted)]">{t('trade.oracleRiskPrice')}</div>
            <div className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
              {formatUsd(snap.oracleRiskPrice)}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-[var(--text-muted)]">{t('trade.shortAvailable')}</div>
            <div className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
              {formatNumber(snap.availableShortShares, 0)}{' '}
              <span className="font-normal text-[var(--text-muted)]">{selectedSymbol}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Live Simulation Pulse Toggle */}
      <button
        type="button"
        onClick={toggleLiveSim}
        title={liveSimEnabled ? 'Pause simulated live ticks' : 'Resume simulated live ticks'}
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
          liveSimEnabled
            ? 'border-[var(--positive-border)] bg-[var(--positive-bg)] text-[var(--positive)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]',
        )}
      >
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            liveSimEnabled ? 'bg-[var(--positive)] animate-live-dot' : 'bg-[var(--text-muted)]',
          )}
        />
        <span>{liveSimEnabled ? 'Live Sim' : 'Paused'}</span>
        {liveSimEnabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
      </button>
    </div>
  );
};
