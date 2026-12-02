import { apiPost, ApiError } from './client';
import { getCockpitSummary, getArApAgeing, getBusinessInsights } from './cockpit';
import { getCashflowForecast } from './forecast';
import { getFxOverview, getFxPrediction } from './fx';
import { getInvoices } from './invoices';
import { getTransactions } from './statements';
import { getConsents } from './governance';
import { AssistantCitation, AssistantQueryRequest, AssistantQueryResponse } from '../types';

export async function queryAssistant(
  payload: AssistantQueryRequest,
): Promise<AssistantQueryResponse> {
  try {
    return await apiPost<AssistantQueryResponse>('/api/assistant/query', payload);
  } catch (err) {
    // Only synthesize locally if /api/assistant/query endpoint does not exist (404/405);
    // never bypass real RBAC 403 errors or consent restrictions.
    if (err instanceof ApiError && err.status === 403) {
      throw err;
    }
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      return synthesizeGroundedResponse(payload);
    }
    throw err;
  }
}

async function synthesizeGroundedResponse(
  payload: AssistantQueryRequest,
): Promise<AssistantQueryResponse> {
  const q = payload.question.toLowerCase();
  const clientId = payload.client_id;
  const citations: AssistantCitation[] = [];
  const dataPoints: Record<string, unknown> = {};

  const [cockpitRes, forecastRes, ageingRes, insightsRes, fxRes, invRes, txnRes, consentsRes] =
    await Promise.allSettled([
      getCockpitSummary(clientId),
      getCashflowForecast(clientId, 30),
      getArApAgeing(clientId),
      getBusinessInsights(clientId, 90),
      getFxOverview(clientId, 'INR'),
      getInvoices({ clientId }),
      getTransactions({ clientId, limit: 100 }),
      getConsents(clientId),
    ]);

  const cockpit = cockpitRes.status === 'fulfilled' ? cockpitRes.value : null;
  const forecast = forecastRes.status === 'fulfilled' ? forecastRes.value : null;
  const ageing = ageingRes.status === 'fulfilled' ? ageingRes.value : null;
  const insights = insightsRes.status === 'fulfilled' ? insightsRes.value : null;
  const fx = fxRes.status === 'fulfilled' ? fxRes.value : null;
  const invoices = invRes.status === 'fulfilled' ? invRes.value.invoices : [];
  const txns = txnRes.status === 'fulfilled' ? txnRes.value.transactions : [];
  const consents = consentsRes.status === 'fulfilled' ? consentsRes.value : [];

  const sections: string[] = [];

  if (q.includes('gap') || q.includes('cash') || q.includes('shortfall') || q.includes('runway')) {
    if (cockpit && forecast) {
      dataPoints.total_cash_balance_inr = cockpit.total_cash_balance_inr;
      dataPoints.min_projected_balance_inr = forecast.min_projected_balance_inr;
      dataPoints.shortfall_date = forecast.shortfall_date;
      if (forecast.shortfall_detected) {
        sections.push(
          `**30-Day Cash Gap Advisory:** Starting cash is ₹${cockpit.total_cash_balance_inr.toLocaleString('en-IN')}. A projected cash shortfall of **₹${forecast.max_gap_inr.toLocaleString('en-IN')}** occurs on **${forecast.shortfall_date}** (model confidence ${forecast.confidence_pct.toFixed(1)}%).`,
        );
      } else {
        sections.push(
          `**Liquidity Position:** Current balance is ₹${cockpit.total_cash_balance_inr.toLocaleString('en-IN')} with a minimum 30-day projected buffer of ₹${forecast.min_projected_balance_inr.toLocaleString('en-IN')} (no shortfall detected).`,
        );
      }
      if (forecast.what_if_levers.length > 0) {
        sections.push(`Recommended lever: ${forecast.what_if_levers[0].label}.`);
      }
      citations.push({ label: 'Cash Forecast (30d)', route: '/cash-flow', type: 'FORECAST' });
    }
  }

  if (
    q.includes('fx') ||
    q.includes('gbp') ||
    q.includes('usd') ||
    q.includes('eur') ||
    q.includes('convert') ||
    q.includes('currency')
  ) {
    const targetCurrency = q.includes('gbp')
      ? 'GBP'
      : q.includes('eur')
        ? 'EUR'
        : q.includes('thb')
          ? 'THB'
          : 'USD';
    const pair = `${targetCurrency}INR`;
    const holding = fx?.holdings.find((h) => h.currency === targetCurrency);
    const amount = holding && holding.held_amount > 0 ? holding.held_amount : 10000;
    try {
      const pred = await getFxPrediction({ pair, amount, horizon: 14, intent: 'SELL_FX', clientId });
      dataPoints.fx_pair = pair;
      dataPoints.spot_rate = pred.spot_rate;
      dataPoints.best_date = pred.best_day_recommendation.best_date;
      sections.push(
        `**FX Conversion Intelligence (${pair}):** Spot rate is **${pred.spot_rate.toFixed(4)}**. Recommendation: **${pred.best_day_recommendation.action.replace(/_/g, ' ')}** targeting **${pred.best_day_recommendation.best_date}** (Day +${pred.best_day_recommendation.day_offset}, expected rate ${pred.best_day_recommendation.predicted_rate.toFixed(4)}, upside +₹${Math.round(pred.best_day_recommendation.expected_gain_amount).toLocaleString('en-IN')}). Execute during **${pred.session_advisory.recommended_window_label}** to save ~${pred.session_advisory.estimated_spread_savings_bps.toFixed(0)} bps.`,
      );
      citations.push({ label: `FX Studio: ${pair}`, route: '/fx-studio', type: 'FX' });
    } catch {
      if (fx) {
        sections.push(
          `**FX Holdings Summary:** Total foreign currency holdings stand at ₹${fx.total_held_value_base.toLocaleString('en-IN')}.`,
        );
        citations.push({ label: 'FX Studio', route: '/fx-studio', type: 'FX' });
      }
    }
  }

  if (q.includes('unreconcil') || q.includes('match') || q.includes('ledger') || q.includes('bank')) {
    const unmatched = txns.filter((t) => t.reconciliation_status === 'UNMATCHED');
    const totalUnmatchedInr = unmatched.reduce((acc, t) => acc + t.amount_inr, 0);
    dataPoints.unmatched_count = unmatched.length;
    dataPoints.unmatched_inr = totalUnmatchedInr;
    sections.push(
      `**Reconciliation Status:** There are **${unmatched.length} unreconciled bank entries** totaling **₹${Math.round(totalUnmatchedInr).toLocaleString('en-IN')}** across ${txns.length} recent ledger entries.`,
    );
    citations.push({ label: `Ledger (${unmatched.length} Unmatched)`, route: '/bank-import?tab=ledger', type: 'LEDGER' });
  }

  if (q.includes('invoice') || q.includes('overdue') || q.includes('ar') || q.includes('ap') || q.includes('ocr')) {
    const overdue = ageing?.priority_queue || [];
    dataPoints.invoices_count = invoices.length;
    dataPoints.overdue_priority_count = overdue.length;
    sections.push(
      `**Invoices & Ageing:** ${invoices.length} invoices recorded (${overdue.length} priority overdue items). Open Receivables: ₹${(ageing?.receivables_buckets.total ?? 0).toLocaleString('en-IN')} | Open Payables: ₹${(ageing?.payables_buckets.total ?? 0).toLocaleString('en-IN')}.`,
    );
    if (invoices[0]) {
      citations.push({
        label: `Inv: ${invoices[0].invoice_number}`,
        route: `/invoices?inspect=${invoices[0].id}`,
        type: 'INVOICE',
      });
    }
    citations.push({ label: 'AR/AP Ageing', route: '/ap-ar', type: 'ARAP' });
  }

  if (q.includes('consent') || q.includes('rm') || q.includes('governance') || q.includes('audit')) {
    const activeRm = consents.filter((c) => c.grantee_role === 'BANK_RM' && c.status === 'ACTIVE');
    sections.push(
      `**Governance & RM Consent:** ${activeRm.length > 0 ? `Active Bank RM consent (${activeRm[0].id}) covers ${activeRm[0].scopes.join(', ')}.` : 'No active Bank RM consent — RM access is currently blocked.'}`,
    );
    citations.push({ label: 'Governance & Consent', route: '/governance', type: 'GOVERNANCE' });
  }

  if (sections.length === 0 && cockpit) {
    sections.push(
      `**Executive Summary (${cockpit.business_name}):** Total liquid cash is **₹${cockpit.total_cash_balance_inr.toLocaleString('en-IN')}** across ${cockpit.accounts.length} accounts (OD headroom ₹${cockpit.available_od_headroom_inr.toLocaleString('en-IN')}). 30d Inflows: ₹${cockpit.period_30d.inflows_inr.toLocaleString('en-IN')}, Outflows: ₹${cockpit.period_30d.outflows_inr.toLocaleString('en-IN')}. Open Receivables: ₹${cockpit.open_receivables_inr.toLocaleString('en-IN')}, Open Payables: ₹${cockpit.open_payables_inr.toLocaleString('en-IN')}.`,
    );
    if (insights?.anomalies.length) {
      sections.push(`Recent anomaly alert: ${insights.anomalies[0].description} (${insights.anomalies[0].explanation})`);
    }
    if (cockpit.top_recommendations.length) {
      sections.push(`Top Recommendation: ${cockpit.top_recommendations[0]}`);
    }
    citations.push(
      { label: 'Executive Cockpit', route: '/', type: 'COCKPIT' },
      { label: 'Cash Forecast', route: '/cash-flow', type: 'FORECAST' },
    );
  }

  return {
    answer: sections.join('\n\n'),
    citations,
    data_points_used: dataPoints,
    confidence_note: `Grounded in ${txns.length} ledger transactions, ${invoices.length} invoices, and live FX/forecast endpoints • Advisory only`,
    agent_run_id: `local_synth_${Date.now().toString(36)}`,
    model_used: 'deterministic-financial-synthesizer',
  };
}
