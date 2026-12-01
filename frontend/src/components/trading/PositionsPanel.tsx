import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Info, Loader2, PlusCircle, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import {
  calculatePositionMetrics,
  formatNumber,
  formatPct,
  formatUsd,
} from '@/lib/math';
import type { MarketSymbol, TraderPosition } from '@/types/protocol';
import { cn } from '@/lib/cn';

interface PositionsPanelProps {
  onSelectMarket: (symbol: MarketSymbol) => void;
  onTriggerClose: (symbol: MarketSymbol, direction: 'LONG' | 'SHORT', pct: number) => void;
}

type BottomTab = 'POSITIONS' | 'ORDERS' | 'PENDING' | 'HISTORY';

export const PositionsPanel: React.FC<PositionsPanelProps> = ({ onSelectMarket, onTriggerClose }) => {
  const { t } = useTranslation();
  const { state, tickSeq, lastTickDir, addMargin, cancelOrder, executePendingClose } = useMockProtocol();
  const [tab, setTab] = useState<BottomTab>('POSITIONS');

  const [marginModalPos, setMarginModalPos] = useState<TraderPosition | null>(null);
  const [marginAmount, setMarginAmount] = useState('1000');
  const [detailPos, setDetailPos] = useState<TraderPosition | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const totalPnl = state.positions.reduce((sum, p) => {
    const m = calculatePositionMetrics(p, state.snapshots[p.symbol].price, state.assets[p.symbol]);
    return sum + m.unrealizedPnlUsdc;
  }, 0);

  const handleAddMarginSubmit = async () => {
    if (!marginModalPos) return;
    const amt = Number(marginAmount);
    if (!amt || amt <= 0) return;
    setBusyId(marginModalPos.id);
    try {
      await addMargin(marginModalPos.symbol, marginModalPos.direction, amt);
      setMarginModalPos(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="terminal-panel overflow-hidden">
      {/* Tab Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              ['POSITIONS', `${t('trade.tabs.positions')} (${state.positions.length})`],
              ['ORDERS', `${t('trade.tabs.orders')} (${state.orders.length})`],
              ['PENDING', `${t('trade.tabs.pendingCloses')} (${state.pendingCloses.length})`],
              ['HISTORY', `${t('trade.tabs.history')} (${state.tradeHistory.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                'whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors duration-150',
                tab === id
                  ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {state.positions.length > 0 && (
          <div className="hidden items-center gap-2 text-xs sm:flex">
            <span className="text-[11px] text-[var(--text-muted)]">Total Unrealized PnL</span>
            <span
              className={cn(
                'rounded-md px-2 py-0.5 font-mono-num text-xs font-semibold',
                totalPnl >= 0
                  ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                  : 'bg-[var(--negative-bg)] text-[var(--negative)]',
              )}
            >
              {totalPnl >= 0 ? '+' : ''}
              {formatUsd(totalPnl)}
            </span>
          </div>
        )}
      </div>

      {/* Tab Content */}
      <div className="overflow-x-auto">
        {tab === 'POSITIONS' && (
          <table className="w-full min-w-[920px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                <th className="px-4 py-2.5">{t('trade.table.market')}</th>
                <th className="px-3 py-2.5">{t('trade.table.direction')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.collateral')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.size')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.leverage')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.entryPrice')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.markPrice')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.liqPrice')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.unrealizedPnl')}</th>
                <th className="px-4 py-2.5 text-right">{t('trade.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.positions.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                    {t('trade.emptyPositions')}
                  </td>
                </tr>
              ) : (
                state.positions.map((pos) => {
                  const snap = state.snapshots[pos.symbol];
                  const cfg = state.assets[pos.symbol];
                  const m = calculatePositionMetrics(pos, snap.price, cfg);
                  const displayCollateral =
                    pos.direction === 'LONG'
                      ? pos.collateralUsdc
                      : Math.max(0, pos.collateralUsdc - pos.notionalEntryUsdc);

                  return (
                    <tr key={pos.id} className="hover:bg-[var(--bg-canvas)] transition-colors">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => onSelectMarket(pos.symbol)}
                          className="flex items-center gap-2 font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
                        >
                          <img src={cfg.logoPath} alt={pos.symbol} className="h-5 w-5 rounded" />
                          <span>{pos.symbol}</span>
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={cn(
                            'inline-flex rounded px-1.5 py-0.5 text-[11px] font-semibold',
                            pos.direction === 'LONG'
                              ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                              : 'bg-[var(--negative-bg)] text-[var(--negative)]',
                          )}
                        >
                          {pos.direction}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-primary)]">
                        {formatUsd(displayCollateral)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        <div className="font-medium text-[var(--text-primary)]">
                          {formatUsd(m.positionValueUsdc)}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {formatNumber(pos.shares, 2)} sh
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-secondary)]">
                        {m.effectiveLeverage.toFixed(2)}x
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-secondary)]">
                        {formatUsd(pos.entryPrice)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-primary)]">
                        <span
                          key={`pos-px-${pos.id}-${tickSeq}`}
                          className={cn(
                            'rounded px-1 py-0.5',
                            lastTickDir[pos.symbol] === 'up' && 'animate-flash-up',
                            lastTickDir[pos.symbol] === 'down' && 'animate-flash-down',
                          )}
                        >
                          {formatUsd(snap.price)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        <div className="text-[var(--negative)]">
                          {m.liquidationPrice > 0 ? formatUsd(m.liquidationPrice) : '—'}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          HF {m.healthFactor > 50 ? '∞' : m.healthFactor.toFixed(2)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        <div
                          className={cn(
                            'font-semibold',
                            m.unrealizedPnlUsdc >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                          )}
                        >
                          {m.unrealizedPnlUsdc >= 0 ? '+' : ''}
                          {formatUsd(m.unrealizedPnlUsdc)}
                        </div>
                        <div
                          className={cn(
                            'text-[10px]',
                            m.unrealizedPnlPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                          )}
                        >
                          {formatPct(m.unrealizedPnlPct, true)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectMarket(pos.symbol);
                              onTriggerClose(pos.symbol, pos.direction, 100);
                            }}
                            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t('trade.actions.close')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectMarket(pos.symbol);
                              onTriggerClose(pos.symbol, pos.direction, 50);
                            }}
                            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          >
                            50%
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMarginModalPos(pos);
                              setMarginAmount('1000');
                            }}
                            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-subtle)]"
                            title={t('trade.actions.addMargin')}
                          >
                            <PlusCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailPos(pos)}
                            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                            title={t('trade.actions.details')}
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}

        {tab === 'ORDERS' && (
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                <th className="px-4 py-2.5">{t('trade.table.orderId')}</th>
                <th className="px-3 py-2.5">{t('trade.table.market')}</th>
                <th className="px-3 py-2.5">{t('trade.table.orderType')}</th>
                <th className="px-3 py-2.5">{t('trade.table.direction')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.triggerPrice')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.amount')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.expiry')}</th>
                <th className="px-3 py-2.5">{t('trade.table.status')}</th>
                <th className="px-4 py-2.5 text-right">{t('trade.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.orders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                    {t('trade.emptyOrders')}
                  </td>
                </tr>
              ) : (
                state.orders.map((ord) => (
                  <tr key={ord.orderId} className="hover:bg-[var(--bg-canvas)]">
                    <td className="px-4 py-2.5 font-mono-num text-[var(--text-muted)]">#{ord.orderId}</td>
                    <td className="px-3 py-2.5 font-semibold text-[var(--text-primary)]">{ord.symbol}</td>
                    <td className="px-3 py-2.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      {ord.orderType.replaceAll('_', ' ')}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[11px] font-semibold',
                          ord.direction === 'LONG'
                            ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                            : 'bg-[var(--negative-bg)] text-[var(--negative)]',
                        )}
                      >
                        {ord.direction}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num font-medium">
                      {formatUsd(ord.triggerPrice)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num">
                      {ord.amountUnit === 'USDC'
                        ? formatUsd(ord.amount)
                        : `${formatNumber(ord.amount, 2)} sh`}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-muted)]">
                      {ord.expiry ? new Date(ord.expiry).toLocaleDateString('en-US') : 'GTC'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-primary)]">
                        {ord.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={busyId === `ord-${ord.orderId}`}
                        onClick={async () => {
                          setBusyId(`ord-${ord.orderId}`);
                          try {
                            await cancelOrder(ord.orderId);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="rounded border border-[var(--negative-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--negative)] hover:bg-[var(--negative-bg)]"
                      >
                        {t('trade.actions.cancelOrder')}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'PENDING' && (
          <div>
            <div className="border-b border-[var(--border-subtle)] bg-[var(--warning-bg)] px-4 py-2 text-[11px] text-[var(--warning)]">
              {t('trade.pendingCloseNotice')}
            </div>
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                  <th className="px-4 py-2.5">{t('trade.table.market')}</th>
                  <th className="px-3 py-2.5 text-right">{t('trade.table.requestedShares')}</th>
                  <th className="px-3 py-2.5 text-right">{t('trade.table.remainingShares')}</th>
                  <th className="px-3 py-2.5 text-right">{t('trade.table.minUsdcOut')}</th>
                  <th className="px-3 py-2.5 text-right">{t('trade.table.deadline')}</th>
                  <th className="px-3 py-2.5">{t('trade.table.status')}</th>
                  <th className="px-4 py-2.5 text-right">{t('trade.table.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {state.pendingCloses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                      {t('trade.emptyPendingCloses')}
                    </td>
                  </tr>
                ) : (
                  state.pendingCloses.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--bg-canvas)]">
                      <td className="px-4 py-2.5 font-semibold text-[var(--text-primary)]">{item.symbol}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        {formatNumber(item.requestedShares, 2)} sh
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        {formatNumber(item.remainingShares, 2)} sh
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{formatUsd(item.minUsdcOut)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-muted)]">
                        {new Date(item.deadline).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="rounded bg-[var(--warning-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--warning)]">
                          {item.status.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {/* Strictly NO Cancel button: PendingLongClose is irrevocable on-chain */}
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={async () => {
                            setBusyId(item.id);
                            try {
                              await executePendingClose(item.id);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="rounded border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-primary)] hover:bg-blue-100/70"
                        >
                          {t('trade.actions.executePending')}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'HISTORY' && (
          <table className="w-full min-w-[860px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-muted)]">
                <th className="px-4 py-2.5">{t('trade.table.date')}</th>
                <th className="px-3 py-2.5">{t('trade.table.market')}</th>
                <th className="px-3 py-2.5">{t('trade.table.direction')}</th>
                <th className="px-3 py-2.5">{t('trade.table.action')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.entry')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.exit')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.realizedPnl')}</th>
                <th className="px-3 py-2.5 text-right">{t('trade.table.fees')}</th>
                <th className="px-4 py-2.5 text-right">{t('trade.table.txRef')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.tradeHistory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                    {t('trade.emptyHistory')}
                  </td>
                </tr>
              ) : (
                state.tradeHistory.map((h) => (
                  <tr key={h.id} className="hover:bg-[var(--bg-canvas)]">
                    <td className="px-4 py-2.5 font-mono-num text-[var(--text-muted)]">
                      {new Date(h.timestamp).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-[var(--text-primary)]">{h.symbol}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[11px] font-semibold',
                          h.direction === 'LONG'
                            ? 'bg-[var(--positive-bg)] text-[var(--positive)]'
                            : 'bg-[var(--negative-bg)] text-[var(--negative)]',
                        )}
                      >
                        {h.direction}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      {h.action.replaceAll('_', ' ')}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{formatUsd(h.entryPrice)}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">
                      {h.exitPrice !== null ? formatUsd(h.exitPrice) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num font-medium">
                      {h.realizedPnlUsdc === null ? (
                        <span className="text-[var(--text-muted)]">—</span>
                      ) : (
                        <span
                          className={
                            h.realizedPnlUsdc >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                          }
                        >
                          {h.realizedPnlUsdc >= 0 ? '+' : ''}
                          {formatUsd(h.realizedPnlUsdc)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num text-[var(--text-muted)]">
                      {formatUsd(h.feesUsdc)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[11px] text-[var(--text-muted)]">
                      {h.txRef}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Add Margin Modal */}
      <Dialog.Root open={Boolean(marginModalPos)} onOpenChange={(o) => !o && setMarginModalPos(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-md)]">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-sm font-semibold text-[var(--text-primary)]">
                Add Margin · {marginModalPos?.symbol} {marginModalPos?.direction}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="mt-1 text-xs text-[var(--text-muted)]">
              {marginModalPos?.direction === 'LONG'
                ? 'Repays LongManager debt directly to BrokexVault, reducing LTV and liquidation price.'
                : 'Adds isolated USDC collateral to ShortManager, increasing your short margin ratio.'}
            </Dialog.Description>
            <div className="mt-4">
              <label className="text-xs font-medium text-[var(--text-secondary)]">Amount (USDC)</label>
              <input
                type="number"
                min={0}
                value={marginAmount}
                onChange={(e) => setMarginAmount(e.target.value)}
                className="mt-1 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num text-sm focus:border-[var(--border-focus)] focus:outline-none"
              />
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Wallet available: {formatUsd(state.walletUsdcBalance)}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={handleAddMarginSubmit}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                {busyId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Add Margin
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Position Details Modal */}
      <Dialog.Root open={Boolean(detailPos)} onOpenChange={(o) => !o && setDetailPos(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-md)]">
            {detailPos && (() => {
              const snap = state.snapshots[detailPos.symbol];
              const cfg = state.assets[detailPos.symbol];
              const m = calculatePositionMetrics(detailPos, snap.price, cfg);
              return (
                <>
                  <div className="flex items-center justify-between">
                    <Dialog.Title className="text-sm font-semibold text-[var(--text-primary)]">
                      Position Details · {detailPos.symbol} {detailPos.direction}
                    </Dialog.Title>
                    <Dialog.Close asChild>
                      <button type="button" className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
                        <X className="h-4 w-4" />
                      </button>
                    </Dialog.Close>
                  </div>
                  <div className="mt-4 space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Contract Manager</span>
                      <span className="font-mono-num">
                        {detailPos.direction === 'LONG' ? 'LongManager' : 'ShortManager'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Position Epoch</span>
                      <span className="font-mono-num">#{detailPos.positionEpoch}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Total Shares / Reserved</span>
                      <span className="font-mono-num">
                        {formatNumber(detailPos.shares, 4)} / {formatNumber(detailPos.reservedCloseShares, 4)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Health Factor</span>
                      <span className="font-mono-num font-semibold text-[var(--positive)]">
                        {m.healthFactor > 50 ? '∞' : m.healthFactor.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">
                        {detailPos.direction === 'LONG' ? 'Current LTV' : 'Short Margin Ratio'}
                      </span>
                      <span className="font-mono-num">{formatPct(m.ltvOrMarginPct)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Borrow Rate (APR)</span>
                      <span className="font-mono-num">{(detailPos.aprBps / 100).toFixed(2)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Accrued Interest</span>
                      <span className="font-mono-num">{formatUsd(detailPos.accruedInterestUsdc)}</span>
                    </div>
                  </div>
                </>
              );
            })()}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};
