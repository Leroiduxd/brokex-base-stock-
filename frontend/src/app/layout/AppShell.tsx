import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  BarChart3,
  ChevronDown,
  Globe,
  Landmark,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Wallet,
  X,
} from 'lucide-react';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockContext';
import { formatPct, formatUsd } from '@/lib/math';
import { cn } from '@/lib/cn';
import { ToastViewport } from '@/components/ui/ToastViewport';
import type { MarketSymbol } from '@/types/protocol';

const NAV_ITEMS = [
  { to: '/trade', labelKey: 'nav.trade', icon: Activity },
  { to: '/vault', labelKey: 'nav.vault', icon: Landmark },
  { to: '/statistics', labelKey: 'nav.statistics', icon: BarChart3 },
] as const;

export const AppShell: React.FC = () => {
  const { t, i18n } = useTranslation();
  const {
    state,
    selectedSymbol,
    setSelectedSymbol,
    tickSeq,
    lastTickDir,
    toggleWalletConnection,
  } = useMockProtocol();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const toggleLanguage = () => {
    const next = i18n.language === 'en' ? 'fr' : 'en';
    i18n.changeLanguage(next);
  };

  const handleSelectStock = (sym: MarketSymbol) => {
    setSelectedSymbol(sym);
    if (location.pathname !== '/trade') {
      navigate('/trade');
    }
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = (collapsed: boolean, isMobileDrawer = false) => (
    <div className="flex h-full flex-col justify-between bg-[var(--surface-1)]">
      {/* Top: Brand + Collapse Toggle */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-[var(--separator)]',
            collapsed ? 'justify-center px-2' : 'justify-between px-4',
          )}
        >
          <NavLink
            to="/trade"
            onClick={() => setMobileMenuOpen(false)}
            className="flex items-center gap-2 focus-visible:outline-none"
          >
            {collapsed ? (
              <img src="/assets/brand/brokex-mark.svg" alt="BROKEX" className="h-7 w-7" />
            ) : (
              <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-5" />
            )}
          </NavLink>

          {!isMobileDrawer && !collapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}

          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Expand button when collapsed on desktop */}
        {!isMobileDrawer && collapsed && (
          <div className="flex justify-center pt-2.5">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Primary Navigation */}
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-2.5">
          <nav className="space-y-1" aria-label="Primary">
            {NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                title={collapsed ? t(labelKey) : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center rounded-[10px] py-2 text-[13px] font-medium transition-colors duration-200',
                    collapsed ? 'justify-center px-2' : 'gap-2.5 px-3',
                    isActive
                      ? 'bg-[var(--surface-2)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--text-primary)]',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0 transition-colors duration-200',
                        isActive ? 'text-[var(--accent)]' : 'text-[var(--text-tertiary)]',
                      )}
                    />
                    {!collapsed && <span>{t(labelKey)}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {/* Markets Watchlist */}
          <div className="mt-5 border-t border-[var(--separator)] pt-4">
            {!collapsed && (
              <div className="mb-2 px-3 text-[11px] font-medium text-[var(--text-tertiary)]">
                Markets
              </div>
            )}
            <div className={cn('space-y-0.5', collapsed && 'flex flex-col items-center gap-1')}>
              {MARKET_LIST.map((sym) => {
                const asset = state.assets[sym];
                const snap = state.snapshots[sym];
                const isActiveMarket = selectedSymbol === sym && location.pathname === '/trade';
                const mDir = lastTickDir[sym];

                if (collapsed) {
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => handleSelectStock(sym)}
                      title={`${sym} · ${asset.name} (${formatUsd(snap.price)})`}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors duration-200',
                        isActiveMarket
                          ? 'bg-[var(--surface-2)] ring-1 ring-[var(--accent)]'
                          : 'opacity-80 hover:bg-[var(--surface-2)] hover:opacity-100',
                      )}
                    >
                      <img src={asset.logoPath} alt={sym} className="h-4.5 w-4.5 rounded-[4px]" />
                    </button>
                  );
                }

                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => handleSelectStock(sym)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-[10px] px-3 py-1.5 text-left transition-colors duration-200',
                      isActiveMarket
                        ? 'bg-[var(--surface-2)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]/50 hover:text-[var(--text-primary)]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <img src={asset.logoPath} alt={sym} className="h-4.5 w-4.5 shrink-0 rounded-[4px]" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium leading-tight">{sym}</div>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div
                        key={`sb-${sym}-${tickSeq}`}
                        className={cn(
                          'text-[12px] font-medium text-[var(--text-primary)]',
                          mDir === 'up' && 'animate-flash-up',
                          mDir === 'down' && 'animate-flash-down',
                        )}
                      >
                        {formatUsd(snap.price)}
                      </div>
                      <div
                        className={cn(
                          'text-[11px] font-medium',
                          snap.change24hPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                        )}
                      >
                        {formatPct(snap.change24hPct, true, 1)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Network & Demo Context */}
      <div className="shrink-0 border-t border-[var(--separator)] p-3">
        {!collapsed ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
              <div className="flex items-center gap-2">
                <img src="/assets/protocols/base.svg" alt="Base" className="h-4 w-4 rounded-[4px]" />
                <span className="text-[12px] font-medium text-[var(--text-primary)]">
                  {t('app.networkBase')}
                </span>
              </div>
              <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-tertiary)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--positive)]" />
                8453
              </span>
            </div>

            {state.walletConnected && (
              <div className="flex items-center justify-between px-1 text-[12px]">
                <span className="text-[var(--text-tertiary)]">{t('app.usdcBalance')}</span>
                <span className="tabular-nums font-medium text-[var(--text-primary)]">
                  {formatUsd(state.walletUsdcBalance)}
                </span>
              </div>
            )}

            {isMobileDrawer && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={toggleLanguage}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--separator)] bg-[var(--surface-2)] px-3 py-2 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>{i18n.language.toUpperCase()}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <div
              title={`${t('app.networkBase')} (8453)`}
              className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[var(--surface-2)]"
            >
              <img src="/assets/protocols/base.svg" alt="Base" className="h-4 w-4 rounded-[4px]" />
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Persistent Desktop Left Sidebar (default expanded with icon + text labels) */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-[var(--separator)] bg-[var(--surface-1)] transition-[width] duration-250 lg:block',
          sidebarCollapsed ? 'w-[64px]' : 'w-[232px]',
        )}
        style={{ transitionTimingFunction: 'var(--ease-apple)' }}
      >
        {renderSidebarContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[4px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-[264px] max-w-[82vw] border-r border-[var(--separator)] bg-[var(--surface-1)]">
            {renderSidebarContent(false, true)}
          </div>
        </div>
      )}

      {/* Main Column: Sticky Top Bar + Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global Sticky Top Bar */}
        <header className="surface-glass sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--separator)] px-3 sm:px-5">
          {/* Left: Mobile menu + mobile brand */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>

            <NavLink to="/trade" className="flex shrink-0 items-center lg:hidden">
              <img src="/assets/brand/brokex-mark.svg" alt="BROKEX" className="h-6 w-6" />
            </NavLink>
          </div>

          {/* Right: Language + Wallet Dropdown */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleLanguage}
              title={t('nav.language')}
              className="hidden h-9 items-center gap-1.5 rounded-[10px] border border-[var(--separator)] bg-[var(--surface-1)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] sm:inline-flex"
            >
              <Globe className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
              <span>{i18n.language.toUpperCase()}</span>
            </button>

            {state.walletConnected ? (
              <Popover.Root open={walletMenuOpen} onOpenChange={setWalletMenuOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-9 items-center gap-2 rounded-full border border-[var(--separator)] bg-[var(--surface-2)] pl-2.5 pr-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-200 hover:bg-[var(--surface-3)]"
                  >
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-subtle)] text-[var(--accent)]">
                      <Wallet className="h-3 w-3" />
                    </span>
                    <span className="font-mono-addr">{state.walletAddress}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                  </button>
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Content
                    align="end"
                    sideOffset={8}
                    className="animate-modal-rise z-50 w-[264px] rounded-[12px] border border-[var(--separator)] bg-[var(--surface-2)] p-3"
                  >
                    <div className="text-[11px] font-medium text-[var(--text-tertiary)]">
                      Connected Wallet
                    </div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="font-mono-addr text-[13px] font-medium text-[var(--text-primary)]">
                        {state.walletAddress}
                      </span>
                      <span className="rounded-[6px] bg-[var(--surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        Base
                      </span>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between border-t border-[var(--separator)] pt-3">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        {t('app.usdcBalance')}
                      </span>
                      <span className="tabular-nums text-[15px] font-semibold text-[var(--text-primary)]">
                        {formatUsd(state.walletUsdcBalance)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        toggleWalletConnection();
                        setWalletMenuOpen(false);
                      }}
                      className="mt-3 flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--negative)]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>{t('app.disconnect')}</span>
                    </button>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            ) : (
              <button
                type="button"
                onClick={toggleWalletConnection}
                className="btn-tactile-primary inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--accent)] px-3.5 text-[13px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-hover)]"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>{t('app.connectWallet')}</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      <ToastViewport />
    </div>
  );
};
