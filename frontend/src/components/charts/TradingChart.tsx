import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';
import { Maximize2 } from 'lucide-react';
import { generateDeterministicCandles } from '@/services/providers/mock/ohlcvGenerator';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { calculatePositionMetrics, formatCompactUsd, formatPct, formatUsd } from '@/lib/math';
import type { MarketSymbol, OhlcvCandle, Timeframe } from '@/types/protocol';
import { cn } from '@/lib/cn';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D'];

interface ChartThemeTokens {
  grid: string;
  crosshair: string;
  axis: string;
  surface3: string;
  separator: string;
  positive: string;
  negative: string;
  warning: string;
  accent: string;
  volumeUp: string;
  volumeDown: string;
  fontSans: string;
}

function readChartTokens(): ChartThemeTokens {
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string) => styles.getPropertyValue(name).trim();
  return {
    grid: get('--chart-grid'),
    crosshair: get('--chart-crosshair'),
    axis: get('--chart-axis'),
    surface3: get('--surface-3'),
    separator: get('--separator'),
    positive: get('--positive'),
    negative: get('--negative'),
    warning: get('--warning'),
    accent: get('--accent'),
    volumeUp: get('--chart-volume-up'),
    volumeDown: get('--chart-volume-down'),
    fontSans: get('--font-sans'),
  };
}

interface TradingChartProps {
  symbol: MarketSymbol;
  currentPrice: number;
}

export const TradingChart: React.FC<TradingChartProps> = ({ symbol, currentPrice }) => {
  const { state, tickSeq } = useMockProtocol();
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const tokensRef = useRef<ChartThemeTokens | null>(null);

  const baseCandles = useMemo(
    () => generateDeterministicCandles(symbol, timeframe, 160),
    [symbol, timeframe],
  );
  const [hovered, setHovered] = useState<OhlcvCandle | null>(null);

  const liveLastCandle = useMemo(() => {
    const last = baseCandles[baseCandles.length - 1];
    if (!last) return null;
    return {
      ...last,
      close: currentPrice,
      high: Math.max(last.high, currentPrice),
      low: Math.min(last.low, currentPrice),
      volume: last.volume + tickSeq * 920,
    };
  }, [baseCandles, currentPrice, tickSeq]);

  const activeBar = hovered ?? liveLastCandle;
  const barDeltaPct =
    activeBar && activeBar.open > 0 ? ((activeBar.close - activeBar.open) / activeBar.open) * 100 : 0;

  // Initialize Lightweight Charts instance once using CSS design tokens
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const tk = readChartTokens();
    tokensRef.current = tk;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: tk.axis,
        fontFamily: tk.fontSans,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: tk.grid },
        horzLines: { color: tk.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: tk.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: tk.surface3,
        },
        horzLine: {
          color: tk.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: tk.surface3,
        },
      },
      rightPriceScale: {
        borderColor: tk.separator,
        scaleMargins: {
          top: 0.08,
          bottom: 0.25,
        },
      },
      timeScale: {
        borderColor: tk.separator,
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: tk.positive,
      downColor: tk.negative,
      borderUpColor: tk.positive,
      borderDownColor: tk.negative,
      wickUpColor: tk.positive,
      wickDownColor: tk.negative,
      priceLineVisible: true,
      priceLineColor: tk.accent,
      priceLineStyle: LineStyle.Dashed,
      lastValueVisible: true,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });

    chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top: 0.78,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // Load dataset when symbol or timeframe changes
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const tk = tokensRef.current;
    if (!chart || !candleSeries || !volumeSeries || !tk) return;

    candleSeries.setData(
      baseCandles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    volumeSeries.setData(
      baseCandles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? tk.volumeUp : tk.volumeDown,
      })),
    );

    chart.timeScale().fitContent();
    setHovered(null);

    const lookup = new Map<number, OhlcvCandle>(baseCandles.map((c) => [c.time, c]));
    const handleCrosshairMove = (param: { time?: Time }) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      setHovered(lookup.get(param.time) ?? null);
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
    };
  }, [baseCandles]);

  // Stream live updates to the active candle on every simulated tick
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const tk = tokensRef.current;
    if (!candleSeries || !volumeSeries || !liveLastCandle || !tk) return;

    candleSeries.update({
      time: liveLastCandle.time as Time,
      open: liveLastCandle.open,
      high: liveLastCandle.high,
      low: liveLastCandle.low,
      close: liveLastCandle.close,
    });

    volumeSeries.update({
      time: liveLastCandle.time as Time,
      value: liveLastCandle.volume,
      color: liveLastCandle.close >= liveLastCandle.open ? tk.volumeUp : tk.volumeDown,
    });
  }, [liveLastCandle]);

  // Plot open Position Entry & Liquidation lines directly on the chart
  const marketPositions = useMemo(
    () => state.positions.filter((p) => p.symbol === symbol),
    [state.positions, symbol],
  );

  useEffect(() => {
    const series = candleSeriesRef.current;
    const tk = tokensRef.current;
    if (!series || !tk) return;

    for (const line of priceLinesRef.current) {
      series.removePriceLine(line);
    }
    priceLinesRef.current = [];

    const cfg = state.assets[symbol];
    for (const pos of marketPositions) {
      const m = calculatePositionMetrics(pos, currentPrice, cfg);
      const entryLine = series.createPriceLine({
        price: pos.entryPrice,
        color: pos.direction === 'LONG' ? tk.positive : tk.negative,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `${pos.direction} ENTRY`,
      });
      priceLinesRef.current.push(entryLine);

      if (m.liquidationPrice > 0) {
        const liqLine = series.createPriceLine({
          price: m.liquidationPrice,
          color: tk.warning,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `${pos.direction} LIQ`,
        });
        priceLinesRef.current.push(liqLine);
      }
    }
  }, [marketPositions, symbol, state.assets, currentPrice]);

  return (
    <div className="terminal-panel flex h-full flex-col overflow-hidden">
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--separator)] px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-[10px] bg-[var(--surface-2)] p-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={cn(
                  'rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition-colors duration-200',
                  timeframe === tf
                    ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
                )}
              >
                {tf}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => chartRef.current?.timeScale().fitContent()}
            title="Reset chart zoom"
            aria-label="Reset chart zoom"
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Crosshair OHLC + DEX Pool Volume Readout */}
        {activeBar && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-[12px] text-[var(--text-tertiary)]">
            <span>
              O <span className="font-medium text-[var(--text-primary)]">{formatUsd(activeBar.open)}</span>
            </span>
            <span>
              H <span className="font-medium text-[var(--positive)]">{formatUsd(activeBar.high)}</span>
            </span>
            <span>
              L <span className="font-medium text-[var(--negative)]">{formatUsd(activeBar.low)}</span>
            </span>
            <span>
              C <span className="font-medium text-[var(--text-primary)]">{formatUsd(activeBar.close)}</span>
            </span>
            <span
              className={cn(
                'rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium',
                barDeltaPct >= 0
                  ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                  : 'bg-[var(--negative-bg)] text-[var(--negative)]',
              )}
            >
              {formatPct(barDeltaPct, true)}
            </span>
            <span className="border-l border-[var(--separator)] pl-3">
              DEX Vol{' '}
              <span className="font-medium text-[var(--text-primary)]">
                {formatCompactUsd(activeBar.volume)}
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Lightweight Charts Canvas (transparent background over surface-1) */}
      <div className="relative min-h-[380px] w-full flex-1 bg-transparent">
        <div ref={containerRef} className="h-full w-full" />
        <div className="pointer-events-none absolute left-3.5 top-3 flex items-center gap-2 rounded-[6px] border border-[var(--separator)] bg-[var(--surface-2)]/90 px-2.5 py-1 text-[11px]">
          <span className="font-medium text-[var(--text-primary)]">{symbol} / USDC</span>
          <span className="tabular-nums font-medium text-[var(--text-secondary)]">
            {formatUsd(currentPrice)}
          </span>
          {marketPositions.length > 0 && (
            <span className="text-[11px] font-medium text-[var(--positive)]">
              {marketPositions.length} active
            </span>
          )}
        </div>
      </div>

      {/* Volume Source Footnote */}
      <div className="flex items-center justify-between border-t border-[var(--separator)] px-4 py-2 text-[11px] text-[var(--text-tertiary)]">
        <span>Aerodrome CL Pool Volume (Base)</span>
        <span className="hidden tabular-nums sm:inline">DEX OHLCV</span>
      </div>
    </div>
  );
};
