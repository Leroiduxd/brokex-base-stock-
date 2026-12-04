import { describe, expect, it } from 'vitest';
import { INITIAL_ASSETS } from '@/config/markets';
import { verifyDemoAdminPin } from '@/features/admin/demoPinLock';
import {
  calculateLongAprBps,
  calculateSharePrice,
  calculateVaultNav,
  canInstantWithdraw,
  previewLongOpen,
  previewShortOpen,
} from '@/lib/math';
import { createInitialDemoSnapshot } from '@/services/providers/mock/fixtures';
import { generateDeterministicCandles } from '@/services/providers/mock/ohlcvGenerator';

describe('BROKEX V1 financial math & invariants', () => {
  it('computes exact Vault NAV as Idle + Aave + Outstanding Long Debt without provisions', () => {
    const snap = createInitialDemoSnapshot();
    const nav = calculateVaultNav(snap.vault);
    expect(nav).toBe(4_910_000);
    expect(calculateSharePrice(snap.vault)).toBeCloseTo(4_910_000 / snap.vault.totalSupplyShares, 4);
  });

  it('blocks instant withdrawals whenever FIFO queue is non-empty', () => {
    const snap = createInitialDemoSnapshot();
    expect(canInstantWithdraw(snap.vault)).toBe(false);

    const emptyQueueVault = {
      ...snap.vault,
      withdrawalQueue: snap.vault.withdrawalQueue.map((q) => ({
        ...q,
        sharesRemaining: 0,
        status: 'COMPLETED' as const,
      })),
    };
    expect(canInstantWithdraw(emptyQueueVault)).toBe(true);
  });

  it('evaluates kinked Long APR curve accurately', () => {
    const cfg = { minAprBps: 200, optimalAprBps: 800, maxAprBps: 4000, optimalUtilizationBps: 8000 };
    expect(calculateLongAprBps(0, cfg)).toBe(200);
    expect(calculateLongAprBps(4000, cfg)).toBe(500);
    expect(calculateLongAprBps(8000, cfg)).toBe(800);
    expect(calculateLongAprBps(9000, cfg)).toBe(2400);
    expect(calculateLongAprBps(10000, cfg)).toBe(4000);
  });

  it('deducts opening fee from gross margin on Long and splits 50/50 between BROKEX and LP', () => {
    const snap = createInitialDemoSnapshot();
    const res = previewLongOpen(
      2000,
      20_000,
      140,
      4_000_000,
      INITIAL_ASSETS.NVDAc,
      snap.admin.feeConfig,
    );
    expect(res.borrowedUsdc).toBe(2000);
    expect(res.grossNotionalUsdc).toBe(4000);
    expect(res.openFeeUsdc).toBe(4);
    expect(res.brokexFeeUsdc).toBe(2);
    expect(res.lpFeeUsdc).toBe(2);
    expect(res.netSwapUsdc).toBe(3996);
    expect(res.estimatedLiqPrice).toBeGreaterThan(0);
    expect(res.estimatedLiqPrice).toBeLessThan(140);
  });

  it('routes 100% of Short open fees to BROKEX (0% LP)', () => {
    const snap = createInitialDemoSnapshot();
    const res = previewShortOpen(
      2000,
      15_000,
      230,
      3_000_000,
      INITIAL_ASSETS.AAPLc,
      snap.admin.feeConfig,
    );
    expect(res.grossNotionalUsdc).toBe(3000);
    expect(res.openFeeUsdc).toBe(3);
    expect(res.brokexFeeUsdc).toBe(3);
    expect(res.lpFeeUsdc).toBe(0);
    expect(res.estimatedLiqPrice).toBeGreaterThan(230);
  });

  it('produces deterministic seeded OHLCV candles', () => {
    const a = generateDeterministicCandles('NVDAc', '15m', 60);
    const b = generateDeterministicCandles('NVDAc', '15m', 60);
    expect(a).toEqual(b);
    expect(a.length).toBe(60);
    expect(a[a.length - 1].close).toBe(142.85);
  });

  it('validates isolated Demo PIN 1234', () => {
    expect(verifyDemoAdminPin('1234')).toBe(true);
    expect(verifyDemoAdminPin('0000')).toBe(false);
    expect(verifyDemoAdminPin('')).toBe(false);
  });
});
