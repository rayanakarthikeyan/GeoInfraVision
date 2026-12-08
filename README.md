# GeoInfraVision (GeoHex)

GeoInfraVision is an offline survey workspace for municipal infrastructure teams. It connects project assignments, IZI Mini media uploads, evidence review, and municipal reports. The backend stores survey records in SQLite and serves the dashboard and map from the same machine.

The project overview covers the problem statement, survey workflow, and how the app supports municipal decisions. [Project overview](docs/PROJECT_OVERVIEW.md)

The IASF handover traces IUCEE Theme 5 expectations to the prototype, documents the technical implementation, and gives the team a demo runbook and field validation plan. [IASF technical implementation and handover](docs/IASF_TECHNICAL_HANDOVER.md)

## Local setup on Windows

Install Git, Node.js with npm, and Python 3.10 or newer. The build has been verified with Node 20.20.0. The first install needs access to the npm and Python package registries. Once installed, the survey workflow runs on localhost.

From PowerShell, clone the repo and run these commands from its root.

```powershell
git clone https://github.com/rayanakarthikeyan/GeoInfraVision.git
Set-Location GeoInfraVision

python -m venv .venv
.\.venv\Scripts\python.exe -m pip install opencv-python numpy reportlab

npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
npm.cmd --prefix backend start
```

Open [GeoInfraVision](http://127.0.0.1:4000) in Chrome or Edge. The backend starts on port 4000 and creates the local database on first run. Leave the username empty for the initial administrator sign-in and enter `geohex2026`. Set a new local administrator password under **Accounts**. Named accounts sign in with their username and password.

To check the server from a second PowerShell window, run the following command. A healthy server returns `status: ok`.

```powershell
Invoke-RestMethod http://127.0.0.1:4000/api/health
```

During frontend development, keep the backend running and use `npm.cmd --prefix frontend run dev` in a second terminal. Open the address Vite prints, normally [http://127.0.0.1:5173](http://127.0.0.1:5173).

### Update an existing checkout

Stop the local backend, pull `main`, then reinstall and rebuild before restarting. The server on port 4000 serves the built frontend from `frontend/dist`.

```powershell
git pull --ff-only origin main
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
```

For a review session, start the prepared demo below. Use `npm.cmd --prefix backend start` for an existing local database with your regular environment settings.

## Demo accounts

After installing the backend dependencies, run this command from the repository root to seed the three accounts in your local SQLite database. You can run it again to check which accounts are already seeded.

```powershell
npm.cmd --prefix backend run seed:demo
```

| Role | Username | Password |
| --- | --- | --- |
| Super Admin | `demo-admin` | `geohex-demo-admin` |
| Drone Survey Operator | `demo-operator` | `geohex-demo-operator` |
| Municipal Viewer | `demo-viewer` | `geohex-demo-viewer` |

Use these shared credentials for local demos. Select **Sign out** before switching roles. Assign a project to `demo-operator` to populate its dashboard, then approve a survey to make the project visible to `demo-viewer`.

### Run the prepared prototype demo

From the repository root, use a separate local database and port for the demonstration.

```powershell
$env:GEOHEX_DATA_DIR = Join-Path (Get-Location).Path 'data\prototype\demo-runtime'
$env:PORT = '4170'
npm.cmd --prefix backend run seed:demo -- --survey --maintenance
npm.cmd --prefix frontend run build
npm.cmd --prefix backend start
```

Open [the prototype demo](http://127.0.0.1:4170). To try budget recommendations, sign in as `demo-admin`, then open **Maintenance → Budget**. Select **Demo West Ward**, enter **2000**, and select **Preview repair plan**. The simulated ₹1,300 streetlight repair is recommended, ₹700 remains, and the ₹1,050 clean-up is deferred. The maintenance and citizen reporting screens support English, Telugu, and Hindi.

To try the approved road survey reports, sign in as `demo-viewer` and open **Demo · Sample locality road survey**.

1. In **Imagery & GIS**, switch between the two survey dates to see the sample road plans and mapped findings.
2. In **History & requests**, compare the approved surveys. The simulated deficient share drops from 40% to 12% over the same 1,000 m of assessed road. In both visits, 200 m remains unassessed.
3. In **AERIS & reports**, download the A4 PDF or CSV for the selected approved visit.

The prepared road survey uses simulated maps and measurements. Sign in as `demo-admin` and open **Video analyzer → Municipal Insights & Recommendations** to see illustrative follow-up suggestions from the bundled panorama without a local MP4. The original drone recordings are local. Import them with **Upload Video** on the other machine. The exact two reviewed source files retain their reviewed frontage overlays and timestamped notes after upload. Select either recording from the **Drone clip** menu. Visit-specific uploads use **Screen video** from a draft survey. YOLO requires the checkpoints and packages described below.

PDF export uses the survey Python environment by default. Set `GEOHEX_REPORT_PYTHON` to an interpreter with ReportLab and Pillow if PDF generation uses a separate Python installation.

### Municipal maintenance and video enhancement

Sign in with a named administrator or operator account and open **Maintenance**. An operator can process a video with an optional CSV GPS log using columns `time_sec,latitude,longitude`. Aircraft GPS annotates sampled frames. Locate issues on the ground separately. Exported packets contain compressed, privacy-masked keyframes and candidate metadata. Import a packet through **Transfer a masked packet**. The browser keeps queued imports locally and retries when the receiving service is reachable.

For an offline command-line packet on an operator laptop:

```powershell
.\.venv\Scripts\python.exe pipeline/maintenance_media.py edge 'flight.mp4' --gps 'flight-gps.csv' --output 'flight-packet.json'
```

The named officer account can import ward GeoJSON and enter rates with a unit and reference, verify issues, preview and approve a repair budget, and download work orders after a before photo is attached. Verified-location reports of the same type within 2 m merge into one ticket. Verified tickets can be linked to citizen reports within 10 m. A before/after photo pair and officer confirmation are required to mark a repair **Verified fixed**. The logged-out sign-in page links to the citizen report form.

In **Video analyzer**, choose a clip and select **Enhance and analyze**. The service writes a separate muted review copy at source dimensions and runs frame analysis on that copy. Switch between **Original** and **Enhanced** at the same point in the clip. In `models/`, `superres_epoch100-44c6958e.pth` enables neural detail processing on analysis frames with PyTorch. The enhancer verifies the model checksum and otherwise uses adaptive OpenCV restoration when the model or PyTorch is unavailable. The source video is retained. [Pretrained PyTorch super-resolution weights](https://s3.amazonaws.com/pytorch/test_data/export/superres_epoch100-44c6958e.pth)

For an empty demo database, `npm.cmd --prefix backend run seed:demo -- --maintenance` loads the simulated wards, rates, tickets, and evidence. The seed detects existing maintenance records. To replay the prepared case after approving its tickets, use a fresh directory named `demo-runtime` under a different parent. For your own data, import official ward boundaries and rates, assign the issue a verified ground location, and record a measured quantity with a matching rate unit. Enable defect screening with a locally validated `models/municipal_defects.pt` checkpoint. Photo downloads for work orders use a coarse, whole-frame mask. Before/after verification is an officer decision.

## Survey workflow

### 1. Set up the project as Super Admin

1. Use the seeded operator and viewer accounts for a demo, or create named accounts under **Accounts**.
2. In **Projects**, select **New project**. Enter a location and a brief that says what the operator should capture, then assign the operator.
3. If the area boundary is available, upload a WGS84 GeoJSON Polygon or MultiPolygon using longitude, latitude coordinate order. For a rectangular survey area, enter the four edges in decimal degrees. Saving the project creates its first draft survey.

### 2. Log the flight and import IZI Mini media

1. Sign in as the assigned operator and open the project. Use **Flight planning** to record the planned and capture dates, aircraft, pre-flight checks, and any flight log reference. Save the flight details.
2. After flying with the drone's controller and app, select original files from the microSD card's DCIM folder or from a local copy. In **Imagery & GIS**, import JPEG or PNG photos and MP4 or MOV videos. Images can be up to 60 MB each and videos up to 1 GB each.
3. Check the import results and preview the files. The app checks decoding, dimensions, duplicates, JPEG GPS metadata, and basic image sharpness. GPS pins mark camera positions when the original JPEGs contain coordinates. The **Capture points in boundary** count measures how many recorded camera positions fall inside the project area.
4. If a prepared orthomosaic is available, choose **Import a prepared orthomosaic**. Upload a north-up EPSG:3857 JPEG or PNG and enter its geographic edges in WGS84 decimal degrees. For a video, **Screen video** runs optional local processing and generates a pixel-based preview and candidate findings.
5. In **AERIS & reports**, use **Record a finding** to add an infrastructure observation and link its evidence. For a measured road assessment, enter the assessed and deficient road lengths and the measurement source under **Flight planning**. The known total network length is optional and lets the report show how much remains unassessed.
6. From **Flight planning**, choose **Submit saved survey for review**. Submission requires a saved capture date and uploaded evidence.

### 3. Verify and publish the survey

As Super Admin, open the submitted survey and select **AERIS & reports**. Review the evidence and accept or reject each pending finding with verification notes. **Approve survey** makes the imagery, accepted findings, and PDF and CSV reports available to Municipal Viewers. **Request changes** sends the survey back to the operator with your notes.

### 4. View results and schedule a follow-up

1. As Municipal Viewer, open a published project. Use **Imagery & GIS** to inspect the evidence and **AERIS & reports** to see accepted findings and download the report.
2. Use **Road comparison** for the latest approved road assessments across projects. Each percentage uses deficient length divided by assessed length, with the measurement source shown alongside.
3. To request another visit, open **History & requests** and send a reason. A Super Admin can schedule the request once the open survey is approved. With two approved visits, **Compare approved surveys** lets you review baseline and follow-up measurements side by side.

## Local records and optional tools

Survey records live in `data/geohex.db` and imported originals and screening previews in `data/surveys/`. Stop the backend before copying both locations for a backup.

Super Admins can open **Video analyzer** for the shared video, panorama, and detection-review tools. The repository includes a sample panorama. **Upload Video** loads a local recording, and **Live Drone Feed** supports a compatible USB video capture device or local stream. The optional processing commands below use the shared analyzer data.

```powershell
# OpenDroneMap stitching requires Docker and the opendronemap/odm image.
.\.venv\Scripts\python.exe pipeline/odm_stitch.py
```

### Local YOLOv8 road and building detection

Install the detector and download the two checkpoints once from the repository root.

```powershell
.\.venv\Scripts\python.exe -m pip install -r pipeline/requirements-yolo.txt
.\.venv\Scripts\python.exe pipeline/download_yolo_weights.py
```

The default pair uses a road-surface YOLOv8n model trained on road images and a building YOLOv8n model trained on satellite imagery. Both make segmentation predictions. Review the outlines when the camera angle or surface differs from the training imagery. [Road model](https://github.com/martinkenas/Road-Segmentation-for-type-wetness-and-roughness) · [Building model](https://huggingface.co/keremberke/yolov8n-building-segmentation)

As Super Admin, open **Video analyzer → Stitch & Detect → Detect Roads & Buildings (YOLOv8)**. Run it again when you prepare a new scene. The command below runs the same detector on the image selected by `data/orthomosaics/metadata.json`.

```powershell
.\.venv\Scripts\python.exe pipeline/ai_detect.py --json-status
```

Inference runs locally on the CPU by default. The map and reviewed GeoJSON export use the new road-surface and building polygons for that image, including an empty layer when the model finds nothing. The detector accepts pixel panoramas and north-up Web Mercator images with bounds recorded in WGS84 degrees. Panorama shapes show approximate locations in image coordinates.

To use a custom YOLOv8 segmentation model trained on both classes, save it as `models/yolov8_infra.pt` with classes named `road` and `building`. It takes precedence over the two downloaded checkpoints.
