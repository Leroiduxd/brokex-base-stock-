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
  type Time,
} from 'lightweight-charts';
import {
  ArrowUp,
  Bell,
  Calendar,
  Camera,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  History,
  LineChart,
  Maximize2,
  Menu,
  Mic,
  Monitor,
  MoreHorizontal,
  MoreVertical,
  Plus,
  Search,
  Share2,
  Sparkles,
  Star,
  TrendingUp,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/cn';

const RANGES = ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'] as const;
const TABS = [
  'Aperçu',
  'Données financières',
  'Bénéfices',
  'Détenteurs',
  'Prédictions',
  'Données historiques',
  'Analyse',
] as const;

// Deterministic AAPL intraday curve matching the Perplexity Finance screenshot (354.00 -> 349.80 -> 351.86)
function buildAaplSeries(range: string) {
  const count = 140;
  const now = Math.floor(Date.now() / 1000);
  const step = range === '1D' ? 300 : range === '5D' ? 1800 : 86400;
  const start = now - count * step;
  const candles = [];
  let price = 353.85;

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    // Shape: dip from 353.85 down to ~349.6 around 60%, then recover toward 351.86
    const target =
      t < 0.38
        ? 353.85 - t * 4.2
        : t < 0.65
          ? 352.25 - (t - 0.38) * 9.5
          : 349.68 + (t - 0.65) * 6.2;
    const wave = Math.sin(i * 0.42) * 0.35 + Math.cos(i * 0.91) * 0.22;
    const open = price;
    const close = Number((target + wave).toFixed(2));
    const high = Number((Math.max(open, close) + 0.18 + Math.abs(Math.sin(i)) * 0.14).toFixed(2));
    const low = Number((Math.min(open, close) - 0.18 - Math.abs(Math.cos(i)) * 0.14).toFixed(2));
    const volume = Math.round(120_000 + Math.abs(Math.sin(i * 0.7)) * 280_000 + (i === 108 ? 900_000 : 0));
    candles.push({ time: start + i * step, open, high, low, close, volume });
    price = close;
  }
  return candles;
}

export const Trade1Page: React.FC = () => {
  const [selectedRange, setSelectedRange] = useState<(typeof RANGES)[number]>('1D');
  const [chartMode, setChartMode] = useState<'AREA' | 'CANDLE'>('AREA');
  const [activeTab, setActiveTab] = useState<(typeof TABS)[number]>('Aperçu');
  const [descExpanded, setDescExpanded] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [promptText, setPromptText] = useState('');

  const candles = useMemo(() => buildAaplSeries(selectedRange), [selectedRange]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#7A7E7E',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.03)', style: LineStyle.Dotted },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#686C6C', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2D2D' },
        horzLine: { color: '#686C6C', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2D2D' },
      },
      leftPriceScale: {
        visible: true,
        borderVisible: false,
        scaleMargins: { top: 0.16, bottom: 0.12 },
      },
      rightPriceScale: {
        visible: false,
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
        lineColor: '#EF6461',
        topColor: 'rgba(239, 100, 97, 0.22)',
        bottomColor: 'rgba(239, 100, 97, 0.0)',
        lineWidth: 2,
        priceScaleId: 'left',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      areaSeries.setData(candles.map((c) => ({ time: c.time as Time, value: c.close })));
      areaSeries.createPriceLine({
        price: 354.0,
        color: 'rgba(255, 255, 255, 0.32)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: 'Clôture préc. : 354,00 $US',
      });
    } else {
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#22C55E',
        downColor: '#EF6461',
        borderUpColor: '#22C55E',
        borderDownColor: '#EF6461',
        wickUpColor: '#22C55E',
        wickDownColor: '#EF6461',
        priceScaleId: 'left',
        priceLineVisible: false,
      });
      candleSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.88, bottom: 0 } });
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(34, 197, 94, 0.30)' : 'rgba(239, 100, 97, 0.30)',
      })),
    );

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
  }, [candles, chartMode]);

  return (
    <div className="flex min-h-screen w-full bg-[#15171B] text-[#ECEEF2]">
      {/* Left Icon Rail (exact Perplexity 52px rail, #15171B) */}
      <aside className="sticky top-0 hidden h-screen w-[52px] shrink-0 flex-col items-center justify-between border-r border-white/[0.06] bg-[#15171B] py-3 sm:flex">
        <div className="flex flex-col items-center gap-4">
          {/* Perplexity-style Prism Mark */}
          <div className="flex h-8 w-8 items-center justify-center text-[#ECECEC]">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M12 2v20M4 7l8 5 8-5M4 17l8-5 8 5M6 4v6M18 4v6M6 14v6M18 14v6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>

          <button
            type="button"
            aria-label="New"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <Plus className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="History"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <History className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="Finance"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#262929] text-[#ECECEC]"
          >
            <TrendingUp className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="Discover"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <Sparkles className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="More"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          <div className="my-1 h-px w-5 bg-white/[0.08]" />

          <button
            type="button"
            aria-label="Spaces"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <Users className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="Library"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <Folder className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="Recent"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9B9F9F] hover:bg-[#242626] hover:text-[#ECECEC]"
          >
            <Clock className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            aria-label="Upgrade"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.12] text-[#9B9F9F] hover:text-[#ECECEC]"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#D95D2E] text-[12px] font-semibold text-white">
            M
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (#15171B) */}
        <header className="sticky top-0 z-20 flex h-12 items-center justify-between gap-4 border-b border-white/[0.06] bg-[#15171B]/95 px-4 backdrop-blur-[10px] sm:px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-[#8E939E]">
            <span>Perplexity Finance</span>
            <ChevronRight className="h-3.5 w-3.5 text-[#686D78]" />
            <span className="font-medium text-[#ECEEF2]">AAPL</span>
          </div>

          <div className="relative hidden w-full max-w-[360px] md:block">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#767B86]" />
            <input
              type="text"
              placeholder="Rechercher des actions, des cryptos, et ..."
              className="h-8 w-full rounded-full border border-white/[0.08] bg-[#1F2125] pl-8.5 pr-3 text-[12px] text-[#ECEEF2] placeholder:text-[#767B86] focus:border-white/25 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-[#1B1D21] px-3 text-[12px] font-medium text-[#ECEEF2] hover:bg-[#232529]"
            >
              <Share2 className="h-3.5 w-3.5 text-[#8E939E]" />
              <span>Partager</span>
            </button>
            <button
              type="button"
              aria-label="Menu"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/[0.08] bg-[#1B1D21] text-[#8E939E] hover:bg-[#232529] hover:text-[#ECEEF2]"
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Centered Editorial Canvas */}
        <main className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-8">
          {/* Hero Row */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              {/* Apple Logo */}
              <div className="flex h-11 w-11 items-center justify-center text-white">
                <svg viewBox="0 0 24 24" className="h-9 w-9 fill-current" aria-hidden="true">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.67-.81 1.12-1.94 1-3.07-.96.04-2.13.64-2.82 1.45-.61.7-.15 1.85-1 2.96 1.07.08 2.15-.54 2.82-1.34z" />
                </svg>
              </div>
              <div>
                <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#ECECEC]">
                  Apple Inc.
                </h1>
                <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[#9B9F9F]">
                  <span>AAPL</span>
                  <span>·</span>
                  <span>NASDAQ</span>
                  <span>·</span>
                  <span aria-label="US">🇺🇸</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 text-[12px] text-[#9B9F9F]">
              <button
                type="button"
                onClick={() => setFollowed((v) => !v)}
                className="inline-flex items-center gap-1.5 transition-colors hover:text-[#ECECEC]"
              >
                <Star className={cn('h-3.5 w-3.5', followed && 'fill-[#EAB308] text-[#EAB308]')} />
                <span>Suivre</span>
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-[#ECECEC]"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Alerte de prix</span>
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="mt-5 flex items-center gap-5 overflow-x-auto border-b border-white/[0.08] no-scrollbar">
            {TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={cn(
                  'relative whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors',
                  activeTab === tab ? 'text-[#ECECEC]' : 'text-[#9B9F9F] hover:text-[#ECECEC]',
                )}
              >
                {tab}
                {activeTab === tab && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#ECECEC]" />
                )}
              </button>
            ))}
          </div>

          {/* 2-Column Body */}
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_316px]">
            {/* Left Column: Chart Card + Prompt Box */}
            <div className="space-y-4">
              <div className="overflow-hidden rounded-[12px] border border-white/[0.07] bg-[#1B1D21]">
                {/* Dual Price Header */}
                <div className="grid grid-cols-1 divide-y divide-white/[0.06] border-b border-white/[0.06] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  <div className="px-4 py-3">
                    <div className="flex items-baseline gap-2">
                      <span className="tabular-nums text-[15px] font-semibold text-[#ECECEC]">
                        351,19 $US
                      </span>
                      <span className="tabular-nums text-[12px] font-medium text-[#EF6461]">
                        -2,81 $US ↘ 0,79 %
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#767A7A]">
                      À la clôture : 1 déc., 16:00:01 UTC-5
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="flex items-baseline gap-2">
                      <span className="tabular-nums text-[15px] font-semibold text-[#ECECEC]">
                        351,86 $US
                      </span>
                      <span className="tabular-nums text-[12px] font-medium text-[#22C55E]">
                        +0,67 $US ↗ 0,19 %
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#767A7A]">
                      Après la clôture : 1 déc., 18:26:08 UTC-5
                    </div>
                  </div>
                </div>

                {/* Chart Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] p-0.5">
                      {RANGES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setSelectedRange(r)}
                          className={cn(
                            'rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors',
                            selectedRange === r
                              ? 'bg-[#2A2D2D] text-[#ECECEC]'
                              : 'text-[#767A7A] hover:text-[#ECECEC]',
                          )}
                        >
                          {r}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      aria-label="Calendrier"
                      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                    </button>

                    <div className="flex items-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] p-0.5">
                      <button
                        type="button"
                        onClick={() => setChartMode('AREA')}
                        className={cn(
                          'flex h-6 w-7 items-center justify-center rounded-[6px]',
                          chartMode === 'AREA' ? 'bg-[#2A2D2D] text-[#ECECEC]' : 'text-[#767A7A]',
                        )}
                      >
                        <LineChart className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMode('CANDLE')}
                        className={cn(
                          'flex h-6 w-7 items-center justify-center rounded-[6px]',
                          chartMode === 'CANDLE' ? 'bg-[#2A2D2D] text-[#ECECEC]' : 'text-[#767A7A]',
                        )}
                      >
                        <CandlestickChart className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-white/[0.06] bg-[#191A1A] px-2.5 text-[11px] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <span>Comparer</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>

                    <button
                      type="button"
                      aria-label="Capture"
                      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => chartRef.current?.timeScale().fitContent()}
                      aria-label="Agrandir"
                      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      aria-label="Plus"
                      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.06] bg-[#191A1A] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <span className="text-[13px] font-medium tracking-tight text-white/30">
                    perplexity
                  </span>
                </div>

                {/* Dot-Matrix Chart Canvas (#1E1F22) */}
                <div
                  className="relative h-[270px] w-full bg-[#1E1F22]"
                  style={{
                    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.065) 1px, transparent 1px)',
                    backgroundSize: '12px 12px',
                  }}
                >
                  <div ref={containerRef} className="h-full w-full" />
                  <span className="pointer-events-none absolute right-4 top-[52px] text-[11px] text-[#9B9F9F]">
                    Clôture préc. : 354,00 $US
                  </span>
                </div>

                {/* 3-Column Metrics Table */}
                <div className="grid grid-cols-1 divide-y divide-white/[0.06] border-t border-white/[0.06] text-[12px] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="divide-y divide-white/[0.06]">
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">PER prévisionnel</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">37,86</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">PER historique</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">39,15</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Plage sur 52 semaines</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">243,42 $US–360,83 $US</span>
                    </div>
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Capitalisation boursière</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">5,10 Bn $US</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Fourchette du jour</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">348,45 $US–351,72 $US</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">BPA</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">8,73 $US</span>
                    </div>
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Ouverture</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">353,80 $US</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Rendement du dividende</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">0,31 %</span>
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#9B9F9F]">Volume</span>
                      <span className="tabular-nums font-medium text-[#ECECEC]">48,21 M</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Perplexity Prompt Bar (#1F2125) */}
              <div className="rounded-[14px] border border-white/[0.07] bg-[#1F2125] p-3">
                <input
                  type="text"
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  placeholder="Poser une question sur Apple Inc. (AAPL)..."
                  className="w-full bg-transparent px-1 pb-3 text-[13px] text-[#ECECEC] placeholder:text-[#767A7A] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Ajouter"
                      className="flex h-7 w-7 items-center justify-center rounded-full text-[#9B9F9F] hover:bg-[#2A2D2D] hover:text-[#ECECEC]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#262929] px-2.5 text-[12px] text-[#ECECEC]"
                    >
                      <Search className="h-3.5 w-3.5 text-[#9B9F9F]" />
                      <span>Recherche</span>
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-[#9B9F9F] hover:bg-[#262929] hover:text-[#ECECEC]"
                    >
                      <Monitor className="h-3.5 w-3.5" />
                      <span>Computer</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-[12px] text-[#9B9F9F] hover:text-[#ECECEC]"
                    >
                      <span>Modèle</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Dictée vocale"
                      className="flex h-7 w-7 items-center justify-center rounded-full text-[#9B9F9F] hover:bg-[#2A2D2D] hover:text-[#ECECEC]"
                    >
                      <Mic className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Envoyer"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ECECEC] text-[#191A1A] hover:bg-white"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Company Profile + Consensus des analystes */}
            <div className="space-y-4">
              {/* Company Profile Card (#1B1D21) */}
              <div className="rounded-[12px] border border-white/[0.07] bg-[#1B1D21] p-4 text-[12px]">
                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between py-2 first:pt-0">
                    <span className="text-[#9B9F9F]">Symbole</span>
                    <span className="font-medium text-[#ECECEC]">AAPL</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Date d&apos;introduction en bourse</span>
                    <span className="font-medium text-[#ECECEC]">12 déc. 1980</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">PDG</span>
                    <span className="font-medium text-[#ECECEC]">John Ternus</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Employés à temps plein</span>
                    <span className="tabular-nums font-medium text-[#ECECEC]">167 k</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Secteur</span>
                    <span className="font-medium text-[#ECECEC]">Technology</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Industrie</span>
                    <span className="font-medium text-[#ECECEC]">Consumer Electronics</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Pays</span>
                    <span className="font-medium text-[#ECECEC]">États-Unis</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#9B9F9F]">Bourse</span>
                    <span className="font-medium text-[#ECECEC]">NASDAQ Global Select</span>
                  </div>
                </div>

                <div className="mt-3 border-t border-white/[0.06] pt-3 text-[12px] leading-relaxed text-[#B8BCBC]">
                  <p className={cn(!descExpanded && 'line-clamp-4')}>
                    Apple Inc. (NASDAQ: AAPL), headquartered in Cupertino, California and led by CEO
                    John Ternus (who succeeded Tim Cook in September 2026), designs and sells premium
                    consumer electronics, including iPhone, Mac, iPad, wearables, and services.
                  </p>
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#9B9F9F] hover:text-[#ECECEC]"
                  >
                    <span>{descExpanded ? 'Voir moins' : 'Voir plus'}</span>
                    <ChevronDown className={cn('h-3 w-3 transition-transform', descExpanded && 'rotate-180')} />
                  </button>
                </div>
              </div>

              {/* Consensus des analystes Card (#1B1D21) */}
              <div className="rounded-[12px] border border-white/[0.07] bg-[#1B1D21] p-4 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#ECECEC]">
                    Consensus des analystes
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 text-[11px] text-[#9B9F9F] hover:text-[#ECECEC]"
                  >
                    <span>Tout voir</span>
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between">
                  <span className="rounded-[6px] bg-[#22C55E]/15 px-2 py-0.5 text-[11px] font-medium text-[#22C55E]">
                    Acheter
                  </span>
                  <span className="text-[11px] text-[#9B9F9F]">28 analystes</span>
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px]">
                  <span className="text-[#EF6461]">
                    <strong className="font-semibold">3</strong> Baissier
                  </span>
                  <span className="text-[#9B9F9F]">
                    <strong className="font-semibold">7</strong> Neutre
                  </span>
                  <span className="text-[#22C55E]">
                    <strong className="font-semibold">18</strong> Haussier
                  </span>
                </div>

                {/* 28-segment Consensus Bar */}
                <div
                  className="mt-2 grid gap-[3px]"
                  style={{ gridTemplateColumns: 'repeat(28, minmax(0, 1fr))' }}
                >
                  {Array.from({ length: 28 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={cn(
                        'h-1.5 rounded-full',
                        idx < 3 ? 'bg-[#EF6461]' : idx < 10 ? 'bg-[#686C6C]' : 'bg-[#22C55E]',
                      )}
                    />
                  ))}
                </div>

                <div className="mt-3 flex items-center justify-between tabular-nums text-[11px] text-[#9B9F9F]">
                  <span>250 $US</span>
                  <span>344,32 $US</span>
                  <span className="font-medium text-[#ECECEC]">351,19 $US</span>
                  <span>425 $US</span>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};
