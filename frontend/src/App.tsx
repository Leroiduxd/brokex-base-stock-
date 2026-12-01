import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/layout/AppShell';
import { MockProtocolProvider } from '@/services/providers/mock/mockStore';
import { TradePage } from '@/pages/Trade/TradePage';
import { Trade1Page } from '@/pages/Trade1/Trade1Page';
import { VaultPage } from '@/pages/Vault/VaultPage';
import { StatisticsPage } from '@/pages/Statistics/StatisticsPage';
import { AdminPage } from '@/pages/Admin/AdminPage';

export const App: React.FC = () => {
  return (
    <MockProtocolProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Navigate to="/trade" replace />} />
            <Route path="/trade" element={<TradePage />} />
            <Route path="/trade1" element={<Trade1Page />} />
            <Route path="/vault" element={<VaultPage />} />
            <Route path="/statistics" element={<StatisticsPage />} />
          </Route>
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/trade" replace />} />
        </Routes>
      </BrowserRouter>
    </MockProtocolProvider>
  );
};

export default App;
