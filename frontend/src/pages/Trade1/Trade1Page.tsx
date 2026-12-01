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
  Calendar,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  LineChart,
  Maximize2,
  MoreVertical,
  Search,
  Share2,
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

const RANGE_BUTTONS: ReadonlyArray<{ label: string; tf: Timeframe }> = [
  { label: '1D', tf: '5m' },
  { label: '5D', tf: '15m' },
  { label: '1M', tf: '1h' },
  { label: '6M', tf: '4h' },
  { label: 'YTD', tf: '4h' },
  { label: '1Y', tf: '1D' },
  { label: 'MAX', tf: '1D' },
];

type EditorialTab = 'OVERVIEW' | 'POSITIONS' | 'ORDERS' | 'HISTORY';

export const Trade1Page: React.FC = () => {
  const { state, selectedSymbol, setSelectedSymbol, tickSeq } = useMockProtocol();
  const [selectedRange, setSelectedRange] = useState<string>('1D');
  const [chartMode, setChartMode] = useState<'AREA' | 'CANDLE'>('AREA');
  const [activeTab, setActiveTab] = useState<EditorialTab>('OVERVIEW');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [watched, setWatched] = useState<Record<string, boolean>>({ NVDAc: true, AAPLc: true });
  const [descExpanded, setDescExpanded] = useState(false);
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

  const activeTf = RANGE_BUTTONS.find((r) => r.label === selectedRange)?.tf ?? '5m';
  const baseCandles = useMemo(
    () => generateDeterministicCandles(selectedSymbol, activeTf, 140),
    [selectedSymbol, activeTf],
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Exact Perplexity Finance chart colors: coral-red (#EF6461) / emerald (#22C55E)
    const positive = '#22C55E';
    const negative = '#EF6461';
    const axis = '#767A7A';
    const crosshair = '#686C6C';
    const lineColor = isPositive ? positive : negative;
    const topColor = isPositive ? 'rgba(34, 197, 94, 0.18)' : 'rgba(239, 100, 97, 0.20)';
    const bottomColor = isPositive ? 'rgba(34, 197, 94, 0.0)' : 'rgba(239, 100, 97, 0.0)';

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: axis,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.03)', style: LineStyle.Dotted },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2D2D' },
        horzLine: { color: crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2D2D' },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.14, bottom: 0.16 },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.06)',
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
        color: 'rgba(255, 255, 255, 0.35)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `Prev. close: ${formatUsd(prevClose)}`,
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
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.88, bottom: 0 } });
    volumeSeries.setData(
      baseCandles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 100, 97, 0.25)',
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
    <div className="min-h-full bg-[#191A1A] text-[#ECECEC]">
      {/* Top Bar — Exact Perplexity Finance #191A1A header */}
      <div className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#191A1A]/95 backdrop-blur-[12px]">
        <div className="mx-auto flex h-12 max-w-[1160px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-[#9B9F9F]">
            <span>BROKEX Finance</span>
            <ChevronRight className="h-3.5 w-3.5 text-[#767A7A]" />
            <span className="font-medium text-[#ECECEC]">{asset.symbol}</span>
          </div>

          {/* Centered Search Pill */}
          <div className="relative w-full max-w-[380px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#767A7A]" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search stocks, NVDAc, AAPLc..."
              className="h-8 w-full rounded-full border border-white/[0.08] bg-[#202222] pl-8.5 pr-3 text-[12px] text-[#ECECEC] placeholder:text-[#767A7A] focus:border-white/25 focus:outline-none"
            />
            {searchOpen && (
              <div className="absolute left-0 right-0 top-10 z-30 rounded-[12px] border border-white/[0.08] bg-[#202222] p-1.5 shadow-xl">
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
                      className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left hover:bg-[#2A2D2D]"
                    >
                      <div className="flex items-center gap-2">
                        <img src={a.logoPath} alt={sym} className="h-4.5 w-4.5 rounded-[4px]" />
                        <span className="text-[12px] font-medium text-[#ECECEC]">{sym}</span>
                        <span className="text-[11px] text-[#767A7A]">{a.name}</span>
                      </div>
                      <span className="tabular-nums text-[12px] text-[#ECECEC]">
                        {formatUsd(s.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="hidden items-center gap-2 sm:flex">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-[#202222] px-3 text-[12px] font-medium text-[#ECECEC] hover:bg-[#2A2D2D]"
            >
              <Share2 className="h-3.5 w-3.5 text-[#9B9F9F]" />
              <span>Share</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Centered Container */}
      <div className="mx-auto max-w-[1160px] px-4 py-6 sm:px-6">
        {/* Hero Asset Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img src={asset.logoPath} alt={asset.symbol} className="h-11 w-11 rounded-[10px]" />
            <div>
              <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#ECECEC]">
                {asset.name}
              </h1>
              <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[#9B9F9F]">
                <span className="font-medium">{asset.symbol}</span>
                <span>·</span>
                <span>BASE</span>
                <span>·</span>
                <span>Tokenized US Equity</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 text-[12px]">
            <button
              type="button"
              onClick={() => setWatched((prev) => ({ ...prev, [selectedSymbol]: !prev[selectedSymbol] }))}
              className="inline-flex items-center gap-1.5 text-[#9B9F9F] transition-colors hover:text-[#ECECEC]"
            >
              <Star
                className={cn(
                  'h-3.5 w-3.5',
                  watched[selectedSymbol] ? 'fill-[#EAB308] text-[#EAB308]' : '',
                )}
              />
              <span>{watched[selectedSymbol] ? 'Following' : 'Follow'}</span>
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-[#9B9F9F] transition-colors hover:text-[#ECECEC]"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Price Alert</span>
            </button>
          </div>
        </div>

        {/* Editorial Tabs */}
        <div className="mt-5 flex items-center gap-6 border-b border-white/[0.08]">
          {(
            [
              ['OVERVIEW', 'Overview'],
              ['POSITIONS', `Positions (${state.positions.length})`],
              ['ORDERS', `Orders (${state.orders.length})`],
              ['HISTORY', `History (${state.tradeHistory.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={cn(
                'relative pb-2.5 text-[13px] font-medium transition-colors',
                activeTab === id ? 'text-[#ECECEC]' : 'text-[#9B9F9F] hover:text-[#ECECEC]',
              )}
            >
              {label}
              {activeTab === id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#ECECEC]" />
              )}
            </button>
          ))}
        </div>

        {/* 2-Column Perplexity Finance Grid */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* LEFT COLUMN */}
          <div className="space-y-5">
            {/* Signature Chart + Metrics Card (#202222) */}
            <div className="overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#202222]">
              {/* Dual Price Strip */}
              <div className="grid grid-cols-1 divide-y divide-white/[0.06] border-b border-white/[0.06] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <div className="px-4 py-3">
                  <div className="flex items-baseline gap-2">
                    <span className="tabular-nums text-[16px] font-semibold text-[#ECECEC]">
                      {formatUsd(snap.price)}
                    </span>
                    <span
                      className={cn(
                        'tabular-nums text-[13px] font-medium',
                        isPositive ? 'text-[#22C55E]' : 'text-[#EF6461]',
                      )}
                    >
                      {priceDeltaUsd >= 0 ? '+' : ''}
                      {formatUsd(priceDeltaUsd)} {isPositive ? '↗' : '↘'} {formatPct(snap.change24hPct, true)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#767A7A]">
                    Aerodrome CL · Base Mainnet
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="flex items-baseline gap-2">
                    <span className="tabular-nums text-[16px] font-semibold text-[#ECECEC]">
                      {formatUsd(snap.oracleRiskPrice)}
                    </span>
                    <span className="tabular-nums text-[13px] font-medium text-[#22C55E]">
                      ↗ Active
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#767A7A]">
                    Oracle Risk Price · Chainlink + TWAP
                  </div>
                </div>
              </div>

              {/* Chart Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] p-0.5">
                    {RANGE_BUTTONS.map(({ label }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setSelectedRange(label)}
                        className={cn(
                          'rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors',
                          selectedRange === label
                            ? 'bg-[#2A2D2D] text-[#ECECEC]'
                            : 'text-[#767A7A] hover:text-[#ECECEC]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    aria-label="Date range"
                    className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                  >
                    <Calendar className="h-3.5 w-3.5" />
                  </button>

                  <div className="flex items-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] p-0.5">
                    <button
                      type="button"
                      onClick={() => setChartMode('AREA')}
                      title="Line chart"
                      className={cn(
                        'flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors',
                        chartMode === 'AREA' ? 'bg-[#2A2D2D] text-[#ECECEC]' : 'text-[#767A7A] hover:text-[#ECECEC]',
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
                        chartMode === 'CANDLE' ? 'bg-[#2A2D2D] text-[#ECECEC]' : 'text-[#767A7A] hover:text-[#ECECEC]',
                      )}
                    >
                      <CandlestickChart className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => chartRef.current?.timeScale().fitContent()}
                    title="Reset zoom"
                    className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    aria-label="More chart options"
                    className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Subtle BROKEX Watermark (matching Perplexity's top-right watermark) */}
                <span className="text-[13px] font-medium tracking-tight text-white/30">
                  brokex
                </span>
              </div>

              {/* Chart Canvas with exact Perplexity Finance dot-matrix texture */}
              <div
                className="h-[310px] w-full px-1"
                style={{
                  backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.065) 1px, transparent 1px)',
                  backgroundSize: '12px 12px',
                }}
              >
                <div ref={containerRef} className="h-full w-full" />
              </div>

              {/* 3-Column Metrics Table inside the same #202222 card */}
              <div className="grid grid-cols-1 divide-y divide-white/[0.06] border-t border-white/[0.06] text-[12px] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">24h DEX Volume</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {formatCompactUsd(snap.dexPoolVolume24hUsdc)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Borrow APR</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {borrowAprPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">24h Range</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {formatUsd(snap.low24h)}–{formatUsd(snap.high24h)}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Pool Liquidity</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {formatCompactUsd(snap.poolLiquidityUsdc)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Short Avail.</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {formatNumber(snap.availableShortShares, 0)} {selectedSymbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Max Leverage</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {(asset.maxLongLeverageBps / 10_000).toFixed(2)}x
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Open Fee</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {(state.admin.feeConfig.longOpenFeeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Close Fee</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {(state.admin.feeConfig.longCloseFeeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[#9B9F9F]">Liq. LTV</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">
                      {(asset.longLiqLtvBps / 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Positions & Orders Panel */}
            <div className="overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#202222]">
              <div className="h-[250px]">
                <PositionsPanel
                  onSelectMarket={setSelectedSymbol}
                  onTriggerClose={(symbol, direction, pct) => setPresetCloseTarget({ symbol, direction, pct })}
                />
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Perplexity Finance Asset Profile Card + Order Execution Card */}
          <div className="space-y-5">
            {/* Asset Profile Card (exact Perplexity Finance right card) */}
            <div className="rounded-[12px] border border-white/[0.08] bg-[#202222] p-4 text-[12px]">
              <div className="divide-y divide-white/[0.06]">
                <div className="flex items-center justify-between py-2 first:pt-0">
                  <span className="text-[#9B9F9F]">Symbol</span>
                  <span className="font-medium text-[#ECECEC]">{asset.symbol}</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#9B9F9F]">Network</span>
                  <span className="font-medium text-[#ECECEC]">Base (8453)</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#9B9F9F]">Execution Pool</span>
                  <span className="font-mono-addr text-[11px] text-[#ECECEC]">
                    {asset.poolAddress ? `${asset.poolAddress.slice(0, 6)}...${asset.poolAddress.slice(-4)}` : 'Unverified'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#9B9F9F]">Oracle Feed</span>
                  <span className="font-medium text-[#ECECEC]">
                    {asset.chainlinkDescription ?? 'Aerodrome TWAP'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#9B9F9F]">Decimals</span>
                  <span className="tabular-nums font-medium text-[#ECECEC]">{asset.assetDecimals}</span>
                </div>
              </div>

              <div className="mt-3 border-t border-white/[0.06] pt-3 text-[12px] leading-relaxed text-[#9B9F9F]">
                <p className={cn(!descExpanded && 'line-clamp-3')}>
                  {asset.name} ({asset.symbol}) is traded as a leveraged tokenized US equity on Base via
                  BROKEX V1, backed by physical stock custody in LongManager, isolated USDC vault
                  liquidity, and Aerodrome Slipstream CL execution pools.
                </p>
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#ECECEC] hover:underline"
                >
                  <span>{descExpanded ? 'Show less' : 'Show more'}</span>
                  <ChevronDown className={cn('h-3 w-3 transition-transform', descExpanded && 'rotate-180')} />
                </button>
              </div>
            </div>

            {/* Trade Execution Card */}
            <div className="overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#202222]">
              <OrderPanel
                symbol={selectedSymbol}
                presetCloseTarget={presetCloseTarget}
                onClearPreset={() => setPresetCloseTarget(null)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
