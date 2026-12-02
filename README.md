# SME Digital CFO

Bank-integrated **MSME Financial Intelligence & Digital CFO** platform with **Bank RM Intelligence Workspace**, **Universal "Add Everything" Bank Statement Importer**, **Real Multi-Page Invoice OCR Studio**, **Live + ML FX Conversion Prediction Studio**, **30d/180d Cash-Flow Forecasting**, and **Local-First Ollama AI Governance**.

## Project Structure

- `docs/` — Software engineering specs:
  - `docs/ARCHITECTURE.md` (SQLite DDL, REST API contracts, OCR/FX/Forecast algorithms, RBAC matrix)
  - `docs/DESIGN_SYSTEM.md` (UI/UX tokens, layout architecture, chart & workbench specs)
  - `docs/TEST_PLAN.md` (Automated backend & E2E verification plan)
- `backend/` — Python FastAPI + SQLite WAL + `pypdfium2` + `RapidOCR`/`pytesseract` + `scikit-learn` Ridge FX predictor + local Ollama (`qwen2.5:7b` / `gemma3:4b`)
- `frontend/` — React + TypeScript + Tailwind CSS + Recharts + Vite

## Quick Start

```bash
chmod +x start.sh
./start.sh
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
<img width="1360" height="648" alt="image" src="https://github.com/user-attachments/assets/649e6c4a-f245-485e-98ae-4d61cb4f9e32" />
<img width="1359" height="652" alt="image" src="https://github.com/user-attachments/assets/7bbb715f-503a-45c0-aaf9-ed0e1b465135" />
<img width="1359" height="646" alt="image" src="https://github.com/user-attachments/assets/01ab1c69-0af9-4ae2-a02a-0bcc4a9c4be9" />
<img width="1361" height="654" alt="image" src="https://github.com/user-attachments/assets/53d65a27-0999-49c5-a85a-ccca387f762f" />
<img width="1359" height="651" alt="image" src="https://github.com/user-attachments/assets/cc401d33-ca3b-45b8-b755-a34d2c24b0c3" />
<img width="1363" height="654" alt="image" src="https://github.com/user-attachments/assets/ed5ea3f9-dbc3-4c5b-8fec-b2643f414433" />
<img width="1363" height="654" alt="image" src="https://github.com/user-attachments/assets/ef4a4463-17c7-463c-954b-9fcea27b6a20" />
