import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, Clock, Loader2, ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import {
  calculateAvailableLiquidityForNewLongs,
  calculateQueuedWithdrawalAssets,
  calculateSharePrice,
  calculateVaultNav,
  calculateVaultUtilizationPct,
  canInstantWithdraw,
  formatCompactUsd,
  formatNumber,
  formatPct,
  formatUsd,
} from '@/lib/math';
import { InfrastructureSection } from '@/components/layout/InfrastructureSection';
import type { VaultRange } from '@/types/protocol';
import { cn } from '@/lib/cn';

const RANGES: VaultRange[] = ['24H', '7D', '30D', '90D', 'ALL'];

export const VaultPage: React.FC = () => {
  const { t } = useTranslation();
  const {
    state,
    history,
    depositVault,
    instantWithdrawVault,
    requestVaultRedeem,
    processFifoWithdrawals,
    claimFallbackWithdrawal,
  } = useMockProtocol();

  const [range, setRange] = useState<VaultRange>('90D');
  const [actionTab, setActionTab] = useState<'DEPOSIT' | 'WITHDRAW'>('DEPOSIT');
  const [depositInput, setDepositInput] = useState('5000');
  const [withdrawSharesInput, setWithdrawSharesInput] = useState('2000');
  const [busy, setBusy] = useState(false);

  const vault = state.vault;
  const nav = calculateVaultNav(vault);
  const grossAssets = vault.idleUsdc + vault.aaveSuppliedUsdc + vault.outstandingLongLoansUsdc;
  const sharePrice = calculateSharePrice(vault);
  const utilizationPct = calculateVaultUtilizationPct(vault);
  const availableLiq = calculateAvailableLiquidityForNewLongs(vault);
  const pendingWithdrawalsUsdc = calculateQueuedWithdrawalAssets(vault);
  const instantAllowed = canInstantWithdraw(vault);

  const filteredHistory = useMemo(() => {
    const countMap: Record<VaultRange, number> = {
      '24H': 2,
      '7D': 7,
      '30D': 30,
      '90D': 90,
      ALL: history.length,
    };
    return history.slice(-countMap[range]);
  }, [history, range]);

  const sharePriceChangePct = useMemo(() => {
    if (filteredHistory.length < 2) return 0;
    const first = filteredHistory[0].sharePrice;
    const last = filteredHistory[filteredHistory.length - 1].sharePrice;
    return first > 0 ? ((last - first) / first) * 100 : 0;
  }, [filteredHistory]);

  const queueStats = useMemo(() => {
    const totalOriginal = vault.withdrawalQueue.reduce((s, q) => s + q.originalUsdcEstimate, 0);
    const totalProcessed = vault.withdrawalQueue.reduce((s, q) => s + q.usdcPaid, 0);
    const remainingDemand = vault.withdrawalQueue
      .filter((q) => q.status === 'PENDING' || q.status === 'PARTIALLY_FILLED')
      .reduce((s, q) => s + q.sharesRemaining * sharePrice, 0);
    const progressPct = totalOriginal > 0 ? Math.min(100, (totalProcessed / totalOriginal) * 100) : 100;
    return { totalOriginal, totalProcessed, remainingDemand, progressPct };
  }, [vault.withdrawalQueue, sharePrice]);

  const depositNum = Math.max(0, Number(depositInput) || 0);
  const estMintedShares = sharePrice > 0 ? depositNum / sharePrice : 0;
  const withdrawSharesNum = Math.max(0, Number(withdrawSharesInput) || 0);
  const estWithdrawUsdc = withdrawSharesNum * sharePrice;

  const allocationBuckets = [
    {
      label: t('vault.idleUsdc'),
      amount: vault.idleUsdc,
      pct: grossAssets > 0 ? (vault.idleUsdc / grossAssets) * 100 : 0,
      color: '#2563eb',
      description: 'Liquid USDC held directly in BrokexVault (excluding unclaimed fallback payouts).',
    },
    {
      label: t('vault.aaveVault'),
      amount: vault.aaveSuppliedUsdc,
      pct: grossAssets > 0 ? (vault.aaveSuppliedUsdc / grossAssets) * 100 : 0,
      color: '#6d28d9',
      description: 'Vault-only Aave V4 USDC compartment (Base Reserve #7). Strictly separate from ShortManager Aave.',
    },
    {
      label: t('vault.longLoans'),
      amount: vault.outstandingLongLoansUsdc,
      pct: grossAssets > 0 ? (vault.outstandingLongLoansUsdc / grossAssets) * 100 : 0,
      color: '#0d8a55',
      description: 'Receivables owed by leveraged Long positions to BrokexVault (principal + accrued index interest).',
    },
  ];

  const handleDeposit = async () => {
    setBusy(true);
    try {
      await depositVault(depositNum);
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (mode: 'INSTANT' | 'FIFO') => {
    setBusy(true);
    try {
      if (mode === 'INSTANT') {
        await instantWithdrawVault(withdrawSharesNum);
      } else {
        await requestVaultRedeem(withdrawSharesNum);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleProcessQueue = async () => {
    setBusy(true);
    try {
      await processFifoWithdrawals();
    } finally {
      setBusy(false);
    }
  };

  const handleClaimFallback = async () => {
    setBusy(true);
    try {
      await claimFallbackWithdrawal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-5 lg:p-6">
      {/* Page Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              {t('vault.title')}
            </h1>
            <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--warning)]">
              {t('app.simulatedBadge')}
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
            {t('vault.subtitle')}
          </p>
        </div>
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-right">
          <div className="text-[11px] text-[var(--text-muted)]">{t('vault.yourPosition')}</div>
          <div className="font-mono-num text-sm font-semibold text-[var(--text-primary)]">
            {formatNumber(vault.userBrkUsdcBalance, 2)} brkUSDC{' '}
            <span className="text-xs font-normal text-[var(--text-muted)]">
              ({formatUsd(vault.userBrkUsdcBalance * sharePrice)})
            </span>
          </div>
        </div>
      </div>

      {/* Top 6 Institutional Metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          { label: t('vault.tvl'), value: formatCompactUsd(grossAssets), sub: 'Gross LP assets' },
          { label: t('vault.nav'), value: formatCompactUsd(nav), sub: 'Net of provisions' },
          {
            label: t('vault.sharePrice'),
            value: `$${sharePrice.toFixed(4)}`,
            sub: `${formatPct(sharePriceChangePct, true)} (${range})`,
            positive: true,
          },
          { label: t('vault.utilization'), value: formatPct(utilizationPct), sub: 'Long loans / Gross' },
          { label: t('vault.availableLiquidity'), value: formatCompactUsd(availableLiq), sub: 'Excl. FIFO reserve' },
          { label: t('vault.pendingWithdrawals'), value: formatCompactUsd(pendingWithdrawalsUsdc), sub: 'FIFO reserved' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5"
          >
            <div className="text-[11px] font-medium text-[var(--text-muted)]">{kpi.label}</div>
            <div className="mt-1.5 font-mono-num text-lg font-semibold text-[var(--text-primary)]">
              {kpi.value}
            </div>
            <div
              className={cn(
                'mt-0.5 text-[11px]',
                kpi.positive ? 'font-mono-num text-[var(--positive)]' : 'text-[var(--text-muted)]',
              )}
            >
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Main Split: Capital Allocation + Charts (Left) | Deposit / Withdraw Panel (Right) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {/* Capital Allocation */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {t('vault.allocationTitle')}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">{t('vault.allocationSubtitle')}</p>
              </div>
              <span className="font-mono-num text-xs font-medium text-[var(--text-secondary)]">
                Gross: {formatUsd(grossAssets, 0)}
              </span>
            </div>

            {/* Stacked Composition Bar */}
            <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              {allocationBuckets.map((b) => (
                <div
                  key={b.label}
                  style={{ width: `${b.pct}%`, backgroundColor: b.color }}
                  title={`${b.label}: ${formatPct(b.pct)}`}
                />
              ))}
            </div>

            {/* Breakdown Rows */}
            <div className="mt-4 divide-y divide-[var(--border-subtle)]">
              {allocationBuckets.map((b) => (
                <div key={b.label} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5">
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: b.color }}
                    />
                    <div>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">{b.label}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{b.description}</div>
                    </div>
                  </div>
                  <div className="text-right font-mono-num">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      {formatUsd(b.amount, 0)}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">{formatPct(b.pct)}</div>
                  </div>
                </div>
              ))}

              {/* Credit Provisions — Explicitly displayed as a NAV Deduction, NOT a positive asset */}
              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm bg-[var(--negative)]" />
                  <div>
                    <div className="text-xs font-semibold text-[var(--negative)]">
                      {t('vault.creditProvisions')}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Bounded per-asset prudent deduction reducing NAV for undercollateralized risk. Not counted as positive capital.
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="text-xs font-semibold text-[var(--negative)]">
                    −{formatUsd(vault.totalCreditProvisionsUsdc, 0)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    −{formatPct((vault.totalCreditProvisionsUsdc / Math.max(1, grossAssets)) * 100)}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
              <span className="text-[var(--text-secondary)]">{t('vault.navFormulaNote')}</span>
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                NAV = {formatUsd(nav, 0)}
              </span>
            </div>
          </section>

          {/* Historical Performance Charts */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {t('vault.sharePriceChart')} &amp; {t('vault.utilizationChart')}
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Simulated historical snapshots — illustrative demo data only, not guaranteed APY.
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] p-0.5">
                {RANGES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRange(r)}
                    className={cn(
                      'rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                      range === r
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-[var(--shadow-xs)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Share Price Chart */}
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {t('vault.sharePriceChart')}
                  </span>
                  <span className="font-mono-num text-xs font-semibold text-[var(--positive)]">
                    ${sharePrice.toFixed(4)} ({formatPct(sharePriceChangePct, true)})
                  </span>
                </div>
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={filteredHistory} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="sharePriceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0052FF" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#0052FF" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={24} />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: '#8A94A8' }}
                        tickLine={false}
                        axisLine={false}
                        width={54}
                        tickFormatter={(v: number) => `$${v.toFixed(3)}`}
                      />
                      <Tooltip
                        formatter={(val: number) => [`$${val.toFixed(4)}`, 'brkUSDC']}
                        contentStyle={{
                          fontSize: 12,
                          borderRadius: 8,
                          backgroundColor: '#161C28',
                          borderColor: 'rgba(255,255,255,0.08)',
                          color: '#E8ECF4',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="sharePrice"
                        stroke="#0052FF"
                        strokeWidth={2}
                        fill="url(#sharePriceFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Vault Utilization Chart */}
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {t('vault.utilizationChart')}
                  </span>
                  <span className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                    {formatPct(utilizationPct)} deployed
                  </span>
                </div>
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={filteredHistory.slice(-30)} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8A94A8' }} tickLine={false} axisLine={false} minTickGap={20} />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#8A94A8' }}
                        tickLine={false}
                        axisLine={false}
                        width={52}
                        tickFormatter={(v: number) => formatCompactUsd(v)}
                      />
                      <Tooltip
                        formatter={(val: number, name: string) => [
                          formatCompactUsd(val),
                          name === 'deployedUsdc' ? 'Deployed (Long Loans)' : 'Available Liquidity',
                        ]}
                        contentStyle={{
                          fontSize: 12,
                          borderRadius: 8,
                          backgroundColor: '#161C28',
                          borderColor: 'rgba(255,255,255,0.08)',
                          color: '#E8ECF4',
                        }}
                      />
                      <Bar dataKey="deployedUsdc" stackId="a" fill="#0052FF" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="availableUsdc" stackId="a" fill="#2A344A" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: Deposit / Withdraw Execution Panel */}
        <aside className="space-y-4">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="grid grid-cols-2 border-b border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setActionTab('DEPOSIT')}
                className={cn(
                  'flex items-center justify-center gap-1.5 border-b-2 py-3 text-xs font-semibold transition-colors',
                  actionTab === 'DEPOSIT'
                    ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--bg-surface)]'
                    : 'border-transparent text-[var(--text-secondary)] bg-[var(--bg-canvas)]',
                )}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                {t('vault.depositTab')}
              </button>
              <button
                type="button"
                onClick={() => setActionTab('WITHDRAW')}
                className={cn(
                  'flex items-center justify-center gap-1.5 border-b-2 py-3 text-xs font-semibold transition-colors',
                  actionTab === 'WITHDRAW'
                    ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--bg-surface)]'
                    : 'border-transparent text-[var(--text-secondary)] bg-[var(--bg-canvas)]',
                )}
              >
                <ArrowUpFromLine className="h-3.5 w-3.5" />
                {t('vault.withdrawTab')}
              </button>
            </div>

            <div className="space-y-4 p-4">
              {actionTab === 'DEPOSIT' ? (
                <>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <label htmlFor="vault-deposit-input" className="font-medium text-[var(--text-secondary)]">
                        {t('vault.depositAmount')}
                      </label>
                      <span className="font-mono-num text-[var(--text-muted)]">
                        Bal: {formatUsd(state.walletUsdcBalance)}
                      </span>
                    </div>
                    <input
                      id="vault-deposit-input"
                      type="number"
                      min={0}
                      value={depositInput}
                      onChange={(e) => setDepositInput(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-num text-sm font-medium focus:border-[var(--border-focus)] focus:outline-none"
                    />
                    <div className="mt-1.5 grid grid-cols-4 gap-1">
                      {[10, 25, 50, 100].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() =>
                            setDepositInput(Math.floor((state.walletUsdcBalance * pct) / 100).toString())
                          }
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-0.5 font-mono-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">{t('vault.currentSharePrice')}</span>
                      <span className="font-mono-num font-medium">${sharePrice.toFixed(6)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">{t('vault.estimatedShares')}</span>
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {formatNumber(estMintedShares, 4)} brkUSDC
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                      <span>ERC-4626 Precision</span>
                      <span className="font-mono-num">USDC (6 dec) → brkUSDC (9 dec)</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy || depositNum <= 0 || depositNum > state.walletUsdcBalance}
                    onClick={handleDeposit}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent-primary)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {t('vault.depositBtn')}
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <label htmlFor="vault-withdraw-input" className="font-medium text-[var(--text-secondary)]">
                        Shares to Redeem (brkUSDC)
                      </label>
                      <span className="font-mono-num text-[var(--text-muted)]">
                        Bal: {formatNumber(vault.userBrkUsdcBalance, 2)}
                      </span>
                    </div>
                    <input
                      id="vault-withdraw-input"
                      type="number"
                      min={0}
                      value={withdrawSharesInput}
                      onChange={(e) => setWithdrawSharesInput(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-num text-sm font-medium focus:border-[var(--border-focus)] focus:outline-none"
                    />
                    <div className="mt-1.5 grid grid-cols-4 gap-1">
                      {[25, 50, 75, 100].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() =>
                            setWithdrawSharesInput(((vault.userBrkUsdcBalance * pct) / 100).toFixed(2))
                          }
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-0.5 font-mono-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Estimated USDC Value</span>
                      <span className="font-mono-num font-semibold">{formatUsd(estWithdrawUsdc)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Instant Redeem Status</span>
                      <span
                        className={cn(
                          'font-medium',
                          instantAllowed ? 'text-[var(--positive)]' : 'text-[var(--warning)]',
                        )}
                      >
                        {instantAllowed ? 'Available' : 'FIFO Queue Active'}
                      </span>
                    </div>
                  </div>

                  {!instantAllowed && (
                    <div className="flex items-start gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[11px] text-[var(--warning)]">
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{t('vault.instantDisabledReason')}</span>
                    </div>
                  )}

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !instantAllowed ||
                        withdrawSharesNum <= 0 ||
                        withdrawSharesNum > vault.userBrkUsdcBalance
                      }
                      onClick={() => handleWithdraw('INSTANT')}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                    >
                      {t('vault.instantWithdraw')}
                    </button>

                    <button
                      type="button"
                      disabled={busy || withdrawSharesNum <= 0 || withdrawSharesNum > vault.userBrkUsdcBalance}
                      onClick={() => handleWithdraw('FIFO')}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent-primary)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                    >
                      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {t('vault.requestWithdraw')}
                    </button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {t('vault.noCancelNotice')}
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Push-to-Pull Fallback Claim Card (only visible when claimable > 0) */}
          {vault.userClaimableFallbackUsdc > 0 && (
            <div className="rounded-lg border border-[var(--positive-border)] bg-[var(--positive-bg)] p-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--positive)]" />
                <div className="flex-1">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Fallback Payout Available
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    Funds credited via push-to-pull fallback (excluded from Vault idle NAV).
                  </p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="font-mono-num text-sm font-semibold text-[var(--positive)]">
                      {formatUsd(vault.userClaimableFallbackUsdc)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleClaimFallback}
                      className="rounded-md bg-[var(--positive)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0b7749]"
                    >
                      {t('vault.claimFallback')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Accounting Isolation Notice */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
              <div className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                <strong className="font-semibold text-[var(--text-primary)]">Strict Fund Isolation:</strong>{' '}
                ShortManager collateral ({formatCompactUsd(state.shortAccounting.totalShortCollateralUsdc)}),
                ShortManager Aave yield, and BROKEX fee revenue are held in separate contracts and never
                enter BrokexVault NAV.
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Global FIFO Withdrawal Queue Section */}
      <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] p-5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('vault.queueTitle')}</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Strict FIFO settlement via permissionless <code className="font-mono-num">processWithdrawals()</code>.
              Requests may fill partially at head without skipping ahead.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || instantAllowed}
            onClick={handleProcessQueue}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-blue-100/70 disabled:opacity-45"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('vault.processQueueBtn')}
          </button>
        </div>

        {/* Queue Summary Strip */}
        <div className="grid grid-cols-2 gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 py-3.5 lg:grid-cols-4">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">{t('vault.totalQueued')}</div>
            <div className="font-mono-num text-sm font-semibold">{formatUsd(queueStats.totalOriginal, 0)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">{t('vault.totalProcessed')}</div>
            <div className="font-mono-num text-sm font-semibold text-[var(--positive)]">
              {formatUsd(queueStats.totalProcessed, 0)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">{t('vault.remainingDemand')}</div>
            <div className="font-mono-num text-sm font-semibold">{formatUsd(queueStats.remainingDemand, 0)}</div>
          </div>
          <div>
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>{t('vault.queueProgress')}</span>
              <span className="font-mono-num font-medium text-[var(--text-primary)]">
                {formatPct(queueStats.progressPct, false, 1)}
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-200"
                style={{ width: `${queueStats.progressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Queue Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Request ID</th>
                <th className="px-3 py-2.5">Owner</th>
                <th className="px-3 py-2.5">Request Date</th>
                <th className="px-3 py-2.5 text-right">Original Amount</th>
                <th className="px-3 py-2.5 text-right">Shares Remaining</th>
                <th className="px-3 py-2.5 text-right">USDC Paid</th>
                <th className="px-3 py-2.5 text-right">Remaining Amount</th>
                <th className="px-5 py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {vault.withdrawalQueue.map((q) => {
                const remUsd = q.sharesRemaining * sharePrice;
                return (
                  <tr key={q.requestId} className="hover:bg-[var(--bg-canvas)]">
                    <td className="px-5 py-2.5 font-mono-num font-medium">#{q.requestId}</td>
                    <td className="px-3 py-2.5 font-mono-num text-[var(--text-secondary)]">
                      {q.owner}
                      {q.isCurrentUser && (
                        <span className="ml-1.5 rounded bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-primary)]">
                          You
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-num text-[var(--text-muted)]">
                      {new Date(q.requestedAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num">
                      {formatUsd(q.originalUsdcEstimate)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num">
                      {formatNumber(q.sharesRemaining, 2)} brkUSDC
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num text-[var(--positive)]">
                      {formatUsd(q.usdcPaid)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num font-medium">
                      {formatUsd(remUsd)}
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <span
                        className={cn(
                          'inline-flex rounded px-2 py-0.5 text-[10px] font-semibold',
                          q.status === 'COMPLETED' && 'bg-[var(--positive-bg)] text-[var(--positive)]',
                          q.status === 'PENDING' && 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]',
                          q.status === 'PARTIALLY_FILLED' && 'bg-[var(--warning-bg)] text-[var(--warning)]',
                          q.status === 'CLAIMABLE' && 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]',
                        )}
                      >
                        {q.status.replaceAll('_', ' ')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Infrastructure Section */}
      <InfrastructureSection />
    </div>
  );
};
