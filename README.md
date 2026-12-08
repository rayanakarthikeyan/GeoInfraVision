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
.\.venv\Scripts\python.exe -m pip install opencv-python-headless numpy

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

During frontend development, keep the backend running and use `npm.cmd --prefix frontend run dev` in a second terminal. Open the address Vite prints, normally [http://127.0.0.1:5173](http://127.0.0.1:5173). Rebuild the frontend after changes to serve the new version on port 4000.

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

As Super Admin, open the submitted survey and select **AERIS & reports**. Review the evidence and accept or reject each pending finding with verification notes. **Approve survey** makes the imagery, accepted findings, and CSV report available to Municipal Viewers. **Request changes** sends the survey back to the operator with your notes.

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

# Local model inference requires an installed YOLO or Grounding DINO setup.
.\.venv\Scripts\python.exe pipeline/ai_detect.py --model auto
```
