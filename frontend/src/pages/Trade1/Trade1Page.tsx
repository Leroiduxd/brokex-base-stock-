import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';
import {
  Bell,
  CandlestickChart,
  ChevronRight,
  LineChart,
  Search,
  Star,
} from 'lucide-react';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { generateDeterministicCandles } from '@/services/providers/mock/ohlcvGenerator';
import { OrderPanel } from '@/components/trading/OrderPanel';
import { PositionsPanel } from '@/components/trading/PositionsPanel';
import {
  calculateLongAprBps,
  calculateVaultUtilizationPct,
  formatCompactUsd,
  formatNumber,
  formatPct,
  formatUsd,
} from '@/lib/math';
import type { MarketSymbol, Timeframe } from '@/types/protocol';
import { cn } from '@/lib/cn';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D'];

type EditorialTab = 'OVERVIEW' | 'POSITIONS' | 'SPECS';

export const Trade1Page: React.FC = () => {
  const { state, selectedSymbol, setSelectedSymbol, tickSeq } = useMockProtocol();
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [chartMode, setChartMode] = useState<'AREA' | 'CANDLE'>('AREA');
  const [activeTab, setActiveTab] = useState<EditorialTab>('OVERVIEW');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [watched, setWatched] = useState<Record<string, boolean>>({ NVDAc: true, AAPLc: true });
  const [presetCloseTarget, setPresetCloseTarget] = useState<{
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    pct?: number;
  } | null>(null);

  const asset = state.assets[selectedSymbol];
  const snap = state.snapshots[selectedSymbol];
  const isPositive = snap.change24hPct >= 0;
  const priceDeltaUsd = snap.price * (snap.change24hPct / 100);
  const prevClose = snap.price - priceDeltaUsd;

  const utilBps = Math.round(calculateVaultUtilizationPct(state.vault) * 100);
  const borrowAprPct = calculateLongAprBps(utilBps, state.admin.longRateConfig) / 100;

  const baseCandles = useMemo(
    () => generateDeterministicCandles(selectedSymbol, timeframe, 140),
    [selectedSymbol, timeframe],
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const styles = getComputedStyle(document.documentElement);
    const positive = styles.getPropertyValue('--positive').trim() || '#30D158';
    const negative = styles.getPropertyValue('--negative').trim() || '#FF453A';
    const axis = styles.getPropertyValue('--chart-axis').trim() || '#8E8E93';
    const crosshair = styles.getPropertyValue('--chart-crosshair').trim() || '#6E6E73';
    const surface3 = styles.getPropertyValue('--surface-3').trim() || '#2C2C2E';
    const separator = styles.getPropertyValue('--separator').trim() || 'rgba(255,255,255,0.08)';
    const fontSans = styles.getPropertyValue('--font-sans').trim();

    const lineColor = isPositive ? positive : negative;
    const topColor = isPositive ? 'rgba(48, 209, 88, 0.22)' : 'rgba(255, 69, 58, 0.22)';
    const bottomColor = isPositive ? 'rgba(48, 209, 88, 0.0)' : 'rgba(255, 69, 58, 0.0)';

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: axis,
        fontFamily: fontSans,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.03)', style: LineStyle.Dotted },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: surface3 },
        horzLine: { color: crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: surface3 },
      },
      rightPriceScale: {
        borderColor: separator,
        scaleMargins: { top: 0.12, bottom: 0.18 },
      },
      timeScale: {
        borderColor: separator,
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    if (chartMode === 'AREA') {
      const areaSeries = chart.addSeries(AreaSeries, {
        lineColor,
        topColor,
        bottomColor,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
      });
      areaSeries.setData(baseCandles.map((c) => ({ time: c.time as Time, value: c.close })));
      areaSeries.createPriceLine({
        price: prevClose,
        color: crosshair,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `Prev. close`,
      });
      areaSeriesRef.current = areaSeries;
      candleSeriesRef.current = null;
    } else {
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: positive,
        downColor: negative,
        borderUpColor: positive,
        borderDownColor: negative,
        wickUpColor: positive,
        wickDownColor: negative,
        priceLineVisible: true,
        lastValueVisible: true,
      });
      candleSeries.setData(
        baseCandles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      candleSeriesRef.current = candleSeries;
      areaSeriesRef.current = null;
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
    volumeSeries.setData(
      baseCandles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(48, 209, 88, 0.22)' : 'rgba(255, 69, 58, 0.22)',
      })),
    );
    volumeSeriesRef.current = volumeSeries;
    chart.timeScale().fitContent();
    chartRef.current = chart;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [baseCandles, chartMode, isPositive, prevClose]);

  useEffect(() => {
    const last = baseCandles[baseCandles.length - 1];
    if (!last) return;
    if (areaSeriesRef.current) {
      areaSeriesRef.current.update({ time: last.time as Time, value: snap.price });
    }
    if (candleSeriesRef.current) {
      candleSeriesRef.current.update({
        time: last.time as Time,
        open: last.open,
        high: Math.max(last.high, snap.price),
        low: Math.min(last.low, snap.price),
        close: snap.price,
      });
    }
  }, [baseCandles, snap.price, tickSeq]);

  const filteredMarkets = MARKET_LIST.filter((sym) => {
    const q = searchQuery.trim().toLowerCase();
    return !q || sym.toLowerCase().includes(q) || state.assets[sym].name.toLowerCase().includes(q);
  });

  return (
    <div className="min-h-full bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Editorial Breadcrumb + Centered Search Bar (Perplexity Finance style) */}
      <div className="sticky top-0 z-20 border-b border-[var(--separator)] bg-[var(--bg-canvas)]/90 backdrop-blur-[12px]">
        <div className="mx-auto flex h-13 max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
            <span>BROKEX Finance</span>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="font-medium text-[var(--text-primary)]">{asset.symbol}</span>
          </div>

          {/* Centered Search Pill */}
          <div className="relative w-full max-w-[360px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-tertiary)]" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search stocks, NVDAc, AAPLc..."
              className="h-8 w-full rounded-full border border-[var(--separator)] bg-[var(--surface-1)] pl-8.5 pr-3 text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            {searchOpen && (
              <div className="liquid-glass absolute left-0 right-0 top-10 z-30 rounded-[12px] p-1.5">
                {filteredMarkets.map((sym) => {
                  const a = state.assets[sym];
                  const s = state.snapshots[sym];
                  return (
                    <button
                      key={sym}
                      type="button"
                      onMouseDown={() => {
                        setSelectedSymbol(sym);
                        setSearchQuery('');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left hover:bg-[var(--surface-3)]"
                    >
                      <div className="flex items-center gap-2">
                        <img src={a.logoPath} alt={sym} className="h-4.5 w-4.5 rounded-[4px]" />
                        <span className="text-[12px] font-medium text-[var(--text-primary)]">{sym}</span>
                        <span className="text-[11px] text-[var(--text-tertiary)]">{a.name}</span>
                      </div>
                      <span className="tabular-nums text-[12px] text-[var(--text-primary)]">
                        {formatUsd(s.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="hidden items-center gap-2 sm:flex">
            <span className="rounded-[6px] border border-[var(--separator)] bg-[var(--surface-1)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
              Base · 8453
            </span>
          </div>
        </div>
      </div>

      {/* Main Centered Editorial Container */}
      <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
        {/* Hero Asset Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img src={asset.logoPath} alt={asset.symbol} className="h-11 w-11 rounded-[10px]" />
            <div>
              <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                {asset.name}
              </h1>
              <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[var(--text-tertiary)]">
                <span className="font-medium text-[var(--text-secondary)]">{asset.symbol}</span>
                <span>·</span>
                <span>BASE</span>
                <span>·</span>
                <span>Tokenized US Equity</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setWatched((prev) => ({ ...prev, [selectedSymbol]: !prev[selectedSymbol] }))}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--separator)] px-3 text-[12px] font-medium transition-colors',
                watched[selectedSymbol]
                  ? 'bg-[var(--surface-2)] text-[var(--text-primary)]'
                  : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-1)]',
              )}
            >
              <Star
                className={cn(
                  'h-3.5 w-3.5',
                  watched[selectedSymbol] ? 'fill-[var(--warning)] text-[var(--warning)]' : '',
                )}
              />
              <span>{watched[selectedSymbol] ? 'Following' : 'Follow'}</span>
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--separator)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-1)] hover:text-[var(--text-primary)]"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Price Alert</span>
            </button>
          </div>
        </div>

        {/* Editorial Underline Navigation Tabs */}
        <div className="mt-5 flex items-center gap-6 border-b border-[var(--separator)]">
          {(
            [
              ['OVERVIEW', 'Overview'],
              ['POSITIONS', `Positions & Orders (${state.positions.length})`],
              ['SPECS', 'Protocol Specs'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={cn(
                'relative pb-2.5 text-[13px] font-medium transition-colors',
                activeTab === id
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
              )}
            >
              {label}
              {activeTab === id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--text-primary)]" />
              )}
            </button>
          ))}
        </div>

        {/* 2-Column Perplexity Finance Grid */}
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_356px]">
          {/* LEFT COLUMN */}
          <div className="space-y-5">
            {/* Unified Price + Chart + 3-Column Metrics Card */}
            <div className="overflow-hidden rounded-[14px] border border-[var(--separator)] bg-[var(--surface-1)]">
              {/* Dual Price Header */}
              <div className="grid grid-cols-1 divide-y divide-[var(--separator)] border-b border-[var(--separator)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <div className="px-4 py-3">
                  <div className="flex items-baseline gap-2">
                    <span className="tabular-nums text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      {formatUsd(snap.price)}
                    </span>
                    <span
                      className={cn(
                        'tabular-nums text-[12px] font-medium',
                        isPositive ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                      )}
                    >
                      {priceDeltaUsd >= 0 ? '+' : ''}
                      {formatUsd(priceDeltaUsd)} {isPositive ? '↗' : '↘'} {formatPct(snap.change24hPct, true)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                    Mark price · Aerodrome CL Pool
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="flex items-baseline gap-2">
                    <span className="tabular-nums text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      {formatUsd(snap.oracleRiskPrice)}
                    </span>
                    <span className="tabular-nums text-[12px] font-medium text-[var(--positive)]">
                      Active
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                    Oracle risk price · Chainlink + TWAP
                  </div>
                </div>
              </div>

              {/* Chart Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
                <div className="flex items-center gap-0.5 rounded-[8px] bg-[var(--surface-2)] p-0.5">
                  {TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTimeframe(tf)}
                      className={cn(
                        'rounded-[6px] px-2.5 py-1 text-[11px] font-medium transition-colors',
                        timeframe === tf
                          ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                          : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
                      )}
                    >
                      {tf}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 rounded-[8px] bg-[var(--surface-2)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setChartMode('AREA')}
                    title="Line / Area chart"
                    className={cn(
                      'flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors',
                      chartMode === 'AREA'
                        ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                        : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    <LineChart className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('CANDLE')}
                    title="Candlestick chart"
                    className={cn(
                      'flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors',
                      chartMode === 'CANDLE'
                        ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                        : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    <CandlestickChart className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Chart Canvas */}
              <div className="h-[320px] w-full px-2 py-2">
                <div ref={containerRef} className="h-full w-full" />
              </div>

              {/* 3-Column Financial Metrics Grid (Perplexity Finance style) */}
              <div className="grid grid-cols-1 divide-y divide-[var(--separator)] border-t border-[var(--separator)] text-[12px] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="divide-y divide-[var(--separator)]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">24h DEX Volume</span>
                    <span className="tabular-nums font-medium">{formatCompactUsd(snap.dexPoolVolume24hUsdc)}</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Borrow APR</span>
                    <span className="tabular-nums font-medium">{borrowAprPct.toFixed(2)}%</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Open Fee</span>
                    <span className="tabular-nums font-medium">
                      {(state.admin.feeConfig.longOpenFeeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-[var(--separator)]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Pool Liquidity</span>
                    <span className="tabular-nums font-medium">{formatCompactUsd(snap.poolLiquidityUsdc)}</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Short Availability</span>
                    <span className="tabular-nums font-medium">
                      {formatNumber(snap.availableShortShares, 0)} {selectedSymbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Close Fee</span>
                    <span className="tabular-nums font-medium">
                      {(state.admin.feeConfig.longCloseFeeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-[var(--separator)]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">24h Range</span>
                    <span className="tabular-nums font-medium">
                      {formatUsd(snap.low24h)}–{formatUsd(snap.high24h)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Max Leverage</span>
                    <span className="tabular-nums font-medium">
                      {(asset.maxLongLeverageBps / 10_000).toFixed(2)}x
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[var(--text-tertiary)]">Liq. LTV</span>
                    <span className="tabular-nums font-medium">
                      {(asset.longLiqLtvBps / 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Section: Positions & Orders */}
            <div className="overflow-hidden rounded-[14px] border border-[var(--separator)] bg-[var(--surface-1)]">
              <div className="h-[260px]">
                <PositionsPanel
                  onSelectMarket={setSelectedSymbol}
                  onTriggerClose={(symbol, direction, pct) => setPresetCloseTarget({ symbol, direction, pct })}
                />
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Trade Execution Card + Editorial Metadata Card */}
          <div className="space-y-5">
            <div className="overflow-hidden rounded-[14px] border border-[var(--separator)] bg-[var(--surface-1)]">
              <OrderPanel
                symbol={selectedSymbol}
                presetCloseTarget={presetCloseTarget}
                onClearPreset={() => setPresetCloseTarget(null)}
              />
            </div>

            {/* Perplexity-style Asset Profile Card */}
            <div className="rounded-[14px] border border-[var(--separator)] bg-[var(--surface-1)] p-4 text-[12px]">
              <div className="divide-y divide-[var(--separator)]">
                <div className="flex items-center justify-between py-2 first:pt-0">
                  <span className="text-[var(--text-tertiary)]">Symbol</span>
                  <span className="font-medium text-[var(--text-primary)]">{asset.symbol}</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--text-tertiary)]">Network</span>
                  <span className="font-medium text-[var(--text-primary)]">Base (8453)</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--text-tertiary)]">Execution Pool</span>
                  <span className="font-mono-addr text-[11px] text-[var(--text-secondary)]">
                    {asset.poolAddress ? `${asset.poolAddress.slice(0, 6)}...${asset.poolAddress.slice(-4)}` : 'Unverified'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--text-tertiary)]">Oracle</span>
                  <span className="text-[var(--text-primary)]">
                    {asset.chainlinkDescription ?? 'Aerodrome TWAP'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 last:pb-0">
                  <span className="text-[var(--text-tertiary)]">Decimals</span>
                  <span className="tabular-nums text-[var(--text-primary)]">{asset.assetDecimals}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
