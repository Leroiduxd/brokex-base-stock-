import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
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
import { Info, Layers, Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { generateDeterministicCandles } from '@/services/providers/mock/ohlcvGenerator';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { PoolDepthRail } from '@/components/trading/PoolDepthRail';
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
  const { t } = useTranslation();
  const { state, tickSeq } = useMockProtocol();
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [depthOpen, setDepthOpen] = useState(false);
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
          top: 0.1,
          bottom: 0.2,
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

    // Volume histogram occupies the bottom ~18%
    chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top: 0.82,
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
    <div className="relative h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Lightweight Charts Canvas fills 100% of remaining height */}
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-Left Overlaid Toolbar: Timeframes + OHLC Legend */}
      <div className="pointer-events-none absolute left-3 top-2.5 right-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-[6px] bg-[var(--surface-1)]/85 px-2 py-1 backdrop-blur-[8px]">
          <div className="flex items-center gap-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={cn(
                  'rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                  timeframe === tf
                    ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
                )}
              >
                {tf}
              </button>
            ))}
          </div>

          <span className="h-3 w-px bg-[var(--separator)]" />

          {activeBar && (
            <div className="hidden flex-wrap items-center gap-x-2.5 tabular-nums text-[11px] text-[var(--text-tertiary)] sm:flex">
              <span>
                O <span className="text-[var(--text-primary)]">{formatUsd(activeBar.open)}</span>
              </span>
              <span>
                H <span className="text-[var(--positive)]">{formatUsd(activeBar.high)}</span>
              </span>
              <span>
                L <span className="text-[var(--negative)]">{formatUsd(activeBar.low)}</span>
              </span>
              <span>
                C <span className="text-[var(--text-primary)]">{formatUsd(activeBar.close)}</span>
              </span>
              <span
                className={cn(
                  'font-medium',
                  barDeltaPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                )}
              >
                {formatPct(barDeltaPct, true)}
              </span>
              <span className="flex items-center gap-1">
                <span>Vol {formatCompactUsd(activeBar.volume)}</span>
                <Tooltip.Provider delayDuration={150}>
                  <Tooltip.Root>
                    <Tooltip.Trigger asChild>
                      <button
                        type="button"
                        aria-label={t('trade.volumeDisclaimer')}
                        className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        <Info className="h-3 w-3" />
                      </button>
                    </Tooltip.Trigger>
                    <Tooltip.Portal>
                      <Tooltip.Content
                        sideOffset={6}
                        className="z-50 max-w-[240px] rounded-[8px] border border-[var(--separator)] bg-[var(--surface-3)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)]"
                      >
                        {t('trade.volumeDisclaimer')}
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                </Tooltip.Provider>
              </span>
            </div>
          )}
        </div>

        {/* Top-Right Overlaid Controls: Fit + Depth Overlay Toggle */}
        <div className="pointer-events-auto flex items-center gap-1 rounded-[6px] bg-[var(--surface-1)]/85 px-1.5 py-1 backdrop-blur-[8px]">
          <button
            type="button"
            onClick={() => chartRef.current?.timeScale().fitContent()}
            title="Reset chart zoom"
            aria-label="Reset chart zoom"
            className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => setDepthOpen((v) => !v)}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors',
              depthOpen
                ? 'bg-[var(--surface-3)] text-[var(--text-primary)]'
                : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]',
            )}
          >
            <Layers className="h-3 w-3" />
            <span>{t('trade.depth')}</span>
          </button>
        </div>
      </div>

      {/* Compact Right-Edge Depth Overlay (closed by default) */}
      {depthOpen && (
        <div className="animate-modal-rise absolute bottom-2 right-2 top-11 z-20 w-[216px] overflow-hidden rounded-[8px] border border-[var(--separator)] bg-[var(--surface-1)]/95 backdrop-blur-[12px]">
          <PoolDepthRail symbol={symbol} />
        </div>
      )}
    </div>
  );
};
