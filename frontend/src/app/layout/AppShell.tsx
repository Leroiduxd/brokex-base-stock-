import React, { useEffect, useState } from 'react';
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
  RotateCcw,
  Settings,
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
    resetDemo,
    wrongNetworkSim,
    toggleWrongNetworkSim,
  } = useMockProtocol();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const isTradeRoute = location.pathname === '/trade' || location.pathname === '/';

  // Lock html/body overflow on /trade only; other pages scroll inside <main>
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    if (isTradeRoute) {
      html.style.overflow = 'hidden';
      body.style.overflow = 'hidden';
    } else {
      html.style.overflow = '';
      body.style.overflow = '';
    }
    return () => {
      html.style.overflow = '';
      body.style.overflow = '';
    };
  }, [isTradeRoute]);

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
            'flex h-12 shrink-0 items-center border-b border-[var(--separator)]',
            collapsed ? 'justify-center px-2' : 'justify-between px-3',
          )}
        >
          <NavLink
            to="/trade"
            onClick={() => setMobileMenuOpen(false)}
            className="flex items-center gap-2 focus-visible:outline-none"
          >
            {collapsed ? (
              <img src="/assets/brand/brokex-mark.svg" alt="BROKEX" className="h-6 w-6" />
            ) : (
              <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-4.5" />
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
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors duration-200 hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Primary Navigation */}
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2">
          <nav className="space-y-0.5" aria-label="Primary">
            {NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                title={collapsed ? t(labelKey) : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex h-8 items-center rounded-[6px] text-[13px] font-medium transition-colors duration-200',
                    collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5',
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

          {/* Compact Markets Watchlist */}
          <div className="mt-3 border-t border-[var(--separator)] pt-2.5">
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[var(--text-tertiary)]">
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
                        'flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors duration-200',
                        isActiveMarket
                          ? 'bg-[var(--surface-2)] ring-1 ring-[var(--accent)]'
                          : 'opacity-80 hover:bg-[var(--surface-2)] hover:opacity-100',
                      )}
                    >
                      <img src={asset.logoPath} alt={sym} className="h-4 w-4 rounded-[3px]" />
                    </button>
                  );
                }

                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => handleSelectStock(sym)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-[6px] px-2.5 py-1 text-left transition-colors duration-200',
                      isActiveMarket
                        ? 'bg-[var(--surface-2)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]/50 hover:text-[var(--text-primary)]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <img src={asset.logoPath} alt={sym} className="h-4 w-4 shrink-0 rounded-[3px]" />
                      <span className="text-[12px] font-medium">{sym}</span>
                    </div>
                    <div className="text-right tabular-nums leading-tight">
                      <div
                        key={`sb-${sym}-${tickSeq}`}
                        className={cn(
                          'text-[11px] font-medium text-[var(--text-primary)]',
                          mDir === 'up' && 'animate-flash-up',
                          mDir === 'down' && 'animate-flash-down',
                        )}
                      >
                        {formatUsd(snap.price)}
                      </div>
                      <div
                        className={cn(
                          'text-[10px] font-medium',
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

      {/* Bottom of Sidebar: Compact, tokenized controls (no top bar) */}
      <div className="shrink-0 border-t border-[var(--separator)] p-2">
        {!collapsed ? (
          <div className="space-y-1.5">
            {/* Row 1: DEMO MODE pill (only animated element) + Reset Demo + Settings Popover (EN/FR) */}
            <div className="flex items-center justify-between gap-1">
              <div
                title={t('app.demoBanner')}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--surface-2)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-demo-dot" />
                <span>{t('app.demoMode')}</span>
              </div>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={resetDemo}
                  title={t('app.resetDemo')}
                  aria-label={t('app.resetDemo')}
                  className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>

                <Popover.Root>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      title={t('nav.language')}
                      aria-label={t('nav.language')}
                      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      side="right"
                      align="end"
                      sideOffset={8}
                      className="animate-modal-rise z-50 w-[180px] rounded-[10px] border border-[var(--separator)] bg-[var(--surface-2)] p-2"
                    >
                      <div className="mb-1.5 text-[11px] font-medium text-[var(--text-tertiary)]">
                        {t('nav.language')}
                      </div>
                      <button
                        type="button"
                        onClick={toggleLanguage}
                        className="flex w-full items-center justify-between rounded-[6px] bg-[var(--surface-1)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
                      >
                        <span className="flex items-center gap-1.5">
                          <Globe className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                          <span>{i18n.language === 'en' ? 'English' : 'Français'}</span>
                        </span>
                        <span className="text-[11px] text-[var(--accent)]">
                          {i18n.language.toUpperCase()}
                        </span>
                      </button>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </div>
            </div>

            {/* Row 2: Base Network Indicator (clickable wrong-network simulation toggle) */}
            <button
              type="button"
              onClick={toggleWrongNetworkSim}
              title={
                wrongNetworkSim
                  ? 'Simulated Wrong Network active — click to switch back to Base'
                  : 'Connected to Base (8453) — click to simulate Wrong Network'
              }
              className={cn(
                'flex h-8 w-full items-center justify-between rounded-[6px] px-2.5 text-[12px] transition-colors',
                wrongNetworkSim
                  ? 'bg-[var(--warning-bg)] text-[var(--warning)]'
                  : 'bg-[var(--surface-2)] text-[var(--text-primary)] hover:bg-[var(--surface-3)]',
              )}
            >
              <span className="flex items-center gap-2">
                <img src="/assets/protocols/base.svg" alt="Base" className="h-3.5 w-3.5 rounded-[3px]" />
                <span className="font-medium">
                  {wrongNetworkSim ? 'Wrong Network' : t('app.networkBase')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 tabular-nums text-[11px]">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    wrongNetworkSim ? 'bg-[var(--warning)]' : 'bg-[var(--positive)]',
                  )}
                />
                {wrongNetworkSim ? '1' : '8453'}
              </span>
            </button>

            {/* Row 3: Wallet Pill with Dropdown */}
            {state.walletConnected ? (
              <Popover.Root open={walletMenuOpen} onOpenChange={setWalletMenuOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    className="flex h-8 w-full items-center justify-between rounded-[6px] bg-[var(--surface-2)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-3)]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Wallet className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span className="font-mono-addr text-[11px]">{state.walletAddress}</span>
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                  </button>
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Content
                    side="right"
                    align="end"
                    sideOffset={8}
                    className="animate-modal-rise z-50 w-[232px] rounded-[10px] border border-[var(--separator)] bg-[var(--surface-2)] p-3"
                  >
                    <div className="text-[11px] text-[var(--text-tertiary)]">
                      {t('app.walletConnected')}
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="font-mono-addr text-[12px] font-medium text-[var(--text-primary)]">
                        {state.walletAddress}
                      </span>
                      <span className="rounded-[6px] bg-[var(--surface-3)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                        {t('app.simulatedBadge')}
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-baseline justify-between border-t border-[var(--separator)] pt-2.5">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {t('app.usdcBalance')}
                      </span>
                      <span className="tabular-nums text-[13px] font-semibold text-[var(--text-primary)]">
                        {formatUsd(state.walletUsdcBalance)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        toggleWalletConnection();
                        setWalletMenuOpen(false);
                      }}
                      className="mt-2.5 flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-3)] hover:text-[var(--negative)]"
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
                className="btn-tactile-primary flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent)] text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-hover)]"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>{t('app.connectWallet')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <div
              title={t('app.demoMode')}
              className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--surface-2)]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-demo-dot" />
            </div>

            <button
              type="button"
              onClick={toggleWrongNetworkSim}
              title={wrongNetworkSim ? 'Wrong Network (1)' : 'Base (8453)'}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-[6px]',
                wrongNetworkSim ? 'bg-[var(--warning-bg)]' : 'bg-[var(--surface-2)]',
              )}
            >
              <img src="/assets/protocols/base.svg" alt="Base" className="h-3.5 w-3.5 rounded-[3px]" />
            </button>

            <button
              type="button"
              onClick={toggleWalletConnection}
              title={state.walletConnected ? state.walletAddress : t('app.connectWallet')}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-[6px]',
                state.walletConnected
                  ? 'bg-[var(--surface-2)] text-[var(--accent)]'
                  : 'bg-[var(--accent)] text-[var(--text-inverse)]',
              )}
            >
              <Wallet className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Persistent Desktop Left Sidebar: 208px expanded, 56px collapsed, 1px right hairline, no radius */}
      <aside
        className={cn(
          'hidden h-full shrink-0 border-r border-[var(--separator)] bg-[var(--surface-1)] transition-[width] duration-200 lg:block',
          sidebarCollapsed ? 'w-[56px]' : 'w-[208px]',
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
          <div className="relative z-10 w-[240px] max-w-[82vw] border-r border-[var(--separator)] bg-[var(--surface-1)]">
            {renderSidebarContent(false, true)}
          </div>
        </div>
      )}

      {/* Main Content Area: NO desktop top bar; slim mobile drawer trigger on < lg only */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--separator)] bg-[var(--surface-1)] px-3 lg:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <Menu className="h-4 w-4" />
            </button>
            <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-4" />
          </div>

          <button
            type="button"
            onClick={toggleWalletConnection}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-primary)]"
          >
            <Wallet className="h-3 w-3 text-[var(--accent)]" />
            <span className="font-mono-addr">
              {state.walletConnected ? state.walletAddress : t('app.connectWallet')}
            </span>
          </button>
        </div>

        <main className={cn('min-h-0 flex-1', isTradeRoute ? 'overflow-y-auto min-[1100px]:overflow-hidden' : 'overflow-y-auto')}>
          <Outlet />
        </main>
      </div>

      <ToastViewport />
    </div>
  );
};
