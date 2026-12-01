import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import {
  calculateSharePrice,
  calculateVaultNav,
  formatCompactUsd,
  formatPct,
  formatUsd,
} from '@/lib/math';
import { InfrastructureSection } from '@/components/layout/InfrastructureSection';

export const StatisticsPage: React.FC = () => {
  const { t } = useTranslation();
  const { state, history } = useMockProtocol();

  const nav = calculateVaultNav(state.vault);
  const sharePrice = calculateSharePrice(state.vault);

  const aggregates = useMemo(() => {
    let longOi = 0;
    let shortOi = 0;
    let activeMarkets = 0;
    for (const sym of MARKET_LIST) {
      const s = state.snapshots[sym];
      longOi += s.longOpenInterestUsdc;
      shortOi += s.shortOpenInterestUsdc;
      if (state.assets[sym].active) activeMarkets += 1;
    }
    const cumulativeVolume = history.reduce((sum, p) => sum + p.tradingVolumeUsdc, 0);
    const totalRevenue =
      state.longAccounting.brokexLongFeeRevenueUsdc +
      state.shortAccounting.shortFeeRevenueUsdc +
      state.shortAccounting.shortInterestRevenueUsdc +
      state.shortAccounting.shortAaveYieldUsdc;

    return {
      longOi,
      shortOi,
      totalOi: longOi + shortOi,
      activeMarkets,
      cumulativeVolume,
      totalRevenue,
      activeTraders: 418,
    };
  }, [state.snapshots, state.assets, state.longAccounting, state.shortAccounting, history]);

  const marketActivityData = useMemo(
    () =>
      MARKET_LIST.map((sym) => {
        const s = state.snapshots[sym];
        const a = state.assets[sym];
        return {
          symbol: sym,
          name: a.name,
          logoPath: a.logoPath,
          verifiedPool: a.verifiedPool,
          dexVolume24h: s.dexPoolVolume24hUsdc,
          longOi: s.longOpenInterestUsdc,
          shortOi: s.shortOpenInterestUsdc,
          liquidity: s.poolLiquidityUsdc,
          change24h: s.change24hPct,
        };
      }),
    [state.snapshots, state.assets],
  );

  const recent30 = useMemo(() => history.slice(-30), [history]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-5 lg:p-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              {t('statistics.title')}
            </h1>
            <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--warning)]">
              {t('app.demoMode')}
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
            {t('statistics.subtitle')}
          </p>
        </div>
      </div>

      {/* 10 Protocol KPIs (2 rows x 5) */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: t('statistics.vaultTvl'), value: formatCompactUsd(nav) },
          { label: t('statistics.tradingVolume'), value: formatCompactUsd(aggregates.cumulativeVolume) },
          { label: t('statistics.longOi'), value: formatCompactUsd(aggregates.longOi) },
          { label: t('statistics.shortOi'), value: formatCompactUsd(aggregates.shortOi) },
          { label: t('statistics.totalOi'), value: formatCompactUsd(aggregates.totalOi) },
          { label: t('statistics.activeTraders'), value: aggregates.activeTraders.toLocaleString('en-US') },
          { label: t('statistics.activeMarkets'), value: `${aggregates.activeMarkets} / ${MARKET_LIST.length}` },
          { label: t('statistics.protocolRevenue'), value: formatUsd(aggregates.totalRevenue, 0) },
          { label: t('statistics.lpNav'), value: formatCompactUsd(nav) },
          { label: t('statistics.lpSharePrice'), value: `$${sharePrice.toFixed(4)}` },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5"
          >
            <div className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</div>
            <div className="mt-1.5 font-mono-num text-base font-semibold text-[var(--text-primary)]">
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* 6 Analytics Charts Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. TVL History */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.tvlHistory')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">90-day simulated BrokexVault NAV trajectory</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history}>
                <defs>
                  <linearGradient id="tvlGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0052FF" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0052FF" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => formatCompactUsd(v)} />
                <Tooltip formatter={(v: number) => [formatCompactUsd(v), 'Vault TVL']} contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }} />
                <Area type="monotone" dataKey="tvlUsdc" stroke="#0052FF" strokeWidth={2} fill="url(#tvlGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 2. Trading Volume History */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.volumeHistory')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">30-day simulated executed swap volume (distinct from Open Interest)</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={recent30}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={20} />
                <YAxis tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => formatCompactUsd(v)} />
                <Tooltip formatter={(v: number) => [formatCompactUsd(v), 'Daily Volume']} contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }} />
                <Bar dataKey="tradingVolumeUsdc" fill="#0052FF" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 3. Long vs Short Open Interest */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.oiComparison')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">Short borrowing is bounded by physical Long inventory and per-asset short cap</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={recent30}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={20} />
                <YAxis tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => formatCompactUsd(v)} />
                <Tooltip
                  formatter={(v: number, name: string) => [
                    formatCompactUsd(v),
                    name === 'longOiUsdc' ? 'Long OI' : 'Short OI',
                  ]}
                  contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v) => (v === 'longOiUsdc' ? 'Long OI' : 'Short OI')} />
                <Area type="monotone" dataKey="longOiUsdc" stackId="1" stroke="#22C58B" fill="#22C58B" fillOpacity={0.2} />
                <Area type="monotone" dataKey="shortOiUsdc" stackId="1" stroke="#F0545B" fill="#F0545B" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 4. Protocol Revenue History */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.revenueHistory')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">Daily simulated BROKEX fee, short interest, and ShortManager Aave revenue</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={recent30}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={20} />
                <YAxis tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => formatCompactUsd(v)} />
                <Tooltip formatter={(v: number) => [formatUsd(v, 0), 'Daily Revenue']} contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }} />
                <Bar dataKey="protocolRevenueUsdc" fill="#8A94A8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 5. LP Share Price Performance */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.sharePriceHistory')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">Simulated brkUSDC share value (90-day demo series)</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => `$${v.toFixed(3)}`} />
                <Tooltip formatter={(v: number) => [`$${v.toFixed(4)}`, 'brkUSDC']} contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }} />
                <Line type="monotone" dataKey="sharePrice" stroke="#22C58B" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 6. Market Activity by Asset */}
        <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t('statistics.charts.marketActivity')}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">24h simulated DEX pool volume vs Open Interest by tokenized equity</p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={marketActivityData} layout="vertical" margin={{ left: 8, right: 12 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} tickFormatter={(v: number) => formatCompactUsd(v)} />
                <YAxis type="category" dataKey="symbol" tick={{ fontSize: 11, fill: '#E8ECF4', fontWeight: 600 }} tickLine={false} axisLine={false} width={56} />
                <Tooltip
                  formatter={(v: number, name: string) => [
                    formatCompactUsd(v),
                    name === 'dexVolume24h' ? '24h DEX Volume' : 'Long OI',
                  ]}
                  contentStyle={{ fontSize: 12, borderRadius: 8, backgroundColor: '#161C28', borderColor: 'rgba(255,255,255,0.08)', color: '#E8ECF4' }}
                />
                <Bar dataKey="dexVolume24h" fill="#0052FF" radius={[0, 3, 3, 0]} barSize={10} />
                <Bar dataKey="longOi" fill="#475569" radius={[0, 3, 3, 0]} barSize={10} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Market Breakdown Table */}
      <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Market Activity Breakdown</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Asset</th>
                <th className="px-3 py-2.5">Pool Verification</th>
                <th className="px-3 py-2.5 text-right">24h Change</th>
                <th className="px-3 py-2.5 text-right">24h DEX Volume</th>
                <th className="px-3 py-2.5 text-right">Long OI</th>
                <th className="px-3 py-2.5 text-right">Short OI</th>
                <th className="px-5 py-2.5 text-right">Pool Liquidity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {marketActivityData.map((row) => (
                <tr key={row.symbol} className="hover:bg-[var(--bg-canvas)]">
                  <td className="px-5 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <img src={row.logoPath} alt={row.symbol} className="h-5 w-5 rounded" />
                      <div>
                        <span className="font-semibold text-[var(--text-primary)]">{row.symbol}</span>
                        <span className="ml-2 text-[11px] text-[var(--text-muted)]">{row.name}</span>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={
                        row.verifiedPool
                          ? 'rounded bg-[var(--positive-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--positive)]'
                          : 'rounded bg-[var(--warning-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--warning)]'
                      }
                    >
                      {row.verifiedPool ? 'Verified Base CL' : 'Demo / Unverified'}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono-num font-medium ${
                      row.change24h >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                    }`}
                  >
                    {formatPct(row.change24h, true)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num">{formatCompactUsd(row.dexVolume24h)}</td>
                  <td className="px-3 py-2.5 text-right font-mono-num text-[var(--positive)]">
                    {formatCompactUsd(row.longOi)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num text-[var(--negative)]">
                    {formatCompactUsd(row.shortOi)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono-num">{formatCompactUsd(row.liquidity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <InfrastructureSection />

      <p className="text-[11px] text-[var(--text-muted)]">{t('statistics.disclaimer')}</p>
    </div>
  );
};
