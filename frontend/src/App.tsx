import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { RoleProvider, useRole } from './context/RoleContext';
import { AssistantPage } from './pages/AssistantPage';
import { AuthPage } from './pages/AuthPage';
import { BankStatementsPage } from './pages/BankStatementsPage';
import { CashFlowPage } from './pages/CashFlowPage';
import { CockpitPage } from './pages/CockpitPage';
import { FxStudioPage } from './pages/FxStudioPage';
import { GovernancePage } from './pages/GovernancePage';
import { InvoicesPage } from './pages/InvoicesPage';
import { ReceivablesPayablesPage } from './pages/ReceivablesPayablesPage';
import { RmWorkspacePage } from './pages/RmWorkspacePage';
import { SettingsPage } from './pages/SettingsPage';

const ProtectedApp: React.FC = () => {
  const { user, authLoading } = useRole();

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#5B4CE2] border-t-transparent" />
          <span className="text-xs font-semibold text-slate-700">Verifying session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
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
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/assistant" element={<AssistantPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <RoleProvider>
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route path="/*" element={<ProtectedApp />} />
        </Routes>
      </RoleProvider>
    </BrowserRouter>
  );
};

export default App;
