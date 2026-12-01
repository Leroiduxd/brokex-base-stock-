import type { OhlcvProvider } from '@/services/interfaces/providers';
import type { HistoricalPoint, MarketSymbol, OhlcvCandle, Timeframe } from '@/types/protocol';

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
};

// Fixed reference timestamp for deterministic seeded candles (2026-12-01 00:00:00 UTC)
const DEMO_ANCHOR_TS = 1796083200;

export const MARKET_BASE_PRICES: Record<MarketSymbol, { price: number; vol: number; change24h: number; seed: number }> = {
  NVDAc: { price: 142.85, vol: 0.0115, change24h: 2.84, seed: 101 },
  AAPLc: { price: 234.40, vol: 0.0068, change24h: 0.92, seed: 202 },
  MSFTc: { price: 428.15, vol: 0.0074, change24h: -0.46, seed: 303 },
  GOOGLc: { price: 178.90, vol: 0.0085, change24h: 1.35, seed: 404 },
  AMZNc: { price: 212.60, vol: 0.0092, change24h: 1.78, seed: 505 },
  METAc: { price: 594.20, vol: 0.0108, change24h: -1.14, seed: 606 },
  TSLAc: { price: 348.75, vol: 0.0165, change24h: 4.12, seed: 707 },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDeterministicCandles(
  symbol: MarketSymbol,
  timeframe: Timeframe,
  count = 160,
): OhlcvCandle[] {
  const cfg = MARKET_BASE_PRICES[symbol];
  const stepSec = TIMEFRAME_SECONDS[timeframe];
  const tfMultiplier = Math.sqrt(stepSec / 3600);
  const rand = mulberry32(cfg.seed * 31 + stepSec);

  // Build backwards from target final close so last candle always lands cleanly on cfg.price
  const returns: number[] = [];
  let drift = 0;
  for (let i = 0; i < count; i++) {
    const u1 = Math.max(1e-6, rand());
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    // Mild mean-reverting momentum for realistic equity price action
    drift = drift * 0.65 + z * cfg.vol * tfMultiplier * 0.35;
    const r = drift + z * cfg.vol * tfMultiplier * 0.65;
    returns.push(r);
  }

  // Reconstruct price path anchored at end = cfg.price
  const closes = new Array<number>(count);
  closes[count - 1] = cfg.price;
  for (let i = count - 2; i >= 0; i--) {
    closes[i] = Math.max(1, closes[i + 1] / Math.exp(returns[i + 1]));
  }

  const baseVolumePerHour: Record<MarketSymbol, number> = {
    NVDAc: 145_000,
    AAPLc: 88_000,
    MSFTc: 76_000,
    GOOGLc: 54_000,
    AMZNc: 62_000,
    METAc: 49_000,
    TSLAc: 118_000,
  };

  const candles: OhlcvCandle[] = [];
  const startTime = DEMO_ANCHOR_TS - (count - 1) * stepSec;

  for (let i = 0; i < count; i++) {
    const time = startTime + i * stepSec;
    const close = Number(closes[i].toFixed(2));
    const open = i === 0 ? Number((close * (1 - returns[0] * 0.5)).toFixed(2)) : candles[i - 1].close;
    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const wickSpread = Math.max(0.02, Math.abs(close - open) * (0.35 + rand() * 0.9) + close * cfg.vol * tfMultiplier * 0.25);
    const high = Number((bodyMax + wickSpread * (0.3 + rand() * 0.7)).toFixed(2));
    const low = Number(Math.max(0.5, bodyMin - wickSpread * (0.3 + rand() * 0.7)).toFixed(2));

    const volScale = stepSec / 3600;
    const activitySpike = 0.55 + Math.abs(returns[i]) / Math.max(0.002, cfg.vol * tfMultiplier) * 0.9 + rand() * 0.6;
    const volume = Math.round(baseVolumePerHour[symbol] * volScale * activitySpike);

    candles.push({ time, open, high, low, close, volume });
  }

  return candles;
}

export class MockOhlcvProvider implements OhlcvProvider {
  readonly sourceName = 'mock' as const;

  async getCandles(symbol: MarketSymbol, timeframe: Timeframe, limit = 160): Promise<OhlcvCandle[]> {
    return generateDeterministicCandles(symbol, timeframe, limit);
  }
}

export function generateProtocolHistory(days = 90): HistoricalPoint[] {
  const rand = mulberry32(90210);
  const points: HistoricalPoint[] = [];
  const startTs = DEMO_ANCHOR_TS - (days - 1) * 86400;

  let tvl = 2_150_000;
  let sharePrice = 1.0;

  for (let i = 0; i < days; i++) {
    const ts = startTs + i * 86400;
    const d = new Date(ts * 1000);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const growth = 0.0085 + (rand() - 0.36) * 0.018;
    tvl = Math.max(1_800_000, tvl * (1 + growth));
    if (i === days - 1) tvl = 4_850_000;

    // Smooth, realistic simulated share price accrual from long interest + Vault Aave + LP fee share
    const dailyYield = 0.00042 + (rand() - 0.42) * 0.00028;
    sharePrice = sharePrice * (1 + dailyYield);
    if (i === days - 1) sharePrice = 1.0412;

    const utilPct = Math.min(72, Math.max(28, 38 + (i / days) * 14 + Math.sin(i / 7) * 6 + (rand() - 0.5) * 4));
    const deployedUsdc = Math.round((tvl * utilPct) / 100);
    const availableUsdc = Math.max(0, Math.round(tvl - deployedUsdc));

    const dailyVolume = Math.round(420_000 + (i / days) * 1_150_000 + rand() * 580_000);
    const longOi = Math.round(deployedUsdc * 1.48);
    const shortOi = Math.round(longOi * (0.34 + rand() * 0.09));
    const dailyRev = Math.round(dailyVolume * 0.00085 + shortOi * 0.00022);

    points.push({
      date: label,
      timestamp: ts,
      sharePrice: Number(sharePrice.toFixed(4)),
      tvlUsdc: Math.round(tvl),
      utilizationPct: Number(utilPct.toFixed(2)),
      deployedUsdc,
      availableUsdc,
      tradingVolumeUsdc: dailyVolume,
      longOiUsdc: longOi,
      shortOiUsdc: shortOi,
      protocolRevenueUsdc: dailyRev,
    });
  }

  return points;
}
