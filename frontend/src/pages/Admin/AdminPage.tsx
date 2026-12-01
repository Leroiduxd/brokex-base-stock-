import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Delete,
  Lock,
  PauseCircle,
  PlayCircle,
  Shield,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BASE_INFRASTRUCTURE, MARKET_LIST } from '@/config/markets';
import { verifyDemoAdminPin } from '@/features/admin/demoPinLock';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import {
  calculateAvailableLiquidityForNewLongs,
  calculateLongAprBps,
  calculateQueuedWithdrawalAssets,
  calculateVaultNav,
  calculateVaultUtilizationPct,
  formatCompactUsd,
  formatPct,
  formatUsd,
  shortenAddress,
} from '@/lib/math';
import type { AaveCompartmentConfig, FeeConfig, LongRateConfig, MarketSymbol } from '@/types/protocol';
import { cn } from '@/lib/cn';

type AdminSection = 'OVERVIEW' | 'MARKETS' | 'FEES' | 'AAVE' | 'ORACLES' | 'CONTROLS';
type SimulatedRole = 'OWNER' | 'OPERATOR' | 'KEEPER';

export const AdminPage: React.FC = () => {
  const { t } = useTranslation();
  const {
    state,
    updateAssetConfig,
    updateFeeConfig,
    updateLongRateConfig,
    updateVaultAaveConfig,
    updateShortAaveConfig,
    setOpensPaused,
    setGlobalAaveEnabled,
    updateGovernanceAddresses,
    simulateClaimRevenue,
  } = useMockProtocol();

  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState(false);
  const [section, setSection] = useState<AdminSection>('OVERVIEW');
  const [role, setRole] = useState<SimulatedRole>('OWNER');

  // Local editable form state synced with store
  const [feeForm, setFeeForm] = useState<FeeConfig>(state.admin.feeConfig);
  const [rateForm, setRateForm] = useState<LongRateConfig>(state.admin.longRateConfig);
  const [vaultAaveForm, setVaultAaveForm] = useState<AaveCompartmentConfig>(state.admin.vaultAaveConfig);
  const [shortAaveForm, setShortAaveForm] = useState<AaveCompartmentConfig>(state.admin.shortAaveConfig);
  const [treasuryInput, setTreasuryInput] = useState(state.admin.treasuryAddress);
  const [operatorInput, setOperatorInput] = useState(state.admin.operatorAddress);

  useEffect(() => {
    setFeeForm(state.admin.feeConfig);
    setRateForm(state.admin.longRateConfig);
    setVaultAaveForm(state.admin.vaultAaveConfig);
    setShortAaveForm(state.admin.shortAaveConfig);
    setTreasuryInput(state.admin.treasuryAddress);
    setOperatorInput(state.admin.operatorAddress);
  }, [state.admin]);

  // Keyboard support for PIN screen
  useEffect(() => {
    if (unlocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        setPinError(false);
        setPin((prev) => {
          if (prev.length >= 4) return prev;
          const next = prev + e.key;
          if (next.length === 4) {
            if (verifyDemoAdminPin(next)) {
              setUnlocked(true);
            } else {
              setPinError(true);
              window.setTimeout(() => setPin(''), 320);
            }
          }
          return next;
        });
      } else if (e.key === 'Backspace') {
        setPinError(false);
        setPin((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [unlocked]);

  const handleDigit = (digit: string) => {
    setPinError(false);
    if (pin.length >= 4) return;
    const next = pin + digit;
    setPin(next);
    if (next.length === 4) {
      if (verifyDemoAdminPin(next)) {
        setUnlocked(true);
      } else {
        setPinError(true);
        window.setTimeout(() => setPin(''), 320);
      }
    }
  };

  const nav = calculateVaultNav(state.vault);
  const utilPct = calculateVaultUtilizationPct(state.vault);
  const availVaultLiq = calculateAvailableLiquidityForNewLongs(state.vault);
  const queuedUsdc = calculateQueuedWithdrawalAssets(state.vault);

  const exposureTotals = useMemo(() => {
    let longExp = 0;
    let shortExp = 0;
    for (const sym of MARKET_LIST) {
      longExp += state.snapshots[sym].longOpenInterestUsdc;
      shortExp += state.snapshots[sym].shortOpenInterestUsdc;
    }
    return { longExp, shortExp };
  }, [state.snapshots]);

  const shortClaimable = Math.max(
    0,
    state.shortAccounting.localUsdcBalance +
      state.shortAccounting.aaveSuppliedUsdc -
      state.shortAccounting.totalShortCollateralUsdc,
  );
  const totalProtocolRevenue =
    state.longAccounting.brokexLongFeeRevenueUsdc +
    state.shortAccounting.shortFeeRevenueUsdc +
    state.shortAccounting.shortInterestRevenueUsdc +
    state.shortAccounting.shortAaveYieldUsdc;

  const isOwner = role === 'OWNER';

  if (!unlocked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] p-4">
        <div className="w-full max-w-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-sm)]">
          <div className="flex items-center justify-between">
            <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-5" />
            <Link
              to="/trade"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Trade
            </Link>
          </div>

          <div className="mt-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
              <Lock className="h-4 w-4" />
            </div>
            <h1 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
              {t('admin.pinTitle')}
            </h1>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{t('admin.pinSubtitle')}</p>
          </div>

          {/* 4-dot PIN indicator */}
          <div className="mt-5 flex justify-center gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={cn(
                  'flex h-11 w-11 items-center justify-center rounded-lg border font-mono-num text-lg font-semibold transition-colors',
                  pinError
                    ? 'border-[var(--negative)] bg-[var(--negative-bg)] text-[var(--negative)]'
                    : pin.length > i
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]',
                )}
              >
                {pin.length > i ? '•' : ''}
              </div>
            ))}
          </div>

          {pinError ? (
            <p className="mt-2.5 text-center text-xs font-medium text-[var(--negative)]">
              {t('admin.pinError')}
            </p>
          ) : (
            <p className="mt-2.5 text-center text-[11px] text-[var(--text-muted)]">{t('admin.pinHint')}</p>
          )}

          {/* Numeric Keypad */}
          <div className="mt-5 grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleDigit(d)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-3 font-mono-num text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] active:scale-[0.98] transition-all"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin('');
                setPinError(false);
              }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-3 font-mono-num text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] active:scale-[0.98] transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => {
                setPin((p) => p.slice(0, -1));
                setPinError(false);
              }}
              aria-label="Backspace"
              className="flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-3 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Delete className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-5 flex items-start gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[11px] leading-relaxed text-[var(--warning)]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{t('admin.securityNotice')}</span>
          </div>
        </div>
      </div>
    );
  }

  const currentLongApr = calculateLongAprBps(Math.round(utilPct * 100), rateForm);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)]">
      {/* Admin Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/trade" className="flex items-center gap-2">
              <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-5" />
            </Link>
            <span className="text-[var(--border-strong)]">/</span>
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">{t('admin.title')}</h1>
            <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning)]">
              Demo Mode · Visual Lock Only
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Permission Role Simulator */}
            <div className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
              {(
                [
                  ['OWNER', 'Owner'],
                  ['OPERATOR', 'Operator'],
                  ['KEEPER', 'Keeper'],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={cn(
                    'rounded px-2 py-1 font-medium transition-colors',
                    role === r
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setUnlocked(false);
                setPin('');
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Unlock className="h-3.5 w-3.5" />
              {t('admin.lockConsole')}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
        {/* Role Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--accent-primary)]" />
            <span className="text-[var(--text-secondary)]">
              Active permission preview:{' '}
              <strong className="font-semibold text-[var(--text-primary)]">{role}</strong>
              {role === 'OWNER' && ' — Full registry configuration, pause control, and Treasury revenue claims.'}
              {role === 'OPERATOR' && ' — Forced position closure permitted; Registry config & revenue claims restricted to Owner.'}
              {role === 'KEEPER' && ' — Permissionless liquidations, order execution, FIFO processing, and Aave rebalancing only.'}
            </span>
          </div>
          <Link to="/trade" className="text-xs font-medium text-[var(--accent-primary)] hover:underline">
            Return to Trading Terminal →
          </Link>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)]">
          {(
            [
              ['OVERVIEW', t('admin.sections.overview')],
              ['MARKETS', t('admin.sections.markets')],
              ['FEES', t('admin.sections.fees')],
              ['AAVE', t('admin.sections.aave')],
              ['ORACLES', t('admin.sections.oracles')],
              ['CONTROLS', t('admin.sections.controls')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={cn(
                'whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors',
                section === id
                  ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 1. OVERVIEW */}
        {section === 'OVERVIEW' && (
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
            {[
              { label: 'Total Protocol TVL (Vault NAV)', value: formatCompactUsd(nav) },
              { label: 'Total Long Exposure', value: formatCompactUsd(exposureTotals.longExp) },
              { label: 'Total Short Exposure', value: formatCompactUsd(exposureTotals.shortExp) },
              { label: 'Vault Utilization', value: formatPct(utilPct) },
              { label: 'Available Vault Liquidity', value: formatCompactUsd(availVaultLiq) },
              { label: 'Total Credit Provisions', value: formatUsd(state.vault.totalCreditProvisionsUsdc, 0) },
              { label: 'Outstanding FIFO Withdrawals', value: formatUsd(queuedUsdc, 0) },
              { label: 'Total Protocol Revenue (Isolated)', value: formatUsd(totalProtocolRevenue, 0) },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
              >
                <div className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</div>
                <div className="mt-1.5 font-mono-num text-lg font-semibold text-[var(--text-primary)]">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 2. MARKETS */}
        {section === 'MARKETS' && (
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Registered Markets ({MARKET_LIST.length} / 32 max)
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Toggle market status, short availability, or risk bounds (Owner only).
                </p>
              </div>
              <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                {t('admin.permissionOwner')}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                    <th className="px-4 py-2.5">Asset</th>
                    <th className="px-3 py-2.5">Active</th>
                    <th className="px-3 py-2.5">Short Enabled</th>
                    <th className="px-3 py-2.5">Aerodrome CL Pool</th>
                    <th className="px-3 py-2.5">Chainlink Feed</th>
                    <th className="px-3 py-2.5 text-right">Max Lev (L/S)</th>
                    <th className="px-3 py-2.5 text-right">Long Max/Liq LTV</th>
                    <th className="px-3 py-2.5 text-right">Short APR</th>
                    <th className="px-4 py-2.5 text-right">TWAP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {MARKET_LIST.map((sym: MarketSymbol) => {
                    const cfg = state.assets[sym];
                    return (
                      <tr key={sym} className="hover:bg-[var(--bg-canvas)]">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <img src={cfg.logoPath} alt={sym} className="h-5 w-5 rounded" />
                            <span className="font-semibold text-[var(--text-primary)]">{sym}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            disabled={!isOwner}
                            onClick={() => updateAssetConfig(sym, { active: !cfg.active })}
                            className={cn(
                              'rounded px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50',
                              cfg.active
                                ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                                : 'bg-[var(--negative-bg)] text-[var(--negative)]',
                            )}
                          >
                            {cfg.active ? 'Active' : 'Inactive'}
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            disabled={!isOwner}
                            onClick={() => updateAssetConfig(sym, { shortEnabled: !cfg.shortEnabled })}
                            className={cn(
                              'rounded px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50',
                              cfg.shortEnabled
                                ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]',
                            )}
                          >
                            {cfg.shortEnabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                          {cfg.poolAddress ? shortenAddress(cfg.poolAddress) : 'Unverified (Demo)'}
                        </td>
                        <td className="px-3 py-2.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                          {cfg.chainlinkFeed ? shortenAddress(cfg.chainlinkFeed) : 'None'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {(cfg.maxLongLeverageBps / 10_000).toFixed(1)}x /{' '}
                          {(cfg.maxShortLeverageBps / 10_000).toFixed(1)}x
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {(cfg.longMaxLtvBps / 100).toFixed(0)}% / {(cfg.longLiqLtvBps / 100).toFixed(0)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {(cfg.shortAprBps / 100).toFixed(2)}%
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-[var(--text-secondary)]">
                          {cfg.twapEnabled ? `${cfg.twapWindowSeconds}s` : 'Off'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 3. FEES & LONG RATE CURVE */}
        {section === 'FEES' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* FeeConfig */}
            <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Fee Configuration (BrokexRegistry.setFeeConfig)
                </h2>
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  {t('admin.permissionOwner')}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                {(
                  [
                    ['longOpenFeeBps', 'Long Open Fee (bps, max 500)'],
                    ['longCloseFeeBps', 'Long Close Fee (bps, max 500)'],
                    ['longOpenBrokexShareBps', 'Long Open BROKEX Share (bps)'],
                    ['longCloseBrokexShareBps', 'Long Close BROKEX Share (bps)'],
                    ['shortOpenFeeBps', 'Short Open Fee (bps, 100% BROKEX)'],
                    ['shortCloseFeeBps', 'Short Close Fee (bps, 100% BROKEX)'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field} className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={feeForm[field]}
                      onChange={(e) => setFeeForm({ ...feeForm, [field]: Number(e.target.value) })}
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num text-xs disabled:opacity-50"
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => updateFeeConfig(feeForm)}
                className="mt-4 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {t('admin.saveChanges')}
              </button>
            </section>

            {/* LongRateConfig */}
            <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Long Interest Rate Curve (100% LP Yield)
                </h2>
                <span className="font-mono-num text-xs font-semibold text-[var(--accent-primary)]">
                  Current APR: {(currentLongApr / 100).toFixed(2)}%
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                {(
                  [
                    ['minAprBps', 'Min APR (bps)'],
                    ['optimalAprBps', 'Optimal APR (bps)'],
                    ['maxAprBps', 'Max APR (bps)'],
                    ['optimalUtilizationBps', 'Optimal Utilization (bps)'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field} className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={rateForm[field]}
                      onChange={(e) => setRateForm({ ...rateForm, [field]: Number(e.target.value) })}
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num text-xs disabled:opacity-50"
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => updateLongRateConfig(rateForm)}
                className="mt-4 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {t('admin.saveChanges')}
              </button>
            </section>
          </div>
        )}

        {/* 4. AAVE COMPARTMENTS (STRICTLY SEPARATE) */}
        {section === 'AAVE' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5">
              <div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  Global Aave V4 Master Switch (Base Coinbase Stocks Hub · Reserve #7)
                </div>
                <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  Spoke: {BASE_INFRASTRUCTURE.aaveV4Spoke} · Hub: {BASE_INFRASTRUCTURE.aaveV4Hub}
                </div>
              </div>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setGlobalAaveEnabled(!state.admin.globalAaveEnabled)}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45',
                  state.admin.globalAaveEnabled
                    ? 'bg-[var(--positive-bg)] text-[var(--positive)] border border-[var(--positive-border)]'
                    : 'bg-[var(--negative-bg)] text-[var(--negative)] border border-[var(--negative-border)]',
                )}
              >
                Global Aave: {state.admin.globalAaveEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Vault Aave Compartment */}
              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      Vault Aave Compartment (LP Yield · 100% LP)
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Supplied: {formatUsd(state.vault.aaveSuppliedUsdc, 0)} · Hub Util:{' '}
                      {(state.vault.aaveHubUtilizationBps / 100).toFixed(2)}%
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isOwner}
                    onClick={() => setVaultAaveForm({ ...vaultAaveForm, enabled: !vaultAaveForm.enabled })}
                    className={cn(
                      'rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45',
                      vaultAaveForm.enabled
                        ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]',
                    )}
                  >
                    {vaultAaveForm.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Local Reserve (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={vaultAaveForm.localReserveBps}
                      onChange={(e) =>
                        setVaultAaveForm({ ...vaultAaveForm, localReserveBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Stop Deposit Util (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={vaultAaveForm.maxUtilStopDepositBps}
                      onChange={(e) =>
                        setVaultAaveForm({ ...vaultAaveForm, maxUtilStopDepositBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Critical Withdraw Util (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={vaultAaveForm.criticalUtilWithdrawBps}
                      onChange={(e) =>
                        setVaultAaveForm({ ...vaultAaveForm, criticalUtilWithdrawBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Min Deposit (USDC)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={vaultAaveForm.minDepositUsdc}
                      onChange={(e) =>
                        setVaultAaveForm({ ...vaultAaveForm, minDepositUsdc: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!isOwner}
                  onClick={() => updateVaultAaveConfig(vaultAaveForm)}
                  className="mt-4 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                >
                  Update Vault Aave Config
                </button>
              </section>

              {/* ShortManager Aave Compartment */}
              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      ShortManager Aave Compartment (100% BROKEX Yield)
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Supplied: {formatUsd(state.shortAccounting.aaveSuppliedUsdc, 0)} · Hub Util:{' '}
                      {(state.shortAccounting.aaveHubUtilizationBps / 100).toFixed(2)}%
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isOwner}
                    onClick={() => setShortAaveForm({ ...shortAaveForm, enabled: !shortAaveForm.enabled })}
                    className={cn(
                      'rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45',
                      shortAaveForm.enabled
                        ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]',
                    )}
                  >
                    {shortAaveForm.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Local Reserve (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={shortAaveForm.localReserveBps}
                      onChange={(e) =>
                        setShortAaveForm({ ...shortAaveForm, localReserveBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Stop Deposit Util (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={shortAaveForm.maxUtilStopDepositBps}
                      onChange={(e) =>
                        setShortAaveForm({ ...shortAaveForm, maxUtilStopDepositBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Critical Withdraw Util (bps)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={shortAaveForm.criticalUtilWithdrawBps}
                      onChange={(e) =>
                        setShortAaveForm({ ...shortAaveForm, criticalUtilWithdrawBps: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] text-[var(--text-muted)]">Min Deposit (USDC)</span>
                    <input
                      type="number"
                      disabled={!isOwner}
                      value={shortAaveForm.minDepositUsdc}
                      onChange={(e) =>
                        setShortAaveForm({ ...shortAaveForm, minDepositUsdc: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono-num"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!isOwner}
                  onClick={() => updateShortAaveConfig(shortAaveForm)}
                  className="mt-4 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                >
                  Update ShortManager Aave Config
                </button>
              </section>
            </div>
          </div>
        )}

        {/* 5. ORACLE MONITORING */}
        {section === 'ORACLES' && (
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Oracle Monitoring (Chainlink + Aerodrome TWAP · 4 Independent Modes)
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Protocol risk &amp; liquidation prices derive strictly from Chainlink and Aerodrome TWAP — never DexScreener.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                    <th className="px-4 py-2.5">Asset</th>
                    <th className="px-3 py-2.5">Mode</th>
                    <th className="px-3 py-2.5">Chainlink Status</th>
                    <th className="px-3 py-2.5 text-right">Chainlink Price</th>
                    <th className="px-3 py-2.5 text-right">Feed Age</th>
                    <th className="px-3 py-2.5 text-right">TWAP Price</th>
                    <th className="px-3 py-2.5 text-right">Max Deviation</th>
                    <th className="px-4 py-2.5 text-right">Market Risk Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {MARKET_LIST.map((sym) => {
                    const cfg = state.assets[sym];
                    const snap = state.snapshots[sym];
                    const mode =
                      cfg.chainlinkEnabled && cfg.twapEnabled
                        ? 'Mode A (CL+TWAP)'
                        : cfg.chainlinkEnabled
                          ? 'Mode B (CL)'
                          : cfg.twapEnabled
                            ? 'Mode C (TWAP)'
                            : 'Mode D (Spot)';
                    return (
                      <tr key={sym} className="hover:bg-[var(--bg-canvas)]">
                        <td className="px-4 py-2.5 font-semibold text-[var(--text-primary)]">{sym}</td>
                        <td className="px-3 py-2.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                          {mode}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-medium',
                              snap.chainlinkPrice
                                ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]',
                            )}
                          >
                            {snap.chainlinkPrice ? 'Fresh' : 'Not Configured'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {snap.chainlinkPrice ? formatUsd(snap.chainlinkPrice) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-muted)]">
                          {snap.chainlinkUpdatedAgoSec !== null ? `${snap.chainlinkUpdatedAgoSec}s` : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">{formatUsd(snap.twapPrice)}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {(cfg.maxDeviationBps / 100).toFixed(2)}%
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[var(--text-primary)]">
                          {formatUsd(snap.oracleRiskPrice)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 6. PROTOCOL CONTROLS & ISOLATED REVENUE */}
        {section === 'CONTROLS' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Emergency & Governance Controls */}
            <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Protocol Controls &amp; Governance
              </h2>

              <div className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    New Position Openings ({state.admin.opensPaused ? 'PAUSED' : 'ACTIVE'})
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Closes, liquidations, and withdrawals always remain operational.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!isOwner}
                  onClick={() => setOpensPaused(!state.admin.opensPaused)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45',
                    state.admin.opensPaused
                      ? 'bg-[var(--positive)] hover:bg-[#0b7749]'
                      : 'bg-[var(--negative)] hover:bg-[#b02626]',
                  )}
                >
                  {state.admin.opensPaused ? (
                    <>
                      <PlayCircle className="h-3.5 w-3.5" /> Resume Opens
                    </>
                  ) : (
                    <>
                      <PauseCircle className="h-3.5 w-3.5" /> Pause Opens
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Treasury Address</span>
                  <input
                    type="text"
                    disabled={!isOwner}
                    value={treasuryInput}
                    onChange={(e) => setTreasuryInput(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono-num text-xs disabled:opacity-50"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Operator Address</span>
                  <input
                    type="text"
                    disabled={!isOwner}
                    value={operatorInput}
                    onChange={(e) => setOperatorInput(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono-num text-xs disabled:opacity-50"
                  />
                </label>
                <button
                  type="button"
                  disabled={!isOwner}
                  onClick={() => updateGovernanceAddresses(treasuryInput, operatorInput)}
                  className="rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                >
                  Update Governance Addresses
                </button>
              </div>

              <div className="border-t border-[var(--border-subtle)] pt-3 text-[11px] space-y-1 text-[var(--text-muted)]">
                <div className="font-semibold text-[var(--text-secondary)]">Core Contract Status</div>
                <div>BrokexRegistry / Router / Vault / LongManager / ShortManager: Not Deployed (Demo Mode)</div>
                <div className="font-mono-num">Base USDC: {BASE_INFRASTRUCTURE.usdc}</div>
              </div>
            </section>

            {/* Isolated BROKEX Revenue Accounting */}
            <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Isolated BROKEX Revenue Accounting
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Strictly separated from BrokexVault LP NAV and ring-fenced from ShortManager trader collateral.
                </p>
              </div>

              <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 text-xs">
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-secondary)]">Long BROKEX Fee Revenue (LongManager)</span>
                  <span className="font-mono-num font-semibold">
                    {formatUsd(state.longAccounting.brokexLongFeeRevenueUsdc)}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-secondary)]">Short BROKEX Fee Revenue (ShortManager)</span>
                  <span className="font-mono-num font-semibold">
                    {formatUsd(state.shortAccounting.shortFeeRevenueUsdc)}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-secondary)]">Short Interest Revenue (100% BROKEX)</span>
                  <span className="font-mono-num font-semibold">
                    {formatUsd(state.shortAccounting.shortInterestRevenueUsdc)}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-secondary)]">ShortManager Aave Yield (100% BROKEX)</span>
                  <span className="font-mono-num font-semibold">
                    {formatUsd(state.shortAccounting.shortAaveYieldUsdc)}
                  </span>
                </div>
                <div className="flex justify-between py-2.5 font-semibold text-[var(--text-primary)]">
                  <span>Total Claimable Revenue</span>
                  <span className="font-mono-num text-[var(--positive)]">
                    {formatUsd(state.longAccounting.brokexLongFeeRevenueUsdc + shortClaimable)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={!isOwner || state.longAccounting.brokexLongFeeRevenueUsdc <= 0}
                  onClick={() => simulateClaimRevenue('LONG')}
                  className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                >
                  Claim LongManager Revenue
                </button>
                <button
                  type="button"
                  disabled={!isOwner || shortClaimable <= 0}
                  onClick={() => simulateClaimRevenue('SHORT')}
                  className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                >
                  Claim ShortManager Revenue
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
