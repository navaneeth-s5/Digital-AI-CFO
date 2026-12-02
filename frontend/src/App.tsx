import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { RoleProvider } from './context/RoleContext';
import { AssistantPage } from './pages/AssistantPage';
import { BankStatementsPage } from './pages/BankStatementsPage';
import { CashFlowPage } from './pages/CashFlowPage';
import { CockpitPage } from './pages/CockpitPage';
import { FxStudioPage } from './pages/FxStudioPage';
import { GovernancePage } from './pages/GovernancePage';
import { InvoicesPage } from './pages/InvoicesPage';
import { ReceivablesPayablesPage } from './pages/ReceivablesPayablesPage';
import { RmWorkspacePage } from './pages/RmWorkspacePage';

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <RoleProvider>
        <AppShell>
          <Routes>
            <Route path="/" element={<CockpitPage />} />
            <Route path="/bank-import" element={<BankStatementsPage />} />
            <Route path="/statements" element={<BankStatementsPage />} />
            <Route path="/invoices" element={<InvoicesPage />} />
            <Route path="/fx-studio" element={<FxStudioPage />} />
            <Route path="/fx" element={<FxStudioPage />} />
            <Route path="/cash-flow" element={<CashFlowPage />} />
            <Route path="/forecast" element={<CashFlowPage />} />
            <Route path="/insights" element={<CashFlowPage />} />
            <Route path="/ap-ar" element={<ReceivablesPayablesPage />} />
            <Route path="/rm-portfolio" element={<RmWorkspacePage />} />
            <Route path="/rm" element={<RmWorkspacePage />} />
            <Route path="/rm-signals" element={<RmWorkspacePage />} />
            <Route path="/rm-referrals" element={<RmWorkspacePage />} />
            <Route path="/governance" element={<GovernancePage />} />
            <Route path="/assistant" element={<AssistantPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
      </RoleProvider>
    </BrowserRouter>
  );
};

export default App;
