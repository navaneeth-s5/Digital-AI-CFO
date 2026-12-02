import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Bot,
  Maximize2,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { queryAssistant } from '../api/assistant';
import { ApiError } from '../api/client';
import { getHealth } from '../api/cockpit';
import { useRole } from '../context/RoleContext';
import { AssistantCitation, AssistantQueryResponse, HealthResponse } from '../types';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant' | 'error';
  text: string;
  citations?: AssistantCitation[];
  confidenceNote?: string;
  agentRunId?: string;
  modelUsed?: string;
  dataPoints?: Record<string, unknown>;
  timestamp: string;
}

const QUICK_PROMPTS = [
  'Explain 30-day cash gap & drivers',
  'Best day & time to convert GBP/USD?',
  'Summarize unreconciled bank items',
  'Check overdue invoices & RM consent status',
];

function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-slate-700">
      {lines.map((line, idx) => {
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={idx}>
            {parts.map((part, pIdx) => {
              if (part.startsWith('**') && part.endsWith('**')) {
                return (
                  <strong key={pIdx} className="font-semibold text-slate-900">
                    {part.slice(2, -2)}
                  </strong>
                );
              }
              return <React.Fragment key={pIdx}>{part}</React.Fragment>;
            })}
          </p>
        );
      })}
    </div>
  );
}

export const AssistantPanel: React.FC<{
  compact?: boolean;
  onCloseDrawer?: () => void;
}> = ({ compact = false, onCloseDrawer }) => {
  const { clientId, clientName, actorRole, viewMode, openSetupModal } = useRole();
  const navigate = useNavigate();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      sender: 'assistant',
      text: clientName
        ? `Hello! I am **SME AI CFO**, grounded in live ledger, OCR invoice, cash-forecast, and ECB FX intelligence for **${clientName}**.\n\nAsk me about projected cash gaps, optimal FX conversion windows, overdue receivables, or consent governance.`
        : `Hello! I am **SME AI CFO**. No organization is configured in this workspace yet.\n\nSet up your organization & bank account first, or explore live FX conversion forecasts in FX Studio.`,
      citations: [
        { label: 'Executive Cockpit', route: '/' },
        { label: 'FX Studio', route: '/fx-studio' },
        { label: 'Governance', route: '/governance' },
      ],
      confidenceNote: 'Grounded in live backend financial state • Advisory only',
      timestamp: 'Now',
    },
  ]);

  useEffect(() => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === 'welcome'
          ? {
              ...m,
              text: clientName
                ? `Hello! I am **SME AI CFO**, grounded in live ledger, OCR invoice, cash-forecast, and ECB FX intelligence for **${clientName}**.\n\nAsk me about projected cash gaps, optimal FX conversion windows, overdue receivables, or consent governance.`
                : `Hello! I am **SME AI CFO**. No organization is configured in this workspace yet.\n\nSet up your organization & bank account first, or explore live FX conversion forecasts in FX Studio.`,
            }
          : m,
      ),
    );
  }, [clientName]);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    getHealth()
      .then(setHealth)
      .catch(() => {
        // Non-blocking health badge fetch
      });
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  const handleSend = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!q || loading) return;

    if (!clientId) {
      setMessages((prev) => [
        ...prev,
        {
          id: `u_${Date.now()}`,
          sender: 'user',
          text: q,
          timestamp: 'Now',
        },
        {
          id: `a_${Date.now()}`,
          sender: 'assistant',
          text: 'No organization is configured yet. Please set up your business profile and first bank account to query live ledger, cash-flow, and invoice telemetry.',
          citations: [{ label: 'FX Studio (Live Rates)', route: '/fx-studio' }],
          timestamp: 'Now',
        },
      ]);
      if (!promptText) setQuestion('');
      return;
    }

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      sender: 'user',
      text: q,
      timestamp: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!promptText) setQuestion('');
    setLoading(true);

    try {
      const res: AssistantQueryResponse = await queryAssistant({
        client_id: clientId,
        question: q,
        mode: viewMode === 'rm' ? 'RM' : 'MSME',
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          sender: 'assistant',
          text: res.answer,
          citations: res.citations,
          confidenceNote: res.confidence_note,
          agentRunId: res.agent_run_id,
          modelUsed: res.model_used,
          dataPoints: res.data_points_used,
          timestamp: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
        },
      ]);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          sender: 'error',
          text: apiErr
            ? `${apiErr.code}: ${apiErr.message}`
            : err instanceof Error
              ? err.message
              : 'Unable to reach AI CFO engine.',
          timestamp: 'Now',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCitationClick = (c: AssistantCitation) => {
    if (c.route) {
      navigate(String(c.route));
      onCloseDrawer?.();
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F8FAFC]">
      {/* Grounded Context Strip */}
      <div className="border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-600">
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">
            <ShieldCheck className="h-3 w-3" />
            {actorRole}
          </span>
          <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
            {clientName || 'No Organization'}
          </span>
          {!clientId && (
            <button
              type="button"
              onClick={() => {
                onCloseDrawer?.();
                openSetupModal('org');
              }}
              className="inline-flex items-center rounded-full bg-[#5B4CE2] px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-[#4F46E5]"
            >
              + Setup Workspace
            </button>
          )}
          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
            Live SQLite + FX Feed
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] ${
              health?.llm_provider?.available === false
                ? 'bg-amber-50 text-amber-700'
                : 'bg-sky-50 text-sky-700'
            }`}
          >
            {health?.llm_provider?.available && health.llm_provider.active_model
              ? `Local Ollama • ${health.llm_provider.active_model} (Zero Paid API)`
              : health?.llm_provider?.available === false
                ? 'Deterministic Fallback (Ollama Offline)'
                : 'Local Ollama • qwen2.5:7b (Zero Paid API)'}
          </span>
        </div>
      </div>

      {/* Messages Feed */}
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.map((msg) => {
          if (msg.sender === 'user') {
            return (
              <div key={msg.id} className="flex justify-end gap-2">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-50 px-4 py-2.5 text-sm text-slate-900">
                  {msg.text}
                </div>
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600">
                  <User className="h-3.5 w-3.5" />
                </div>
              </div>
            );
          }

          if (msg.sender === 'error') {
            return (
              <div
                key={msg.id}
                className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800"
              >
                {msg.text}
              </div>
            );
          }

          return (
            <div key={msg.id} className="flex items-start gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#081B4B] text-white">
                <Bot className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
                {renderFormattedText(msg.text)}

                {msg.dataPoints && Object.keys(msg.dataPoints).length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                    {Object.entries(msg.dataPoints)
                      .slice(0, 4)
                      .map(([k, v]) => (
                        <div key={k} className="truncate">
                          <span className="text-slate-400">{k.replace(/_/g, ' ')}: </span>
                          <span className="font-mono font-semibold text-slate-800 tabular-nums">
                            {String(v)}
                          </span>
                        </div>
                      ))}
                  </div>
                )}

                {msg.citations && msg.citations.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {msg.citations.map((c, cIdx) => {
                      const label = String(c.label || c.id || c.type || 'Source');
                      return (
                        <button
                          key={cIdx}
                          type="button"
                          onClick={() => handleCitationClick(c)}
                          className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 transition"
                        >
                          {label}
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      );
                    })}
                  </div>
                )}

                {(msg.confidenceNote || msg.agentRunId || msg.modelUsed) && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
                    <span>{msg.confidenceNote}</span>
                    <div className="flex items-center gap-1.5 font-mono text-[10px]">
                      {msg.modelUsed && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                          {msg.modelUsed}
                        </span>
                      )}
                      {msg.agentRunId && <span>{msg.agentRunId}</span>}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {loading && (
          <div className="flex items-start gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#081B4B] text-white">
              <Bot className="h-3.5 w-3.5" />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 shadow-card">
              Querying live ledger, forecast, OCR & FX models...
            </div>
          </div>
        )}
      </div>

      {/* Quick Prompt Chips & Input */}
      <div className="border-t border-slate-200 bg-white p-3.5">
        <div className={`mb-2.5 flex flex-wrap gap-1.5 ${compact ? 'max-h-16 overflow-y-auto' : ''}`}>
          {QUICK_PROMPTS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => handleSend(p)}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 transition"
            >
              {p}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask AI CFO about cash gap, FX timing, invoices..."
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B4CE2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5B4CE2]/20"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5B4CE2] text-white transition hover:bg-[#4F46E5] disabled:opacity-50"
            aria-label="Send question"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
};

export const AssistantDrawer: React.FC = () => {
  const { assistantOpen, setAssistantOpen } = useRole();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!assistantOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAssistantOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [assistantOpen, setAssistantOpen]);

  if (!assistantOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]">
      <div
        className="flex h-full w-full max-w-[440px] flex-col border-l border-slate-200 bg-white shadow-drawer"
        role="dialog"
        aria-label="AI CFO Assistant Drawer"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#081B4B] px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/15">
              <Sparkles className="h-4 w-4 text-indigo-200" />
            </span>
            <div>
              <div className="text-sm font-semibold">Ask AI CFO</div>
              <div className="text-[11px] text-slate-300">Grounded Copilot • ⌘J</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {location.pathname !== '/assistant' && (
              <button
                type="button"
                onClick={() => {
                  setAssistantOpen(false);
                  navigate('/assistant');
                }}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                title="Expand to full view"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setAssistantOpen(false)}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Close AI CFO drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1">
          <AssistantPanel compact onCloseDrawer={() => setAssistantOpen(false)} />
        </div>
      </div>
    </div>
  );
};
