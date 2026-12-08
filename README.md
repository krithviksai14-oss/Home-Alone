# Home Alone — AI-Powered Smart Home Security System

Full-stack smart home surveillance application built with **React + Vite**, **Flask**, **TensorFlow.js / Face-API (browser AI)**, optional local **YOLOv8 + OpenCV**, **MongoDB**, and **Vercel Blob**.

## Architecture (`vercel.json` Services)

- **`frontend/`**: React 19 + Vite dashboard with:
  - Live Browser AI Camera (`getUserMedia` + COCO-SSD person detection + 128-D face recognition)
  - Analyze Test Photo mode (upload any image to test person & face classification)
  - Family member registration (file upload or webcam snap) with automatic 128-D face descriptor extraction, thumbnails, edit, re-index, and delete
  - Security Event History with filtering, search, snapshot lightbox modal, and audio + browser notifications
  - Configurable AI recognition threshold, cooldown, and alert settings
- **`backend/`**: Flask REST API (`/api/*`) supporting:
  - **MongoDB** (`MONGO_URI`) when configured and reachable
  - **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`) for persistent photos, visitor snapshots, and cloud fallback storage
  - **Local JSON + local uploads** fallback for zero-config local development
  - Optional local OpenCV + YOLOv8 webcam stream (`/api/camera/stream`) when running locally with `requirements-local.txt`

## Local Development

### Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
# Optional for local physical webcam + YOLOv8 stream:
# pip install -r requirements-local.txt
Copy-Item .env.example .env
python run.py
```

### Frontend
```powershell
cd frontend
npm install
npm run dev
```
The Vite dev server proxies `/api/*` requests to `http://127.0.0.1:5000`.

## Deployment

Configured via `vercel.json` using Vercel Services (`frontend` + `backend`). Set `MONGO_URI` in Vercel Environment Variables if using MongoDB Atlas; otherwise the connected Vercel Blob store handles photo, snapshot, and JSON persistence automatically.
