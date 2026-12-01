import React, { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  BarChart3,
  BookOpen,
  Globe,
  Landmark,
  Menu,
  Wallet,
  X,
} from 'lucide-react';
import { MARKET_LIST } from '@/config/markets';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import { formatPct, formatUsd } from '@/lib/math';
import { cn } from '@/lib/cn';
import { ToastViewport } from '@/components/ui/ToastViewport';
import type { MarketSymbol } from '@/types/protocol';

const NAV_ITEMS = [
  { to: '/trade', labelKey: 'nav.trade', icon: Activity },
  { to: '/vault', labelKey: 'nav.vault', icon: Landmark },
  { to: '/statistics', labelKey: 'nav.statistics', icon: BarChart3 },
] as const;

const GitHubIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
  </svg>
);

const TelegramIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
  </svg>
);

const XTwitterIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

const SOCIAL_LINKS = [
  { label: 'GitHub', href: 'https://github.com', Icon: GitHubIcon },
  { label: 'Telegram', href: 'https://t.me', Icon: TelegramIcon },
  { label: 'Documentation', href: 'https://docs.base.org', Icon: BookOpen },
  { label: 'Twitter / X', href: 'https://x.com', Icon: XTwitterIcon },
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
  const [hovered, setHovered] = useState(false);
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

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div className="flex h-full flex-col justify-between overflow-hidden bg-[var(--bg-surface)]">
      {/* Top + Scrollable Middle */}
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Brand Header */}
        <div
          className={cn(
            'flex h-13 shrink-0 items-center border-b border-[var(--border-subtle)]',
            isCollapsed ? 'justify-center px-2' : 'px-3.5',
          )}
        >
          <NavLink
            to="/trade"
            onClick={() => setMobileMenuOpen(false)}
            className="flex items-center focus:outline-none"
          >
            {isCollapsed ? (
              <img src="/assets/brand/brokex-mark.svg" alt="BROKEX" className="h-7 w-7" />
            ) : (
              <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-6" />
            )}
          </NavLink>
        </div>

        {/* Scrollable Primary Nav + Stocks Rail */}
        <div className="mt-2.5 min-h-0 flex-1 overflow-y-auto px-2">
          <nav className="space-y-0.5" aria-label="Primary">
            {NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
              <React.Fragment key={to}>
                <NavLink
                  to={to}
                  title={isCollapsed ? t(labelKey) : undefined}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center rounded-md py-2 text-[13px] font-medium transition-colors duration-150',
                      isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3',
                      isActive
                        ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]',
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!isCollapsed && <span>{t(labelKey)}</span>}
                </NavLink>

                {/* Stock Logos List under Trade */}
                {to === '/trade' && (
                  <div
                    className={cn(
                      'my-1',
                      isCollapsed
                        ? 'flex flex-col items-center gap-1 border-y border-[var(--border-subtle)] py-1.5'
                        : 'ml-4 space-y-0.5 border-l border-[var(--border-subtle)] pl-2.5 py-0.5',
                    )}
                  >
                    {MARKET_LIST.map((sym) => {
                      const asset = state.assets[sym];
                      const snap = state.snapshots[sym];
                      const isActiveMarket = selectedSymbol === sym && location.pathname === '/trade';
                      const mDir = lastTickDir[sym];

                      if (isCollapsed) {
                        return (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => handleSelectStock(sym)}
                            title={`${sym} · ${asset.name} (${formatUsd(snap.price)})`}
                            className={cn(
                              'relative flex h-7 w-7 items-center justify-center rounded-md transition-all duration-150',
                              isActiveMarket
                                ? 'bg-[var(--accent-subtle)] ring-1 ring-[var(--accent-primary)]'
                                : 'hover:bg-[var(--bg-hover)] opacity-85 hover:opacity-100',
                            )}
                          >
                            {isActiveMarket && (
                              <span className="absolute -left-2 h-3.5 w-[2px] rounded-full bg-[var(--accent-primary)]" />
                            )}
                            <img src={asset.logoPath} alt={sym} className="h-4.5 w-4.5 rounded-sm" />
                          </button>
                        );
                      }

                      return (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => handleSelectStock(sym)}
                          className={cn(
                            'group relative flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-all duration-150',
                            isActiveMarket
                              ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]',
                          )}
                        >
                          {isActiveMarket && (
                            <span className="absolute -left-[11px] h-4 w-[2px] rounded-full bg-[var(--accent-primary)]" />
                          )}
                          <div className="flex min-w-0 items-center gap-2">
                            <img src={asset.logoPath} alt={sym} className="h-4 w-4 shrink-0 rounded-sm" />
                            <span className="text-xs font-semibold">{sym}</span>
                          </div>
                          <div className="text-right font-mono-num">
                            <div
                              key={`sb-${sym}-${tickSeq}`}
                              className={cn(
                                'rounded px-1 text-[11px] font-medium',
                                mDir === 'up' && 'animate-flash-up',
                                mDir === 'down' && 'animate-flash-down',
                              )}
                            >
                              {formatUsd(snap.price)}
                            </div>
                            <div
                              className={cn(
                                'text-[9px] font-semibold',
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
                )}
              </React.Fragment>
            ))}
          </nav>
        </div>
      </div>

      {/* Bottom Section: Social Links (ONLY when expanded) + Network + Language + Wallet */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-2">
        {!isCollapsed ? (
          <>
            {/* Social & Docs Links — Hidden when collapsed, visible when expanded */}
            <div className="flex items-center justify-between px-1">
              {SOCIAL_LINKS.map(({ label, href, Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={label}
                  aria-label={label}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <Icon className="h-3.5 w-3.5" />
                </a>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-1 items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                <img src="/assets/protocols/base.svg" alt="Base" className="h-4 w-4 rounded-sm" />
                <span className="text-xs font-medium text-[var(--text-primary)]">{t('app.networkBase')}</span>
                <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[var(--positive)]" />
              </div>

              <button
                type="button"
                onClick={toggleLanguage}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
                title={t('nav.language')}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{i18n.language.toUpperCase()}</span>
              </button>
            </div>

            {/* Account / Wallet Card */}
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              {state.walletConnected ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Wallet className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                      <span className="font-mono-num">{state.walletAddress}</span>
                    </span>
                    <button
                      type="button"
                      onClick={toggleWalletConnection}
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--negative)] transition-colors"
                    >
                      {t('app.disconnect')}
                    </button>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between border-t border-[var(--border-subtle)] pt-2">
                    <span className="text-[11px] text-[var(--text-muted)]">{t('app.usdcBalance')}</span>
                    <span className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                      {formatUsd(state.walletUsdcBalance)}
                    </span>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={toggleWalletConnection}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  {t('app.connectWallet')}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={toggleLanguage}
              title={`Language: ${i18n.language.toUpperCase()}`}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {i18n.language.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={toggleWalletConnection}
              title={
                state.walletConnected
                  ? `${state.walletAddress} · ${formatUsd(state.walletUsdcBalance)}`
                  : t('app.connectWallet')
              }
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md border transition-colors',
                state.walletConnected
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]',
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
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Static 64px spacer on desktop so main content & chart NEVER resize when sidebar expands */}
      <div className="hidden w-[64px] shrink-0 lg:block" aria-hidden="true" />

      {/* Desktop Fixed Overlay Sidebar — floats over workspace on hover */}
      <aside
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width,box-shadow] duration-200 ease-out lg:block',
          hovered ? 'w-[232px] shadow-[var(--shadow-md)]' : 'w-[64px]',
        )}
      >
        {renderSidebarContent(!hovered)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-50 w-[248px] border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-3.5 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarContent(false)}
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile Top Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 lg:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <img src="/assets/brand/brokex-wordmark.svg" alt="BROKEX" className="h-5" />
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
