import React from 'react';
import { useTranslation } from 'react-i18next';

const PROTOCOLS = [
  { name: 'Aave V4', logo: '/assets/protocols/aave.svg', roleKey: 'infrastructure.aaveRole' },
  { name: 'Chainlink', logo: '/assets/protocols/chainlink.svg', roleKey: 'infrastructure.chainlinkRole' },
  { name: 'Aerodrome', logo: '/assets/protocols/aerodrome.svg', roleKey: 'infrastructure.aerodromeRole' },
  { name: 'Base', logo: '/assets/protocols/base.svg', roleKey: 'infrastructure.baseRole' },
] as const;

export const InfrastructureSection: React.FC = () => {
  const { t } = useTranslation();

  return (
    <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('vault.infrastructure')}</h2>
        <span className="text-xs text-[var(--text-muted)]">Base Mainnet (Chain ID 8453)</span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {PROTOCOLS.map((p) => (
          <div
            key={p.name}
            className="flex items-center gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
          >
            <img src={p.logo} alt={p.name} className="h-7 w-7 shrink-0 rounded-md" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)]">{p.name}</div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">{t(p.roleKey)}</div>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
        {t('infrastructure.disclaimer')}
      </p>
    </section>
  );
};
