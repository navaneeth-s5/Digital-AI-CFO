# SME Digital CFO — UI/UX Design System & Component Specification

> **Version:** 1.0 (MVP + Pilot Architecture)  
> **Target Stack:** React / Next.js + TypeScript + Tailwind CSS + Lucide Icons + Recharts (or Visx/Apache ECharts)  
> **Design Mandate:** Synthesize executive clarity, high-density financial legibility, and zero-clutter workflows across both **MSME Digital CFO** and **Bank RM Intelligence** modes.

---

## 1. Visual Inspiration Synthesis

SME Digital CFO unifies three best-in-class fintech design languages into a single cohesive platform:

| Aesthetic Source | What We Adopt | Where It Lives in SME Digital CFO |
| :--- | :--- | :--- |
| **Crisp Accounting Cockpit (Accounting Cockpit)** | Light off-white canvas (`#F8FAFC`), crisp `1px solid #E2E8F0` white cards (`rounded-2xl`), electric indigo primary pill CTAs (`#5B4CE2`), top dismissible action banner, count-tagged overdue/unreconciled KPI cards, horizontal stacked Revenue vs. Expense breakdown bars (with striped surplus/profit segment), and right-hand Reminders/Signals feed. | Executive Dashboard Action Strip, Revenue vs. Expense Breakdown, Reminders & AI Signals Rail, Ledger & Invoice Quick Actions. |
| **Executive Financial Analytics (Executive Analytics)** | Signature Deep Navy Hero KPI card (`#0F172A → #1E3A8A` gradient with frosted icon badge & white tabular metrics) paired with clean white sibling KPI cards (`Monthly Burn`, `Runway`, `MPR / Net Margin`), dual-curve smooth area Forecast Chart with vertical crosshair & elevated floating tooltip, bottom Health/Shortfall status banner, and Inflow / Cost Driver side cards. | Executive Dashboard Top Bento Strip, 30-Day & 6-Month Cash Forecast Chart, Cash Flow & Working Capital Scenario View, FX 14-Day Forecast Chart. |
| **Enterprise Multi-Currency & RM Hub (Corporate RM Hub)** | Full-height Deep Navy left navigation sidebar (`#081B4B`) with grouped section headers and vibrant active pill (`#2563EB` / `#4F46E5`), 5-card executive RM summary row, multi-currency transaction ledger (`USD`, `EUR`, `GBP`, `INR`, `THB`, `PHP`) with pastel status pills, thick-ring Donut Exposure chart with centered aggregate metric, and Risk/Client Signals with `High` / `Medium` / `Low` severity badges. | Global App Shell & Sidebar IA, View Mode Switcher (`MSME Digital CFO` ↔ `Bank RM Intelligence`), FX Exposure Donut, Bank RM Portfolio & Client 360 Briefs. |

---

## 2. Design Tokens & Tailwind Configuration

### 2.1 CSS Custom Properties (`globals.css`)

Using CSS variables enables **white-label bank theming** (per CXO Blueprint Slide 9 & 16) while preserving SME Digital CFO defaults.

```css
:root {
  /* Canvas & Surfaces */
  --bg-canvas: #F8FAFC;
  --bg-surface: #FFFFFF;
  --bg-surface-muted: #F1F5F9;
  --bg-surface-subtle: #F8FAFC;

  /* Sidebar & Hero Navy */
  --bg-sidebar: #081B4B;
  --bg-sidebar-hover: rgba(255, 255, 255, 0.06);
  --bg-hero-from: #0F172A;
  --bg-hero-to: #1E3A8A;

  /* Brand & Primary Interactive */
  --brand-primary: #5B4CE2;
  --brand-primary-hover: #4F46E5;
  --brand-primary-soft: #EEF2FF;
  --brand-rm-active: #2563EB;

  /* Borders */
  --border-default: #E2E8F0;
  --border-subtle: #F1F5F9;
  --border-active: #93C5FD;

  /* Typography */
  --text-primary: #0F172A;
  --text-secondary: #475569;
  --text-muted: #64748B;
  --text-placeholder: #94A3B8;

  /* Semantic Status */
  --status-success-text: #047857;
  --status-success-bg: #ECFDF5;
  --status-warning-text: #B45309;
  --status-warning-bg: #FFFBEB;
  --status-danger-text: #BE123C;
  --status-danger-bg: #FFF1F2;
  --status-info-text: #1D4ED8;
  --status-info-bg: #EFF6FF;
}

/* Optional White-Label Bank Theme Override Example */
[data-bank-theme="partner-bank"] {
  --bg-sidebar: #0B1F3A;
  --brand-primary: #4F46E5;
}
```

### 2.2 Complete `tailwind.config.ts` Tokens

```ts
import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        surface: '#FFFFFF',
        navy: {
          950: '#081B4B', // Sidebar base
          900: '#0F172A', // Hero gradient start & primary ink
          800: '#1E3A8A', // Hero gradient end
          700: '#1D4ED8',
        },
        brand: {
          50: '#EEF2FF',
          100: '#E0E7FF',
          500: '#5B4CE2', // Primary CTA (electric indigo)
          600: '#4F46E5', // Hover / focus CTA
          700: '#4338CA',
        },
        rm: {
          500: '#2563EB', // RM active nav pill & cobalt accents
          50: '#EFF6FF',
        },
        chart: {
          indigo: '#4F46E5',
          cobalt: '#2563EB',
          emerald: '#10B981',
          lime: '#84CC16',
          amber: '#F59E0B',
          rose: '#F43F5E',
          cyan: '#06B6D4',
          slate: '#334155',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        '2xl': '1rem',     // 16px — Standard top-level cards & Hero KPI
        xl: '0.75rem',     // 12px — Banners, nav pills, nested list cards
        lg: '0.5rem',      // 8px  — Inputs, small buttons, icon tiles
      },
      boxShadow: {
        card: '0 1px 2px 0 rgba(15, 23, 42, 0.04)',
        'card-hover': '0 4px 12px -2px rgba(15, 23, 42, 0.07)',
        tooltip: '0 10px 25px -5px rgba(15, 23, 42, 0.12), 0 4px 10px -4px rgba(15, 23, 42, 0.06)',
        drawer: '-8px 0 30px rgba(15, 23, 42, 0.10)',
      },
    },
  },
  plugins: [],
};

export default config;
```

### 2.3 Color Semantic Matrix

| Role | Token / Class | Hex | Usage |
| :--- | :--- | :--- | :--- |
| **App Canvas** | `bg-canvas` | `#F8FAFC` | Main scrollable background behind cards |
| **Card Surface** | `bg-surface border border-slate-200` | `#FFFFFF` / `#E2E8F0` | All KPI cards, chart containers, tables |
| **Sidebar Surface** | `bg-navy-950` | `#081B4B` | Fixed left navigation rail |
| **Hero KPI Card** | `bg-gradient-to-br from-navy-900 to-navy-800` | `#0F172A → #1E3A8A` | Signature Total Cash / Primary RM Exposure card |
| **Primary Action** | `bg-brand-500 hover:bg-brand-600 text-white` | `#5B4CE2` / `#4F46E5` | Pill CTAs (`Send Reminders`, `Add Everything to Ledger`) |
| **Action Alert Banner** | `bg-blue-50 border border-blue-200/80 text-slate-800` | `#EFF6FF` | Top info/action notice (`You have 3 actions today`) |
| **Healthy / Positive** | `bg-emerald-50 text-emerald-700 border-emerald-200` | `#ECFDF5` / `#047857` | Cash surplus, positive margin delta, `Reconciled`, `Completed` |
| **Warning / Medium** | `bg-amber-50 text-amber-700 border-amber-200` | `#FFFBEB` / `#B45309` | Runway advisory, duplicate override warning, `Medium` severity, `Partial Match` |
| **Critical / High Risk** | `bg-rose-50 text-rose-700 border-rose-200` | `#FFF1F2` / `#BE123C` | 30-day cash shortfall (`-₹3.0L`), overdue >60d, `Unmatched`, `High` risk |
| **Info / Low Severity** | `bg-sky-50 text-sky-700 border-sky-200` | `#F0F9FF` / `#0369A1` | Neutral system updates, `Low` signal, `PO Invoice` tag |

> **Dual-Meaning Badge Rule:** In the RM Signals feed, distinguish **Risk Alerts** (`High` = Rose `#BE123C`) from **Growth/Opportunity Signals** (`High` = Emerald `#047857` with an upward spark icon, for RM portfolio clarity) so RMs never confuse a high-value FX opportunity with a credit risk.

---

## 3. Typography & Financial Formatting

### 3.1 Font Pairing & Tabular Numerals

- **Primary UI & Headings:** `Inter` (`font-sans`)
- **Identifiers, Codes & FX Rates:** `JetBrains Mono` (`font-mono`) — used for Invoice IDs (`CR NOTE 9481190362`), UTR / Bank Ref numbers, GSTINs, FX spot rates (`86.4250`), raw CSV columns, and SHA-256 audit hashes.
- **Mandatory Numeric Rule:** **Every** currency amount, percentage, date-in-table, count, and chart axis MUST apply `tabular-nums` (`font-variant-numeric: tabular-nums lining-nums;`) so columns align vertically and live numbers never jitter during updates.

### 3.2 Type Scale

| Level | Tailwind Classes | Size / Line-Height | Usage |
| :--- | :--- | :--- | :--- |
| **Hero KPI Value** | `text-[32px] leading-[1.15] font-bold tracking-tight tabular-nums` | `32px / 37px` | Deep Navy Total Cash & RM Portfolio Exposure |
| **Card KPI Value** | `text-2xl font-bold tracking-tight tabular-nums text-slate-900` | `24px / 32px` | Sibling KPIs (Burn, Runway, Overdue Amounts) |
| **Page Title** | `text-xl font-semibold tracking-tight text-slate-900` | `20px / 28px` | Topbar view title + Greeting (`Welcome back`) |
| **Section / Card Title** | `text-base font-semibold text-slate-900` | `16px / 24px` | Chart headers, Workbench card titles |
| **Body / Table Cell** | `text-sm text-slate-700` | `14px / 20px` | Ledger descriptions, signal copy, form inputs |
| **Micro Label / KPI Title** | `text-xs font-medium text-slate-500` | `12px / 16px` | KPI labels, timestamps, trend comparisons |
| **Table / Nav Section Header** | `text-[11px] font-semibold uppercase tracking-wider` | `11px / 14px` | Table `<th>` (`text-slate-500`), Sidebar groups (`text-slate-400/75`) |

### 3.3 Multi-Currency & Indian Numbering Rules

- **Base Reporting Currency (INR):** Use `en-IN` grouping (`₹12,62,318.90`) in tables/cards, and compact Indian notation (`₹12.5L`, `₹1.48 Cr`) on chart axes and executive summary banners.
- **Foreign Currencies (`USD`, `EUR`, `GBP`, `THB`, `PHP`):** Always render explicit ISO 4217 3-letter badge + symbol + `en-US` grouping + optional INR equivalent sub-label (`£4,250.00` / `≈ ₹4,59,850`).
- **Direction & Units:** Put currency code/symbol before the number in subdued weight (`text-slate-400 font-medium mr-1` inside action cards or unified weight in Hero cards), and units like `Months` (`8.2 Months`) in `text-sm font-medium text-slate-500 ml-1`.

---

## 4. Layout Grid, App Shell & View Mode Architecture

### 4.1 Persistent Application Shell

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ SIDEBAR (256px / 64px) │ TOPBAR (64px sticky, bg-white, border-b slate-200) │
│ bg-[#081B4B]           ├─────────────────────────────────────────────────────┤
│                        │                                                     │
│ • Brand + Bank Co-Logo │  MAIN WORKSPACE (bg-[#F8FAFC], p-6, max-w-[1600px]) │
│ • Mode Context Pill    │  12-Column Responsive Grid (gap-5 / 20px)           │
│                        │                                                     │
│ [MSME COCKPIT]         │  ┌──────────────────────────────┬────────────────┐  │
│ [OPERATIONS & INGEST]  │  │ 8–9 cols Main Analytics /    │ 3–4 cols Right │  │
│ [TREASURY & FX]        │  │ Workbench                    │ Signals Rail   │  │
│ [BANK RM PORTAL]       │  │                              │ (Dashboards)   │  │
│ [GOVERNANCE]           │  └──────────────────────────────┴────────────────┘  │
│                        │                                                     │
│ • User / Consent Card  │  (Workbench Views expand to full 12 columns!)       │
└────────────────────────┴─────────────────────────────────────────────────────┘
```

### 4.2 Grouped Left Sidebar Navigation (`#081B4B`)

Active item style: `bg-brand-500 text-white rounded-xl shadow-sm` (MSME Mode) or `bg-rm-500 text-white rounded-xl shadow-sm` (Bank RM Mode). Inactive item: `text-slate-300/85 hover:bg-white/6 hover:text-white rounded-xl`.

| Group Header | Route / View | Visibility by Mode |
| :--- | :--- | :--- |
| **MSME COCKPIT** | `Executive Dashboard` (`/`) | Both (MSME default landing) |
| | `Cash Flow & Working Capital` (`/cash-flow`) | Both (RM sees consented summary) |
| | `AI CFO Assistant` (`/assistant`) | Both (Scoped to active permissions) |
| **OPERATIONS & INGESTION** | `Bank Importer ("Add Everything")` (`/bank-import`) | MSME Full Edit • RM Read-Only Summary |
| | `Invoice & OCR Studio` (`/invoices`) | MSME Full Edit • RM Consented Register |
| | `Receivables & Payables` (`/ap-ar`) | Both |
| **TREASURY & FX** | `FX & Currency Prediction` (`/fx-studio`) | Both |
| **BANK RM PORTAL** | `RM Portfolio 360` (`/rm-portfolio`) | Bank RM Only (RM default landing) |
| | `Client Signals & Briefs` (`/rm-signals`) | Bank RM Only |
| | `Working Capital Referrals` (`/rm-referrals`) | Bank RM (Receive) • MSME (Track Consent) |
| **GOVERNANCE** | `Agentic Telemetry & Consent` (`/governance`) | Both (MSME controls toggles; RM/Admin audits) |

### 4.3 View Mode Switcher (`MSME Digital CFO` vs `Bank RM Intelligence`)

Per CXO Deck Slide 4 (*"Shared intelligence engine | Separate permissions, purposes and user experiences"*), place a crisp segmented switcher directly in the **Topbar** (left of Global Search `⌘K` and `"Ask AI CFO"` button):

```html
<!-- Topbar View Mode Switcher -->
<div class="inline-flex items-center rounded-full bg-slate-100 p-1 border border-slate-200">
  <button class="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white text-brand-600 shadow-xs transition">
    MSME Digital CFO
  </button>
  <button class="px-3.5 py-1.5 rounded-full text-xs font-medium text-slate-600 hover:text-slate-900 transition">
    Bank RM Intelligence
  </button>
</div>
```

**UX Behavior on Toggle:**
1. **MSME Digital CFO Mode:** Shows full edit controls (Bank Importer staging, OCR editing, Consent toggles, Working-Capital Referral submission). Topbar displays entity selector (`Apex Precision Components Pvt Ltd`).
2. **Bank RM Intelligence Mode:** Displays a subtle cobalt top-strip or badge (`Consented Portfolio View • Purpose: RM Advisory`), hides raw MSME bank-editing tools, defaults to `RM Portfolio 360` or swaps MSME views to **Consented Read-Only Snapshots** (with lock/consent badges indicating minimized data per Slide 14).

### 4.4 Responsive Breakpoints

- **`>= 1440px` (`2xl`):** Expanded 256px sidebar + 12-col workspace + persistent 320px right-hand Reminders/Signals rail on Executive Dashboard.
- **`1024px – 1279px` (`lg`):** Sidebar defaults to 224px or collapsible 64px icon rail; Right Reminders rail docks below or toggles via drawer.
- **`< 768px` (`sm`):** Sidebar becomes slide-out mobile drawer; Bento KPI grids stack (`grid-cols-1 sm:grid-cols-2`); wide tables (Bank Staging Table, Invoice Register) retain sticky first two columns with smooth horizontal scroll indicators.

---

## 5. Core Views & UX Workflow Specifications

---

### View 1: Executive Dashboard Cockpit (`/`)

**Layout Structure:** 9-col main stage + 3-col right Reminders/AI Signals rail (`gap-5`).

1. **Top Action Alert Banner (Accounting Cockpit pattern):**
   - `bg-blue-50/90 border border-blue-200/80 rounded-xl px-4 py-2.5 flex items-center justify-between`
   - Left: Indigo info circle + `"You have 3 actions today: 2 overdue GBP/INR invoices, 14 unreconciled bank entries, and a Day-26 cash dip advisory."`
   - Right: `"Review Actions"` pill link + `×` dismiss.
2. **Row 1 — 4-Column Executive KPI Strip (Executive Analytics pattern, `grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4`):**
   - **Card 1 (Hero Deep Navy):** `bg-gradient-to-br from-[#0F172A] to-[#1E3A8A] text-white rounded-2xl p-5`
     - Label: `Total Cash (All Accounts)` + frosted icon orb top-right (`bg-white/10`).
     - Metric: `₹48,62,000` (`32px bold tabular-nums`).
     - Footer: Frosted delta badge `↑ +6.4%` (`bg-white/10 text-emerald-300`) + `vs. last month`.
   - **Card 2 (White Sibling):** `Monthly Burn` — `₹5,87,500` + amber/emerald trend pill `↑ +3.1% Avg. past 3 months`.
   - **Card 3 (White Sibling):** `Cash Runway` — `8.2 Months` + subtle status tag `Based on current burn`.
   - **Card 4 (White Sibling):** `Net Margin / 30d Forecast Gap` — `18.4%` (or `-₹3.0L Gap` warning badge when projected deficit exists).
3. **Row 2 — 3-Column Action KPI Cards (Accounting Cockpit pattern, `grid-cols-1 md:grid-cols-3 gap-4`):**
   - `Overdue Invoices (12)` → `₹12,62,318.90` → right-aligned pill CTA **`Send Reminders`** (`bg-brand-500 text-white rounded-full px-4 py-1.5 text-xs font-semibold`).
   - `Overdue Bills (4)` → `₹1,88,889.00` → right-aligned pill CTA **`Settle Now`**.
   - `Unreconciled Bank Items (14)` → `₹4,24,060.00` → right-aligned pill CTA **`Reconcile Now`** (deep-links to Ledger Auto-Reconcile).
   - *Active/Hover border:* `hover:border-blue-300 hover:shadow-card-hover transition`.
4. **Row 3 — Cash Forecast Area Chart (CXO Slide 6):**
   - Header: `Cash Forecast` + subtitle (`Projected position from confirmed invoices & burn`) + Segmented Toggle: **`30-Day Daily`** | **`6-Month Monthly`**.
   - Chart: Dual-curve smooth area chart (Inflow/Cash Balance `#4F46E5` with vertical indigo gradient fill vs. Outflow/Expenses `#334155`), dashed horizontal zero-line (`#F43F5E` if cash goes negative on Day 25–30), vertical hover hairline, and white elevated tooltip card (`shadow-tooltip rounded-xl p-3`).
   - **Bottom Status Alert Banner:** Embedded inside the bottom of the Cash Forecast card:
     - Healthy: `bg-emerald-50 border-emerald-200 text-emerald-800` (`Healthy Position — Runway remains above 8 months`)
     - Shortfall (Slide 6 scenario): `bg-amber-50 border-amber-200 text-amber-900` (`Potential ₹3.0L cash gap by Day 30 — Review collections or explore OD bridge`) + `"Simulate Scenario →"` link.
5. **Row 4 — Split Analytics (`grid-cols-1 xl:grid-cols-12 gap-4`):**
   - **Left 8 cols — Revenue vs Expenses (Accounting Cockpit pattern):**
     - Top 4-column micro KPIs (`Gross Profit`, `Gross Margin`, `Net Profit`, `Net Profit Margin`) with `↗ 18%` green trend + `"vs. prev. period"`.
     - Two horizontal stacked bars (`h-8 rounded-lg overflow-hidden flex text-xs font-semibold text-white tabular-nums`):
       - **Revenue Breakdown:** `Sales` (`#5B4CE2`) + `Other Income / FX Gains` (`#14B8A6`).
       - **Expense Breakdown:** `COGS` (`#F59E0B`) + `OpEx` (`#2563EB`) + `Net Surplus` (`#84CC16` with CSS 45° diagonal white stripe overlay).
   - **Right 4 cols — Stacked Cards (Executive Analytics pattern):**
     - `Inflow Breakdown`: Progress bars for `Recurring Revenue (78%)` & `Export / One-time Invoices (22%)`.
     - `Primary Cost Drivers`: Icon-led rows (`Raw Materials & Suppliers`, `Payroll & Contractors`, `Cloud & SaaS`).
6. **Right-Hand Rail (`320px`) — Reminders & AI Signals:**
   - Stacked notification cards (`rounded-xl border border-slate-200 p-3 hover:border-brand-300 cursor-pointer`):
     - Soft indigo icon box (`bg-brand-50 text-brand-600`) + bold concise title (`5 Draft Bills need review`, `GBP/INR near 60-day peak (+1.8%)`, `234 ledger lines unmatched`) + timestamp + right chevron `>`.

---

### View 2: Bank Statement Importer ("Add Everything" Workbench) (`/bank-import`)

**Design Philosophy:** Zero silent data loss. Unlike traditional importers that drop unrecognized columns or silently skip duplicate-looking rows, this workbench gives the MSME CFO total visibility and control over **100% of parsed data**.

#### Workflow Layout (Full-Width 12-Col Stage)

1. **Zone A — Ingestion Header & Sample Loader:**
   - Compact Drag-and-Drop Zone (`border-2 border-dashed border-slate-300 hover:border-brand-500 bg-white rounded-2xl p-5`) supporting `.csv`, `.xlsx`, `.xls`, and `.pdf` bank statements.
   - Prominent Secondary Pill CTA: **`Load Sample Bank Statement`** (`border border-brand-500/30 bg-brand-50 text-brand-700 hover:bg-brand-100`) — instantly loads a realistic multi-currency MSME statement with extra bank-specific raw columns (`UTR`, `Value Date`, `Branch Code`, `Chq/Ref No`, `Narration Raw`, `Fee`, `FX Rate`) plus 2 intentional near-duplicate entries to showcase the Duplicate-Override workflow.
   - Summary Status Strip (appears once parsed):
     - `Parsed: 48 rows • Detected: 6 Core + 5 Extra Raw Columns • 0 Dropped` (emerald pill).

2. **Zone B — Staging Controls & Bulk Toolbar:**
   - **Left Controls:**
     - `+ Add Custom Row` (appends an inline-editable blank row at top/bottom of staging table).
     - `+ Add Extra Field` (opens compact popover to name & append a new custom column across all staged rows, e.g., `Project Code` or `GST Tag`).
     - **Duplicate-Override Toggle (`Switch`):**
       - Label: **`Allow Duplicate Entries (Add Everything)`** — Default **ON** or clearly toggleable with helper badge: *"2 rows match existing ledger entries. Override ON: all 48 rows will be imported."*
       - Matching rows show a soft amber `Possible Duplicate` badge (`bg-amber-50 text-amber-700`) with a one-click diff tooltip, yet remain **checked and editable** when Override is ON.
   - **Bulk Selection Bar** (activates dynamically when `>= 1` rows are checked):
     - `N selected` + Quick Dropdowns: `Set Category`, `Set Currency`, `Set Tag`, `Exclude Selected`.
   - **Primary Top/Sticky Action CTA:**
     - Prominent electric indigo button: **`Add Everything to Ledger (48 entries)`** (`bg-brand-500 hover:bg-brand-600 text-white rounded-full px-5 py-2.5 font-semibold shadow-sm`). Count `(N entries)` dynamically updates if rows are added/excluded.

3. **Zone C — Full-Width Interactive Staging Table:**
   - **Zero Column Dropping Architecture:**
     - **Sticky Left Columns (`sticky left-0 z-10 bg-white`):** `[Checkbox]` | `[Row #]` | `[Date]` | `[Description / Narration]`
     - **Standard Financial Columns:** `[Debit / Outflow]` | `[Credit / Inflow]` | `[Currency]` | `[Category]` | `[Tags]` | `[Status / Dup Flag]`
     - **All Detected Extra / Raw Columns (Dynamic):** Rendered to the right with a distinct subtle header tint (`bg-indigo-50/60 text-indigo-900`) and tiny `RAW` / `CUSTOM` micro-pill (`text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700`) so the user clearly sees every preserved field (`UTR`, `Value Date`, `Branch`, `Bank Fee`, `Raw Memo`, plus user-created Extra Fields).
   - **Inline Cell Editing Spec:**
     - Single-click or `Enter` turns any cell into a borderless/tightly ringed input (`ring-2 ring-brand-500 rounded px-2 py-1 bg-white`) with `Tab` / `Shift+Tab` horizontal navigation.
     - Edited cells display a `6px` amber dot (`bg-amber-500`) in the top-right corner of the cell until committed.
   - **Sticky Horizontal Scroll Hint:** Subtle right-edge gradient fade when extra columns overflow horizontally, plus a `"Jump to Extra Columns →"` quick-scroll pill.

4. **Zone D — Committed Bank Ledger & 1-Click Auto-Reconcile (Tab / Lower Section):**
   - Tab switcher at top: **`Staging Workbench (48)`** | **`Committed Bank Ledger (312)`**.
   - Committed Ledger includes: Search (`UTR, narration, amount`), Multi-select filters (`Currency: All / INR / USD / GBP...`, `Category`, `Status: All / Reconciled / Unreconciled`), and right-aligned primary action: **`1-Click Auto-Reconcile Against Invoices`**.
   - **Auto-Reconcile Feedback:** Runs deterministic (Invoice ID / UTR / Exact Amount) + fuzzy (Client Name + ±3% FX tolerance + Date window) matching and displays a summary drawer: `18 Auto-Matched • 4 Partial/FX Tolerance Matches • 6 Unmatched`.

---

### View 3: Invoice Intelligence & OCR Studio (`/invoices`)

1. **Top Action & Ingestion Header:**
   - Split bar: Drag-and-Drop PDF/PNG/JPG uploader on the left + prominent **`Process Sample Client Invoices (7 Real PDFs)`** button on the right (referencing the 7 workspace invoices: `APAC PO.pdf`, `APAC PO2.pdf`, `APAC NONPO.pdf`, `APAC NonPO2.pdf`, `2030_1262031.pdf`, `CR NOTE 9481190362.pdf`, `CR NOTE B450366.pdf`, supporting multi-page documents up to 12+ pages).
   - Processing Progress Bar when batch runs: Shows per-file pipeline state (`Queued` → `OCR Extracting (Page 3/12)` → `Classified` → `Validated`).
2. **Receivables & Payables Ageing Strip:**
   - Toggle `[Receivables (AR) | Payables (AP)]` + 5 clickable Ageing Bucket filter cards:
     - `Current` | `1–30 Days` | `31–60 Days` | `61–90 Days` | `90+ Days`
     - Each bucket shows count, total INR-normalized value, and a proportionate horizontal colour bar (`emerald → sky → amber → orange → rose`). Clicking a bucket filters the register below.
3. **Extracted Invoice Register Table:**
   - Columns:
     - `Document & Page Count` (e.g., `APAC NonPO2.pdf` + `12 pages` mono sub-pill)
     - `Classification Badge`:
       - `PO Invoice`: `bg-indigo-50 text-indigo-700 border-indigo-200`
       - `Non-PO Invoice`: `bg-slate-100 text-slate-700 border-slate-200`
       - `Credit Note`: `bg-emerald-50 text-emerald-700 border-emerald-200`
       - `Debit Note`: `bg-amber-50 text-amber-700 border-amber-200`
     - `Vendor / Client & Invoice #` (`font-mono` ID)
     - `Currency Tag & Amount`: Crisp currency chip (`GBP`, `PHP`, `THB`, `USD`, `EUR`, `INR`) + tabular amount + muted INR equivalent
     - `OCR Confidence Pill`:
       - `>= 90%`: `bg-emerald-50 text-emerald-700` (`97% Verified`)
       - `75%–89%`: `bg-amber-50 text-amber-700` (`84% Review`)
       - `< 75%`: `bg-rose-50 text-rose-700` (`68% Low`)
     - `Reconciliation Match Status`: `Matched` (green dot + linked Bank UTR), `Partial` (amber), `Unmatched` (rose), `Credit Offset` (teal)
     - `Action`: `"Inspect Line Items"` button.
4. **Line-Item Inspection & OCR Split-View Drawer (`max-w-4xl` / `72vw` slide-over):**
   - **Left Pane (45%):** Document Viewer with Page Stepper (`Page 1 of 12`), zoom controls, and semi-transparent indigo OCR bounding-box highlights corresponding to whichever field is focused on the right!
   - **Right Pane (55%):**
     - Editable Header Metadata (`Doc Type`, `Invoice No`, `Issue Date`, `Due Date`, `PO Reference`, `Currency`, `Subtotal`, `Tax`, `Total`) with per-field confidence indicators.
     - **Extracted Line Items Table:** `Line #`, `Description`, `Qty`, `Unit Price`, `Tax %`, `Amount` (all inline editable + `+ Add Line Item`).
     - Footer Actions: `Flag for Review`, `Match to Bank Entry`, and **`Approve & Sync to Ledger`** (`bg-brand-500 text-white`).

---

### View 4: FX & Currency Prediction Studio (`/fx-studio`)

**Purpose:** Dedicated multi-currency treasury hub converting raw FX receivables/balances into actionable conversion timing intelligence.

1. **Row 1 — Multi-Currency Holdings Wallet + Exposure Donut (`grid-cols-1 xl:grid-cols-12 gap-5`):**
   - **Left 8 cols — Holdings Wallet Grid (`USD`, `EUR`, `GBP`, `THB`, `PHP`):**
     - Each currency card (`rounded-2xl bg-white border border-slate-200 p-4`) includes:
       - Header: Flag/ISO pill (`GBP`) + `Auto-linked: 2 Invoices` badge (`bg-indigo-50 text-indigo-700` — clickable to view linked OCR invoices!).
       - **Inline Editable Balance Input:** Clean tabular input (`font-mono text-xl font-bold`) so the CFO can adjust or simulate holdings (`£24,500.00`) with a quick `"Reset to Linked"` pill if manually overridden.
       - Footer: INR Equivalent (`≈ ₹26,48,450`) + unrealized 7d FX move (`+₹31,200`).
   - **Right 4 cols — Currency Exposure Donut (Corporate RM Hub style):**
     - Thick-ring donut (`innerRadius 62%`) showing Total FX Exposure in INR at center (`₹64.8L`) + right legend listing share `%` per currency.
2. **Row 2 — Live Spot Rates Grid (5-card horizontal strip):**
   - Pairs: `USD/INR`, `EUR/INR`, `GBP/INR`, `THB/INR`, `PHP/INR`.
   - Displays: Spot rate (`86.1420` in `font-mono tabular-nums`), `24h` & `7d` percentage delta badges, and a **60-Day Percentile Gauge**:
     - `6px` horizontal gradient track (`rose-200 → slate-200 → emerald-200`) with a crisp circular pin indicating current percentile (`82nd pct — Near 60d High`, favorable for exporter conversion to INR).
   - Clicking any currency card sets the **Active Studio Currency** for Rows 3–5.
3. **Row 3 — Next-Day (T+1) Prediction Card + 14-Day Forecast Chart (`grid-cols-1 xl:grid-cols-12 gap-5`):**
   - **Left 4 cols — T+1 Prediction Card (Deep Navy Hero Accent):**
     - `bg-gradient-to-br from-navy-900 to-navy-800 text-white rounded-2xl p-5`
     - Header: `T+1 Forecast • GBP/INR` + Confidence Pill (`84% Confidence`).
     - Predicted Rate: `₹108.42` + Direction Badge (`↑ Bullish +0.34%` in `bg-emerald-400/20 text-emerald-300`).
     - Predicted Range Bar: `₹107.95 — ₹108.88` (90% CI).
     - Explainable Drivers (2 crisp bullet chips): `"UK CPI surprise"` • `"Positive 5d EMA momentum"`.
   - **Right 8 cols — 14-Day Forecast Chart (Executive Analytics area style + Star Marker):**
     - Solid line for past 7 days (`slate-500`) transitioning at `Today` vertical divider to dashed Indigo forecast (`#4F46E5`) surrounded by a translucent `80%` confidence fan (`#4F46E5` at `12%` opacity).
     - **Optimal Day to Convert Marker:** Vertical callout line + glowing gold/indigo **Star Marker (`★`)** pinned on peak Day `+6` (`Day +6 • ₹109.25`), accompanied by an inline floating pill badge: **`Optimal Window: +₹42,800 expected gain vs. converting today`**.
4. **Row 4 — Best Time-of-Day / Market Session Timeline (`12 cols`):**
   - Visual `00:00 — 24:00 IST` horizontal track divided into color-coded liquidity bands:
     - `00:00–09:00 IST`: *Off-Peak / Asian Open* (Amber muted — Wide Spread `18–25 bps`, Thin Liquidity).
     - `09:00–17:00 IST`: **India Onshore Banking Hours** (Emerald/Indigo — Tightest INR Onshore Spread `4–7 bps`, RBI Fix `13:30 IST`).
     - `18:30–22:30 IST`: **London–NY Overlap** (Cobalt — Peak G10 Global Liquidity `USD/EUR/GBP`, Optimal Cross Execution).
     - `22:30–24:00 IST`: *Late NY* (Slate — Moderate).
   - Live `Current Time (IST)` vertical cursor + summary badge recommending the next optimal execution window.
5. **Row 5 — Conversion Strategy Simulator (`12 cols`):**
   - Amount selector (`Slider` + `Input`, defaulted to selected currency wallet balance).
   - **3 Side-by-Side Comparison Cards (`grid-cols-1 md:grid-cols-3 gap-4`):**
     1. **Convert 100% Today:** Instant settlement, `₹26,48,450` guaranteed proceeds, `0` rate risk, `Current Spread` cost.
     2. **Wait for Optimal Day (Day +6):** Projected `₹26,91,250` (`+₹42,800`), tagged `Higher Rate Variance`.
     3. **Smart 50/50 Tranche Split (Recommended Badge):** `border-2 border-brand-500 bg-brand-50/20` — 50% converted today + 50% limit order on Optimal Day → Blended `₹26,69,850` (`+₹21,400` upside with 50% hedged floor). Action button: **`Stage Execution Plan`**.

---

### View 5: Cash Flow & Working Capital (`/cash-flow`)

1. **Scenario Control Header:**
   - 3-way Segmented Scenario Control + Fine-Tune Slider:
     - **`Stress`** (`-20% Collections / +10d Delay`)
     - **`Base`** (`Expected Run-Rate`)
     - **`Optimistic`** (`+15% Collections / -5d DSO`)
   - Live delta readout: Adjusting scenario immediately re-renders the 30-Day & 90-Day Forecast Curve, Minimum Cash Date, and Runway KPI.
2. **30-Day Shortfall Alert Banner:**
   - Triggers dynamically whenever projected cash dips below safety threshold or `₹0`:
   - `bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center justify-between`
   - Displays exact shortfall date, projected gap (`-₹3,00,000 on Day 28`), and top 2 contributing outflows (e.g., `Supplier Invoice #402` + `GST Filing`).
3. **Credit / Overdraft (OD) Gap Calculator & Bank Referral Trigger (`grid-cols-1 xl:grid-cols-12 gap-5`):**
   - **Left 6 cols — OD Gap Calculator:** Displays Peak Funding Deficit (`₹3.0L`), Recommended 20% Safety Buffer (`₹3.6L`), Suggested Facility Type (`Overdraft Enhancement` / `Export Invoice Discounting`), and Estimated Monthly Carrying Cost (`at 10.5% p.a.`).
   - **Right 6 cols — Customer-Consented Bank Referral Card:**
     - Strictly follows governance guardrails (*"Insight & referral only; credit underwriting & sanction remain solely with the bank"*):
     - Shows exact **Minimized Data Payload Preview** (`30d Cash Projection`, `Verified AR Ageing`, `GST Turnover Tier`).
     - Explicit Checkbox: `"I consent to share this summarized working-capital brief with my Bank RM for facility review."`
     - Primary CTA (disabled until checked): **`Send Consented Brief to Bank RM`**.

---

### View 6: Bank RM Workspace & Agentic Governance (`/rm-portfolio`, `/governance`)

#### A. Bank RM Portfolio Workspace (Corporate RM Hub Aesthetic)
1. **Top 5-Column RM KPI Strip:** `Managed MSME Exposure` (Deep Navy Hero), `Active MSMEs (42)`, `Cross-Border FX Volume`, `Open Consented Leads (7)`, `Early-Warning Accounts (3)`.
2. **Portfolio Table:** Search + Industry/Health filter. Columns: `MSME Client`, `Primary Bank Balance`, `30d Cash Health` (`Healthy`/`Watch`/`Shortfall` dot), `FX Exposure`, `Engagement Score (0–100)`, `Opportunity Signal`, `Action` (`Open Brief`).
3. **Client Signals & Conversation Brief Drawer:**
   - Left/Feed: Signal items with `High` / `Medium` / `Low` severity badges + timestamp (`2h ago`).
   - Brief Panel: **AI Conversation Brief** containing `Why Call Now`, `3 Consented Key Metrics`, `Suggested Banking Product` (e.g., `OD Bridge ₹5L` or `FX Forward Cover`), and `Log RM Outreach` action.

#### B. Agentic Governance & Control Center (`/governance`)
1. **Agentic Pipeline Telemetry:**
   - 5 Agent Health Cards (`OCR Extractor`, `Bank Normalizer`, `Reconciliation Matcher`, `Cash Forecaster`, `FX Predictor`): shows Status (`Active`), Avg Latency (`420ms`), Confidence Calibration (`94.2%`), Model Version (`v2.4.1`), and Human-Review Queue count.
2. **Customer Consent Toggles (`MSME Controlled`):**
   - Clean toggle list (`Share Cash Forecast with Bank RM`, `Share AR/AP Ageing`, `Allow Working-Capital Referral Prompts`, `FX Hedging Alerts`) with `Purpose Limitation` badge and timestamp of last grant/revocation.
3. **Immutable Audit Log Table:**
   - High-density `JetBrains Mono` table: `Timestamp (IST)`, `Actor / Agent ID`, `Event Type`, `Target Resource`, `Consent Grant ID`, `Integrity Hash (SHA-256)` (`bg-emerald-50 text-emerald-700 Verified` pill) + **`Export Audit JSON/CSV`**.

---

### View 7: AI CFO Assistant (Slide-Over Drawer & `/assistant`)

- **Trigger:** Persistent Topbar pill **`Ask AI CFO`** (`⌘J`) opens a `440px` right slide-over drawer over any page, with an `"Expand to Full View"` icon button to open `/assistant`.
- **Context Pill Strip:** Shows live grounded sources (`48 Staged Bank Rows • 7 OCR Invoices • ₹48.6L Cash • Live FX`).
- **Quick Prompt Chips:** `"Explain Day 28 cash gap"`, `"Best day to convert GBP invoices?"`, `"Summarize unreconciled items"`.
- **Message Anatomy:**
  - User prompt: Soft right-aligned `bg-brand-50 text-slate-900 rounded-2xl rounded-br-sm px-4 py-2.5`.
  - AI CFO response: White card `border border-slate-200 rounded-2xl p-4` supporting inline tabular summary tables, clickable citation chips (`[Inv: APAC PO.pdf]`, `[Ledger #24]`) that deep-link to the exact drawer/row, and a muted **Explainability Footer**: `"Grounded in 312 verified ledger entries • Advisory only"`.

---

## 6. Reusable Component Library Specs (Tailwind CSS)

### 6.1 KPI Card Variants

```tsx
// 1. Deep Navy Hero KPI Card (Executive Analytics)
<div className="rounded-2xl bg-gradient-to-br from-[#0F172A] to-[#1E3A8A] p-5 text-white shadow-card">
  <div className="flex items-center justify-between">
    <span className="text-xs font-medium text-slate-300">Total Cash</span>
    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 border border-white/15">
      <Landmark className="h-4 w-4 text-white" />
    </span>
  </div>
  <div className="mt-3 text-[32px] font-bold leading-tight tracking-tight tabular-nums">
    ₹48,62,000
  </div>
  <div className="mt-3 flex items-center gap-2 text-xs">
    <span className="inline-flex items-center rounded-md bg-white/10 px-2 py-0.5 font-medium text-emerald-300 tabular-nums">
      ↑ +6.4%
    </span>
    <span className="text-slate-300">vs. last month</span>
  </div>
</div>

// 2. Action KPI Card (Accounting Cockpit)
<div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card hover:border-blue-300 transition">
  <div className="text-xs font-medium text-slate-500">
    Overdue Invoices <span className="text-slate-400 tabular-nums">(12)</span>
  </div>
  <div className="mt-2.5 flex items-baseline justify-between gap-3">
    <div className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
      <span className="mr-1 text-sm font-medium text-slate-400">INR</span>12,62,318.90
    </div>
    <button className="shrink-0 rounded-full bg-[#5B4CE2] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#4F46E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B4CE2] focus-visible:ring-offset-2 transition">
      Send Reminders
    </button>
  </div>
</div>
```

### 6.2 Status, Document, OCR & Severity Badges

Base pattern: `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border tabular-nums`

| Category | Label | Tailwind Classes |
| :--- | :--- | :--- |
| **Ledger Status** | `Reconciled` / `Completed` | `bg-emerald-50 text-emerald-700 border-emerald-200` |
| | `Partial` / `Possible Duplicate` | `bg-amber-50 text-amber-700 border-amber-200` |
| | `Unmatched` / `Overdue` | `bg-rose-50 text-rose-700 border-rose-200` |
| **Invoice Class** | `PO Invoice` | `bg-indigo-50 text-indigo-700 border-indigo-200` |
| | `Non-PO Invoice` | `bg-slate-100 text-slate-700 border-slate-200` |
| | `Credit Note` | `bg-teal-50 text-teal-700 border-teal-200` |
| | `Debit Note` | `bg-orange-50 text-orange-700 border-orange-200` |
| **OCR Confidence** | `90–100%` / `75–89%` / `<75%` | `emerald-50/700` / `amber-50/700` / `rose-50/700` |
| **RM Risk Signal** | `High` / `Medium` / `Low` | `rose-50/700` (or `emerald` if Opportunity) / `amber-50/700` / `sky-50/700` |
| **Extra CSV Field** | `RAW` / `CUSTOM` | `bg-indigo-100 text-indigo-700 text-[10px] font-semibold px-1.5 py-0.5 rounded` |

### 6.3 Horizontal Stacked Revenue/Expense Bar CSS (with Striped Surplus)

```css
/* Surplus / Net Profit Striped Segment */
.bg-striped-surplus {
  background-color: #84CC16;
  background-image: repeating-linear-gradient(
    -45deg,
    rgba(255, 255, 255, 0.25),
    rgba(255, 255, 255, 0.25) 6px,
    transparent 6px,
    transparent 12px
  );
}
```

### 6.4 Chart Specification Guide

| Chart | Library Type | Exact Visual Rules |
| :--- | :--- | :--- |
| **Cash Forecast (30d / 6m)** | Dual Smooth Area (`monotone`) | Primary stroke `#4F46E5` (`2px`), gradient fill `rgba(79,70,229,0.18 → 0)`. Secondary stroke `#334155` (`1.5px`). Horizontal gridlines `#F1F5F9`. Zero-line dashed `#F43F5E`. White tooltip card `rounded-xl shadow-tooltip border border-slate-200`. |
| **14-Day FX Forecast** | Line + Confidence Area + Reference Marker | Historical 7d solid `#64748B`, Forecast 14d dashed `#4F46E5`, 80% CI shaded band `#EEF2FF`. `ReferenceDot` + `ReferenceLine` at Optimal Day with custom gold/indigo `★` badge. |
| **Exposure Donut** | Thick-Ring Pie (`innerRadius="64%" outerRadius="90%"`) | `paddingAngle={2}`, `cornerRadius={4}`. Centered metric (`text-xl font-bold text-slate-900`) + muted sub-label (`Total Exposure`). |
| **Ageing & Market Sessions** | Horizontal Segmented Track | `h-3` or `h-7` rounded tracks with clean inline percentages and interactive hover/click filtering. |

### 6.5 Loading, Empty & Error States

- **Skeleton Loaders:** Match exact card geometry (`rounded-2xl bg-white border border-slate-200 p-5`) with `animate-pulse bg-slate-200/70 rounded` bars so layout shift (`CLS`) is `0`.
- **Empty States:** Centered illustration icon in soft `bg-indigo-50 text-brand-500 h-12 w-12 rounded-2xl`, concise headline, 1-line value prop, and direct primary + sample-data CTA (e.g., `"Upload Bank CSV/PDF"` + `"Load Sample Statement"`).
- **Error / Fallback States:** Never trap the user—display a bordered rose/amber inline banner with exact error reason and `"Retry"` or `"Edit Manually"` escape hatch.

---

## 7. Accessibility (WCAG 2.1 AA) & Implementation Checklist

1. **Color Contrast:** All body text (`#0F172A`, `#475569`) on `#FFFFFF` / `#F8FAFC` exceeds `7:1`; white text on `#081B4B` exceeds `14:1`; `#5B4CE2` white button text exceeds `5.2:1`. Use `-700` text tokens inside all `-50` pastel pills.
2. **Non-Color Indicators:** Always pair red/green financial states with explicit arrows (`↑` / `↓`), signs (`+` / `-`), or icons (`AlertTriangle`, `CheckCircle2`).
3. **Keyboard & Focus Management:**
   - Visible `focus-visible:ring-2 focus-visible:ring-[#5B4CE2] focus-visible:ring-offset-2` on every interactive button, toggle, and link.
   - Bank Staging Table supports `Arrow` / `Tab` / `Enter` / `Escape` for fast spreadsheet-grade inline editing.
   - Slide-over Drawers (`Invoice OCR Studio`, `AI CFO Assistant`, `RM Brief`) trap focus cleanly and dismiss on `Esc`.
4. **Frontend Build Checklist:**
   - [ ] Configure `Inter` + `JetBrains Mono` via `next/font/google` (or Fontsource) and enforce global `.tabular-nums` helper on all numeric wrappers.
   - [ ] Build `<AppShell />` with persistent `#081B4B` Sidebar, Topbar `ViewModeSwitcher`, and Global `⌘K` / `⌘J` triggers.
   - [ ] Implement `<BankStagingTable />` with horizontal sticky columns, dynamic extra-field column renderer, inline dirty tracking, and Duplicate-Override switch.
   - [ ] Implement `<InvoiceOcrDrawer />` with synchronized PDF bounding-box highlights + editable line-item table.
   - [ ] Implement `<FxPredictionStudio />` with editable invoice-linked wallet, 60d percentile gauge, 14d forecast fan chart with Optimal Star Marker, 24h IST session timeline, and 3-way Tranche Simulator.
   - [ ] Enforce Consent Gate UI on Bank Referrals and RM Mode route guards.
