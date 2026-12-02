# SME Digital CFO

Bank-integrated **MSME Financial Intelligence & Digital CFO** platform with **Bank RM Intelligence Workspace**, **Universal "Add Everything" Bank Statement Importer**, **Real Multi-Page Invoice OCR Studio**, **Live + ML FX Conversion Prediction Studio**, **30d/180d Cash-Flow Forecasting**, and **Local-First Ollama AI Governance**.

## Project Structure

- `docs/` — Software engineering specs:
  - `docs/ARCHITECTURE.md` (SQLite DDL, REST API contracts, OCR/FX/Forecast algorithms, RBAC matrix)
  - `docs/DESIGN_SYSTEM.md` (UI/UX tokens, layout architecture, chart & workbench specs)
  - `docs/TEST_PLAN.md` (Automated backend & E2E verification plan)
- `sample_data/client_invoices/` — Extracted real client invoices (`2030_1262031.pdf`, `APAC NONPO.pdf`, `APAC NonPO2.pdf`, `APAC PO.pdf`, `APAC PO2.pdf`, `CR NOTE 9481190362.pdf`, `CR NOTE B450366.pdf`)
- `backend/` — Python FastAPI + SQLite WAL + `pypdfium2` + `RapidOCR`/`pytesseract` + `scikit-learn` Ridge FX predictor + local Ollama (`qwen2.5:7b` / `gemma3:4b`)
- `frontend/` — React + TypeScript + Tailwind CSS + Recharts + Vite

## Quick Start

```bash
chmod +x start.sh
./start.sh
```

Or run services individually:

```bash
# Terminal 1: Backend API (default port 8010 to avoid conflicts on 8000)
cd backend
python3 -m uvicorn main:app --host 127.0.0.1 --port 8010

# Terminal 2: Frontend Dev Server
cd frontend
VITE_API_TARGET=http://127.0.0.1:8010 npm run dev
```

## Verification Tests

```bash
# Backend unit & integration tests (27 tests)
cd backend
python3 -m unittest discover -s tests -v

# Frontend type-check & production build
cd frontend
npx tsc --noEmit && npm run build
```
