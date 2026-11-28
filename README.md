# GeoHex (GeoInfraVision)

**GeoHex** is a 100% local, offline-capable full-stack web application for municipal infrastructure planning. It ingests drone survey imagery/videos or live drone feeds, stitches orthomosaics locally via WebODM (Docker), runs local AI detection (YOLO / Grounding DINO), calculates ward-level infrastructure gaps and budgets, flags drainage buffer encroachments, and supports Human-in-the-Loop (HITL) manual review backed by SQLite.

---

## Key Features

- **100% Local & Offline**: Runs entirely on `localhost` with zero external map tiles, cloud APIs, or internet dependencies.
- **Interactive Leaflet.js Map**: Displays a local drone orthomosaic (`ImageOverlay`) with toggleable layers for **Roads** (blue `LineString`s), **Buildings** (red `Polygon`s), **Citizen Complaints** (yellow circle markers), and **30m Drainage Buffer Zones**.
- **Ward Gap Analysis & Budget Estimation**: Click any ward on the map to compute `Roads per 1,000 people`, flag **UNDERSERVED** wards, estimate road construction budgets (`Gap km × ₹1.5 Cr/km`), and detect **Drainage Buffer Encroachment**.
- **Human-in-the-Loop (HITL) Review**: Draw rectangular building annotations on the map or click AI detections to **Accept / Reject**, logged with timestamps to local SQLite (`data/geohex.db`).
- **Drone Video & Live Feed Ingestion**: Upload `.mp4`/`.mov`/`.avi`/`.webm` drone videos to extract `.JPG` keyframes, or connect a live drone feed (USB/HDMI capture, local HTTP/MJPEG stream, or offline demo telemetry) and capture frames directly.
- **Export & Reporting**: Download ward gap reports as CSV (**Download DPR**) and export reviewed/annotated layers as `.geojson` (**Export GeoJSON**).

---

## Prerequisites

- **Node.js** 18+ (tested on v20.20.0) & **npm**
- **Python** 3.10+
- *(Optional for video frame extraction)* `ffmpeg` on PATH or `pip install opencv-python`
- *(Optional for live photogrammetry)* **Docker Desktop** with `opendronemap/odm`
- *(Optional for live GPU AI inference)* PyTorch, `ultralytics` (YOLO), `transformers` (Grounding DINO)

---

## Repository Setup & Running Locally

### 1. Clone the Repository
```bash
git clone https://github.com/rayanakarthikeyan/GeoInfraVision.git
cd GeoInfraVision
```

### 2. Generate Offline Demo Orthomosaic & GeoJSON Layers
```bash
python pipeline/generate_demo_data.py
```
This creates `data/orthomosaics/ward_orthomosaic.png`, `metadata.json`, and 5 pixel-aligned GeoJSON files in `data/geojson/`.

### 3. Build the Frontend (Bundles React, Leaflet, and Turf.js Locally)
```bash
cd frontend
npm install
npm run build
cd ..
```

### 4. Start the Local Backend & SQLite Server
```bash
cd backend
npm install
npm start
```

### 5. Open the Dashboard
Navigate to **http://localhost:4000** in Chrome or Edge.
- **Default offline password**: `geohex2026`

---

## Local Drone & AI Pipeline Usage

- **Upload Drone Video**: Open **Drone & AI Pipeline → Upload Video**, select a `.mp4`/`.mov` survey video, and extract overlapping `.JPG` keyframes into `data/drone_images/`.
- **Live Drone Connection**: Open **Drone & AI Pipeline → Live Drone Feed**, choose USB/HDMI Capture, Local Stream URL, or Offline Demo Telemetry, and capture keyframes directly into `data/drone_images/`.
- **WebODM Stitching (50+ `.JPG` images)**:
  ```bash
  python pipeline/odm_stitch.py
  ```
- **AI Object Detection (YOLO / Grounding DINO)**:
  ```bash
  python pipeline/ai_detect.py --model auto
  ```
