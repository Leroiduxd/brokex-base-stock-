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
import { useTranslation } from 'react-i18next';
import { generateDeterministicCandles } from '@/services/providers/mock/ohlcvGenerator';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import { calculatePositionMetrics, formatCompactUsd, formatPct, formatUsd } from '@/lib/math';
import type { MarketSymbol, OhlcvCandle, Timeframe } from '@/types/protocol';
import { cn } from '@/lib/cn';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D'];

interface TradingChartProps {
  symbol: MarketSymbol;
  currentPrice: number;
}

export const TradingChart: React.FC<TradingChartProps> = ({ symbol, currentPrice }) => {
  const { t } = useTranslation();
  const { state, tickSeq } = useMockProtocol();
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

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

  // Initialize Lightweight Charts instance once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#10151F' },
        textColor: '#8A94A8',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.03)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.03)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(255, 255, 255, 0.22)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#161C28',
        },
        horzLine: {
          color: 'rgba(255, 255, 255, 0.22)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#161C28',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.06)',
        scaleMargins: {
          top: 0.08,
          bottom: 0.25,
        },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.06)',
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#22C58B',
      downColor: '#F0545B',
      borderUpColor: '#22C58B',
      borderDownColor: '#F0545B',
      wickUpColor: '#22C58B',
      wickDownColor: '#F0545B',
      priceLineVisible: true,
      priceLineColor: '#0052FF',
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
    if (!chart || !candleSeries || !volumeSeries) return;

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
        color: c.close >= c.open ? 'rgba(34, 197, 139, 0.22)' : 'rgba(240, 84, 91, 0.22)',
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
    if (!candleSeries || !volumeSeries || !liveLastCandle) return;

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
      color:
        liveLastCandle.close >= liveLastCandle.open
          ? 'rgba(34, 197, 139, 0.28)'
          : 'rgba(240, 84, 91, 0.28)',
    });
  }, [liveLastCandle]);

  // Plot open Position Entry & Liquidation lines directly on the chart
  const marketPositions = useMemo(
    () => state.positions.filter((p) => p.symbol === symbol),
    [state.positions, symbol],
  );

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    for (const line of priceLinesRef.current) {
      series.removePriceLine(line);
    }
    priceLinesRef.current = [];

    const cfg = state.assets[symbol];
    for (const pos of marketPositions) {
      const m = calculatePositionMetrics(pos, currentPrice, cfg);
      const entryLine = series.createPriceLine({
        price: pos.entryPrice,
        color: pos.direction === 'LONG' ? '#22C58B' : '#F0545B',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `${pos.direction} ENTRY`,
      });
      priceLinesRef.current.push(entryLine);

      if (m.liquidationPrice > 0) {
        const liqLine = series.createPriceLine({
          price: m.liquidationPrice,
          color: '#E5A93B',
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
        <div className="flex items-center gap-1">
          <div className="flex items-center gap-0.5 rounded-md bg-[var(--bg-subtle)] p-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={cn(
                  'rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-all duration-150',
                  timeframe === tf
                    ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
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
            className="ml-1 rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Crosshair OHLC + DEX Pool Volume Readout */}
        {activeBar && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-num text-[11px] text-[var(--text-secondary)]">
            <span>
              O <strong className="font-semibold text-[var(--text-primary)]">{formatUsd(activeBar.open)}</strong>
            </span>
            <span>
              H <strong className="font-semibold text-[var(--positive)]">{formatUsd(activeBar.high)}</strong>
            </span>
            <span>
              L <strong className="font-semibold text-[var(--negative)]">{formatUsd(activeBar.low)}</strong>
            </span>
            <span>
              C <strong className="font-semibold text-[var(--text-primary)]">{formatUsd(activeBar.close)}</strong>
            </span>
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                barDeltaPct >= 0
                  ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                  : 'bg-[var(--negative-bg)] text-[var(--negative)]',
              )}
            >
              {formatPct(barDeltaPct, true)}
            </span>
            <span className="border-l border-[var(--border-subtle)] pl-3">
              DEX Vol{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {formatCompactUsd(activeBar.volume)}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* Lightweight Charts Canvas */}
      <div className="relative min-h-[380px] flex-1 w-full bg-[var(--bg-surface)]">
        <div ref={containerRef} className="h-full w-full" />
        <div className="pointer-events-none absolute left-3 top-2.5 flex items-center gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/90 px-2.5 py-1 text-[11px] backdrop-blur-[4px]">
          <span className="font-semibold text-[var(--text-primary)]">{symbol} / USDC</span>
          <span className="text-[var(--border-strong)]">·</span>
          <span className="font-mono-num font-medium text-[var(--text-primary)]">{formatUsd(currentPrice)}</span>
          {marketPositions.length > 0 && (
            <>
              <span className="text-[var(--border-strong)]">·</span>
              <span className="text-[10px] font-medium text-[var(--positive)]">
                {marketPositions.length} active position overlay
              </span>
            </>
          )}
        </div>
      </div>

      {/* Volume Source Footnote */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)]">
        <span>{t('trade.volumeDisclaimer')}</span>
        <span className="hidden sm:inline font-mono-num text-[10px]">
          MockOhlcvProvider · Lightweight Charts
        </span>
      </div>
    </div>
  );
};
