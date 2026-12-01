import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Info, Loader2, Percent, PlusCircle, X, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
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
    <div className="flex h-full flex-col overflow-hidden bg-[var(--surface-1)]">
      {/* Dense Tab Strip + Right-Aligned Total Unrealized PnL */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--separator)] px-3">
        <div className="flex items-center gap-4 overflow-x-auto">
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
                'relative whitespace-nowrap py-2 text-[12px] font-medium transition-colors duration-200',
                tab === id
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
              )}
            >
              {label}
              {tab === id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
              )}
            </button>
          ))}
        </div>

        {state.positions.length > 0 && (
          <div className="hidden items-center gap-1.5 text-[12px] sm:flex">
            <span className="text-[11px] text-[var(--text-tertiary)]">{t('trade.unrealizedPnlShort')}</span>
            <span
              className={cn(
                'tabular-nums font-semibold',
                totalPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
              )}
            >
              {totalPnl >= 0 ? '+' : ''}
              {formatUsd(totalPnl)}
            </span>
          </div>
        )}
      </div>

      {/* Internal Scroll Container */}
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'POSITIONS' && (
          <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 z-10 bg-[var(--surface-1)]">
              <tr className="h-7 border-b border-[var(--separator)] text-[11px] font-medium text-[var(--text-tertiary)]">
                <th className="px-3 font-medium">{t('trade.table.market')}</th>
                <th className="px-2 font-medium">{t('trade.table.direction')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.collateral')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.size')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.leverage')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.entryPrice')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.markPrice')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.liqPrice')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.unrealizedPnl')}</th>
                <th className="px-3 text-right font-medium">{t('trade.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--separator)]">
              {state.positions.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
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
                    <tr key={pos.id} className="h-7 transition-colors hover:bg-[var(--surface-2)]/50">
                      <td className="px-3">
                        <button
                          type="button"
                          onClick={() => onSelectMarket(pos.symbol)}
                          className="flex items-center gap-1.5 font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                        >
                          <img src={cfg.logoPath} alt={pos.symbol} className="h-4 w-4 rounded-[3px]" />
                          <span>{pos.symbol}</span>
                        </button>
                      </td>
                      <td className="px-2">
                        <span
                          className={cn(
                            'text-[11px] font-semibold',
                            pos.direction === 'LONG' ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                          )}
                        >
                          {pos.direction}
                        </span>
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-primary)]">
                        {formatUsd(displayCollateral)}
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-primary)]">
                        {formatUsd(m.positionValueUsdc)}{' '}
                        <span className="text-[11px] text-[var(--text-tertiary)]">
                          ({formatNumber(pos.shares, 2)})
                        </span>
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-secondary)]">
                        {m.effectiveLeverage.toFixed(2)}x
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-secondary)]">
                        {formatUsd(pos.entryPrice)}
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-primary)]">
                        <span
                          key={`pos-px-${pos.id}-${tickSeq}`}
                          className={cn(
                            lastTickDir[pos.symbol] === 'up' && 'animate-flash-up',
                            lastTickDir[pos.symbol] === 'down' && 'animate-flash-down',
                          )}
                        >
                          {formatUsd(snap.price)}
                        </span>
                      </td>
                      <td className="px-2 text-right tabular-nums text-[var(--negative)]">
                        {m.liquidationPrice > 0 ? formatUsd(m.liquidationPrice) : '—'}
                      </td>
                      <td className="px-2 text-right tabular-nums">
                        <span
                          className={cn(
                            'font-medium',
                            m.unrealizedPnlUsdc >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                          )}
                        >
                          {m.unrealizedPnlUsdc >= 0 ? '+' : ''}
                          {formatUsd(m.unrealizedPnlUsdc)}
                        </span>{' '}
                        <span
                          className={cn(
                            'text-[11px]',
                            m.unrealizedPnlPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                          )}
                        >
                          ({formatPct(m.unrealizedPnlPct, true)})
                        </span>
                      </td>
                      <td className="px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectMarket(pos.symbol);
                              onTriggerClose(pos.symbol, pos.direction, 100);
                            }}
                            title={t('trade.actions.close')}
                            aria-label={t('trade.actions.close')}
                            className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--surface-3)] hover:text-[var(--negative)]"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectMarket(pos.symbol);
                              onTriggerClose(pos.symbol, pos.direction, 50);
                            }}
                            title={`${t('trade.actions.partialClose')} 50%`}
                            aria-label={`${t('trade.actions.partialClose')} 50%`}
                            className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--surface-3)] hover:text-[var(--text-primary)]"
                          >
                            <Percent className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMarginModalPos(pos);
                              setMarginAmount('1000');
                            }}
                            title={t('trade.actions.addMargin')}
                            aria-label={t('trade.actions.addMargin')}
                            className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--surface-3)] hover:text-[var(--accent)]"
                          >
                            <PlusCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailPos(pos)}
                            title={t('trade.actions.details')}
                            aria-label={t('trade.actions.details')}
                            className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--surface-3)] hover:text-[var(--text-primary)]"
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
          <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 z-10 bg-[var(--surface-1)]">
              <tr className="h-7 border-b border-[var(--separator)] text-[11px] font-medium text-[var(--text-tertiary)]">
                <th className="px-3 font-medium">{t('trade.table.orderId')}</th>
                <th className="px-2 font-medium">{t('trade.table.market')}</th>
                <th className="px-2 font-medium">{t('trade.table.orderType')}</th>
                <th className="px-2 font-medium">{t('trade.table.direction')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.triggerPrice')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.amount')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.expiry')}</th>
                <th className="px-2 font-medium">{t('trade.table.status')}</th>
                <th className="px-3 text-right font-medium">{t('trade.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--separator)]">
              {state.orders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
                    {t('trade.emptyOrders')}
                  </td>
                </tr>
              ) : (
                state.orders.map((ord) => (
                  <tr key={ord.orderId} className="h-7 hover:bg-[var(--surface-2)]/50">
                    <td className="px-3 tabular-nums text-[var(--text-tertiary)]">#{ord.orderId}</td>
                    <td className="px-2 font-medium text-[var(--text-primary)]">{ord.symbol}</td>
                    <td className="px-2 text-[11px] text-[var(--text-secondary)]">
                      {ord.orderType.replaceAll('_', ' ')}
                    </td>
                    <td className="px-2">
                      <span
                        className={cn(
                          'text-[11px] font-semibold',
                          ord.direction === 'LONG' ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                        )}
                      >
                        {ord.direction}
                      </span>
                    </td>
                    <td className="px-2 text-right tabular-nums font-medium">
                      {formatUsd(ord.triggerPrice)}
                    </td>
                    <td className="px-2 text-right tabular-nums">
                      {ord.amountUnit === 'USDC'
                        ? formatUsd(ord.amount)
                        : `${formatNumber(ord.amount, 2)} sh`}
                    </td>
                    <td className="px-2 text-right tabular-nums text-[var(--text-tertiary)]">
                      {ord.expiry ? new Date(ord.expiry).toLocaleDateString('en-US') : 'GTC'}
                    </td>
                    <td className="px-2 text-[11px] text-[var(--accent)]">{ord.status}</td>
                    <td className="px-3 text-right">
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
                        title={t('trade.actions.cancelOrder')}
                        aria-label={t('trade.actions.cancelOrder')}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--negative)] hover:bg-[var(--negative-bg)]"
                      >
                        <X className="h-3.5 w-3.5" />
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
            <div className="border-b border-[var(--separator)] bg-[var(--warning-bg)] px-3 py-1.5 text-[11px] text-[var(--warning)]">
              {t('trade.pendingCloseNotice')}
            </div>
            <table className="w-full min-w-[740px] border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-10 bg-[var(--surface-1)]">
                <tr className="h-7 border-b border-[var(--separator)] text-[11px] font-medium text-[var(--text-tertiary)]">
                  <th className="px-3 font-medium">{t('trade.table.market')}</th>
                  <th className="px-2 text-right font-medium">{t('trade.table.requestedShares')}</th>
                  <th className="px-2 text-right font-medium">{t('trade.table.remainingShares')}</th>
                  <th className="px-2 text-right font-medium">{t('trade.table.minUsdcOut')}</th>
                  <th className="px-2 text-right font-medium">{t('trade.table.deadline')}</th>
                  <th className="px-2 font-medium">{t('trade.table.status')}</th>
                  <th className="px-3 text-right font-medium">{t('trade.table.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--separator)]">
                {state.pendingCloses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
                      {t('trade.emptyPendingCloses')}
                    </td>
                  </tr>
                ) : (
                  state.pendingCloses.map((item) => (
                    <tr key={item.id} className="h-7 hover:bg-[var(--surface-2)]/50">
                      <td className="px-3 font-medium text-[var(--text-primary)]">{item.symbol}</td>
                      <td className="px-2 text-right tabular-nums">
                        {formatNumber(item.requestedShares, 2)} sh
                      </td>
                      <td className="px-2 text-right tabular-nums">
                        {formatNumber(item.remainingShares, 2)} sh
                      </td>
                      <td className="px-2 text-right tabular-nums">{formatUsd(item.minUsdcOut)}</td>
                      <td className="px-2 text-right tabular-nums text-[var(--text-tertiary)]">
                        {new Date(item.deadline).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-2 text-[11px] text-[var(--warning)]">
                        {item.status.replaceAll('_', ' ')}
                      </td>
                      <td className="px-3 text-right">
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
                          className="rounded-[4px] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-subtle)]"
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
          <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 z-10 bg-[var(--surface-1)]">
              <tr className="h-7 border-b border-[var(--separator)] text-[11px] font-medium text-[var(--text-tertiary)]">
                <th className="px-3 font-medium">{t('trade.table.date')}</th>
                <th className="px-2 font-medium">{t('trade.table.market')}</th>
                <th className="px-2 font-medium">{t('trade.table.direction')}</th>
                <th className="px-2 font-medium">{t('trade.table.action')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.entry')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.exit')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.realizedPnl')}</th>
                <th className="px-2 text-right font-medium">{t('trade.table.fees')}</th>
                <th className="px-3 text-right font-medium">{t('trade.table.txRef')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--separator)]">
              {state.tradeHistory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
                    {t('trade.emptyHistory')}
                  </td>
                </tr>
              ) : (
                state.tradeHistory.map((h) => (
                  <tr key={h.id} className="h-7 hover:bg-[var(--surface-2)]/50">
                    <td className="px-3 tabular-nums text-[var(--text-tertiary)]">
                      {new Date(h.timestamp).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-2 font-medium text-[var(--text-primary)]">{h.symbol}</td>
                    <td className="px-2">
                      <span
                        className={cn(
                          'text-[11px] font-semibold',
                          h.direction === 'LONG' ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                        )}
                      >
                        {h.direction}
                      </span>
                    </td>
                    <td className="px-2 text-[11px] text-[var(--text-secondary)]">
                      {h.action.replaceAll('_', ' ')}
                    </td>
                    <td className="px-2 text-right tabular-nums">{formatUsd(h.entryPrice)}</td>
                    <td className="px-2 text-right tabular-nums">
                      {h.exitPrice !== null ? formatUsd(h.exitPrice) : '—'}
                    </td>
                    <td className="px-2 text-right tabular-nums font-medium">
                      {h.realizedPnlUsdc === null ? (
                        <span className="text-[var(--text-tertiary)]">—</span>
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
                    <td className="px-2 text-right tabular-nums text-[var(--text-tertiary)]">
                      {formatUsd(h.feesUsdc)}
                    </td>
                    <td className="px-3 text-right font-mono-addr text-[11px] text-[var(--text-tertiary)]">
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
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[8px]" />
          <Dialog.Content className="animate-modal-rise fixed left-1/2 top-1/2 z-50 w-[calc(100%-24px)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-4">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">
                Add Margin · {marginModalPos?.symbol} {marginModalPos?.direction}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-3)]">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="mt-1 text-[12px] text-[var(--text-secondary)]">
              {marginModalPos?.direction === 'LONG'
                ? 'Repays LongManager debt directly to BrokexVault, reducing LTV and liquidation price.'
                : 'Adds isolated USDC collateral to ShortManager, increasing your short margin ratio.'}
            </Dialog.Description>
            <div className="mt-3">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">Amount (USDC)</label>
              <input
                type="number"
                min={0}
                value={marginAmount}
                onChange={(e) => setMarginAmount(e.target.value)}
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--separator)] bg-[var(--surface-1)] px-3 tabular-nums text-[13px] focus:border-[var(--accent)] focus:outline-none"
              />
              <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                Wallet available: {formatUsd(state.walletUsdcBalance)}
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="h-8 rounded-[8px] border border-[var(--separator)] px-3 text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  {t('trade.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={handleAddMarginSubmit}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                {busyId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Position Details Modal */}
      <Dialog.Root open={Boolean(detailPos)} onOpenChange={(o) => !o && setDetailPos(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[8px]" />
          <Dialog.Content className="animate-modal-rise fixed left-1/2 top-1/2 z-50 w-[calc(100%-24px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-4">
            {detailPos && (() => {
              const snap = state.snapshots[detailPos.symbol];
              const cfg = state.assets[detailPos.symbol];
              const m = calculatePositionMetrics(detailPos, snap.price, cfg);
              return (
                <>
                  <div className="flex items-center justify-between">
                    <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">
                      Position Details · {detailPos.symbol} {detailPos.direction}
                    </Dialog.Title>
                    <Dialog.Close asChild>
                      <button type="button" className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-3)]">
                        <X className="h-4 w-4" />
                      </button>
                    </Dialog.Close>
                  </div>
                  <div className="mt-3 space-y-2 border-t border-[var(--separator)] pt-3 text-[12px]">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Contract Manager</span>
                      <span className="tabular-nums">
                        {detailPos.direction === 'LONG' ? 'LongManager' : 'ShortManager'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Position Epoch</span>
                      <span className="tabular-nums">#{detailPos.positionEpoch}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Total Shares / Reserved</span>
                      <span className="tabular-nums">
                        {formatNumber(detailPos.shares, 4)} / {formatNumber(detailPos.reservedCloseShares, 4)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Health Factor</span>
                      <span className="tabular-nums font-semibold text-[var(--positive)]">
                        {m.healthFactor > 50 ? '∞' : m.healthFactor.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">
                        {detailPos.direction === 'LONG' ? 'Current LTV' : 'Short Margin Ratio'}
                      </span>
                      <span className="tabular-nums">{formatPct(m.ltvOrMarginPct)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Borrow Rate (APR)</span>
                      <span className="tabular-nums">{(detailPos.aprBps / 100).toFixed(2)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-tertiary)]">Accrued Interest</span>
                      <span className="tabular-nums">{formatUsd(detailPos.accruedInterestUsdc)}</span>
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
