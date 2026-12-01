import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MarketHeader } from '@/components/trading/MarketHeader';
import { TradingChart } from '@/components/charts/TradingChart';
import { OrderPanel } from '@/components/trading/OrderPanel';
import { PositionsPanel } from '@/components/trading/PositionsPanel';
import { TickerBar } from '@/components/trading/TickerBar';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import type { MarketSymbol } from '@/types/protocol';

export const TradePage: React.FC = () => {
  const { t } = useTranslation();
  const { state, selectedSymbol, setSelectedSymbol } = useMockProtocol();
  const [presetCloseTarget, setPresetCloseTarget] = useState<{
    symbol: MarketSymbol;
    direction: 'LONG' | 'SHORT';
    pct?: number;
  } | null>(null);

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileSheetDir, setMobileSheetDir] = useState<'LONG' | 'SHORT' | null>(null);

  // Draggable splitter between Chart and Positions (min 36px tab-bar only, max 40dvh)
  const [positionsHeightPx, setPositionsHeightPx] = useState<number | null>(null);
  const leftColRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!draggingRef.current || !leftColRef.current) return;
    const rect = leftColRef.current.getBoundingClientRect();
    const maxPx = Math.round(window.innerHeight * 0.4);
    const minPx = 36;
    const rawHeight = rect.bottom - e.clientY - 36; // account for 36px TickerBar below
    const nextHeight = rawHeight <= 48 ? minPx : Math.min(maxPx, Math.max(minPx, rawHeight));
    setPositionsHeightPx(nextHeight);
  }, []);

  const handleMouseUp = useCallback(() => {
    if (draggingRef.current) {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }
  }, []);

  useEffect(() => {
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [handleMouseMove, handleMouseUp]);

  const startDrag = () => {
    draggingRef.current = true;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  };

  const currentSnap = state.snapshots[selectedSymbol];

  const handleOpenMobileSheet = (dir: 'LONG' | 'SHORT') => {
    setMobileSheetDir(dir);
    setMobileSheetOpen(true);
  };

  return (
    <>
      {/* Desktop >= 1100px & height >= 640px: fixed 100% viewport CSS Grid, zero gaps/padding/cards */}
      <div className="flex min-h-full flex-col bg-[var(--bg-canvas)] min-[1100px]:grid min-[1100px]:h-full min-[1100px]:min-h-[640px] min-[1100px]:grid-cols-[minmax(0,1fr)_clamp(320px,24vw,380px)] min-[1100px]:grid-rows-[minmax(0,1fr)] min-[1100px]:gap-0 min-[1100px]:overflow-hidden">
        {/* LEFT COLUMN: [48px Info Bar] [Chart minmax(0,1fr)] [Visible Splitter + Positions + 28px TickerBar] */}
        <div
          ref={leftColRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col min-[1100px]:h-full min-[1100px]:overflow-hidden"
        >
          <MarketHeader selectedSymbol={selectedSymbol} onSelectSymbol={setSelectedSymbol} />

          <div className="h-[380px] min-h-[240px] min-w-0 shrink-0 min-[1100px]:h-auto min-[1100px]:flex-1">
            <TradingChart symbol={selectedSymbol} currentPrice={currentSnap.price} />
          </div>

          {/* Visible Draggable Splitter (desktop >= 1100px) */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize chart and positions panel"
            title="Drag to resize chart / positions"
            onMouseDown={startDrag}
            className="group hidden h-2.5 shrink-0 cursor-row-resize items-center justify-center border-y border-[var(--separator)] bg-[var(--surface-1)] transition-colors hover:bg-[var(--surface-2)] min-[1100px]:flex"
          >
            <span className="h-[3px] w-10 rounded-full bg-[var(--text-tertiary)]/60 transition-colors group-hover:bg-[var(--accent)]" />
          </div>

          <div
            className="min-h-[240px] shrink-0 border-t border-[var(--separator)] min-[1100px]:min-h-[36px] min-[1100px]:overflow-hidden min-[1100px]:border-t-0"
            style={{
              height: positionsHeightPx !== null ? `${positionsHeightPx}px` : undefined,
            }}
          >
            <div className="h-full min-[1100px]:h-[27dvh]" style={positionsHeightPx ? { height: `${positionsHeightPx}px` } : undefined}>
              <PositionsPanel
                onSelectMarket={setSelectedSymbol}
                onTriggerClose={(symbol, direction, pct) => {
                  setPresetCloseTarget({ symbol, direction, pct });
                  if (window.innerWidth < 1100) {
                    setMobileSheetOpen(true);
                  }
                }}
              />
            </div>
          </div>

          {/* Bottom Stock Tickers Bar (under left column only) */}
          <TickerBar selectedSymbol={selectedSymbol} onSelectSymbol={setSelectedSymbol} />
        </div>

        {/* RIGHT COLUMN (Desktop >= 1100px): Full-height Order Panel, surface-1, left hairline */}
        <div className="hidden h-full min-h-0 border-l border-[var(--separator)] bg-[var(--surface-1)] min-[1100px]:block">
          <OrderPanel
            symbol={selectedSymbol}
            presetCloseTarget={presetCloseTarget}
            onClearPreset={() => setPresetCloseTarget(null)}
          />
        </div>

        {/* Tablet (1024px..1099px) inline fallback */}
        <div className="hidden border-t border-[var(--separator)] bg-[var(--surface-1)] lg:max-[1099px]:block">
          <OrderPanel
            symbol={selectedSymbol}
            presetCloseTarget={presetCloseTarget}
            onClearPreset={() => setPresetCloseTarget(null)}
          />
        </div>
      </div>

      {/* Mobile (< lg): Sticky Long / Short bottom bar opening Order Panel bottom sheet */}
      <div className="h-14 shrink-0 lg:hidden" aria-hidden="true" />
      <div className="surface-glass fixed bottom-0 left-0 right-0 z-30 flex h-14 items-center gap-2 border-t border-[var(--separator)] px-3 lg:hidden">
        <button
          type="button"
          onClick={() => handleOpenMobileSheet('LONG')}
          className="btn-tactile-primary h-10 flex-1 rounded-[10px] bg-[var(--positive)] text-[13px] font-semibold text-[var(--text-inverse)]"
        >
          {t('trade.long')} {selectedSymbol}
        </button>
        <button
          type="button"
          onClick={() => handleOpenMobileSheet('SHORT')}
          className="btn-tactile-primary h-10 flex-1 rounded-[10px] bg-[var(--negative)] text-[13px] font-semibold text-[var(--text-inverse)]"
        >
          {t('trade.short')} {selectedSymbol}
        </button>
      </div>

      <Dialog.Root open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-[8px] lg:hidden" />
          <Dialog.Content className="animate-modal-rise fixed bottom-0 left-0 right-0 z-50 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-[14px] border-t border-[var(--separator)] bg-[var(--surface-1)] lg:hidden">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--separator)] px-3">
              <Dialog.Title className="text-[13px] font-semibold text-[var(--text-primary)]">
                {selectedSymbol} / USDC
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close order sheet"
                  className="rounded-[6px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-2)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <OrderPanel
                symbol={selectedSymbol}
                presetCloseTarget={presetCloseTarget}
                onClearPreset={() => setPresetCloseTarget(null)}
                externalDirection={mobileSheetDir}
                onClearExternalDirection={() => setMobileSheetDir(null)}
              />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};
