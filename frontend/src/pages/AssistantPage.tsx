import React from 'react';
import { Bot, ShieldCheck, Sparkles } from 'lucide-react';
import { AssistantPanel } from '../components/AssistantDrawer';
import { useRole } from '../context/RoleContext';

export const AssistantPage: React.FC = () => {
  const { clientName, actorRole } = useRole();

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="flex h-[calc(100vh-9.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card lg:col-span-9">
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#081B4B] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15">
              <Sparkles className="h-4 w-4 text-indigo-200" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">SME AI CFO Copilot</h2>
              <p className="text-[11px] text-slate-300">
                Grounded Q&A over live cash forecasts, OCR invoices, FX rates, and audit state
              </p>
            </div>
          </div>
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px]">
            {clientName || 'No Organization'}
          </span>
        </div>

        <div className="min-h-0 flex-1">
          <AssistantPanel />
        </div>
      </div>

      <aside className="space-y-4 lg:col-span-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Bot className="h-4 w-4 text-[#5B4CE2]" />
            Local-First AI Architecture
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Powered by local Ollama models (<span className="font-mono">qwen2.5:7b</span> /{' '}
            <span className="font-mono">gemma3:4b</span>) with zero paid external LLM APIs required, backed by deterministic financial state verification.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Role-Scoped Guardrails
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Active Role: <span className="font-mono font-semibold text-slate-900">{actorRole}</span>.
            Every assistant query respects tenant isolation, consent boundaries, and emits a traceable <span className="font-mono">agent_run_id</span>.
          </p>
        </div>
      </aside>
    </div>
  );
};
