# GeoInfraVision technical implementation and handover

**KG Reddy College of Engineering and Technology**

**IUCEE Annual Student Forum project reference · 8 December 2026**

**Prototype scope** · Offline drone evidence review and road-condition assessment for one locality

This guide describes the prepared prototype workspace. The demo seeder, demo maps, and PDF renderer must be present in the prototype checkout used for the walkthrough. See [Maintainer handover](#8-maintainer-handover) for the source and assets to transfer.

## 1. Project brief and IUCEE alignment

Municipal staff need to know which road sections were inspected, which defects were verified, and whether conditions changed after repairs. Drone footage, measurement sheets, and review notes are often stored separately. GeoInfraVision brings them into one survey record so a reviewer can trace each accepted finding to its evidence and a municipal viewer can interpret the reported result. The first use case is a ward or campus works team comparing two visits to the same road segments.

The closest fit is **Theme 5, AI-enabled Geographic Information System**, in the IUCEE Student Project Competition announcement for IASF 2027. The theme calls for satellite and drone geographic inputs, identification of civic infrastructure, population-normalized benchmarks, validation using city-level National Sample Survey (NSS) reports, a usable municipal interface, and extensibility to other amenities. [IUCEE competition announcement, Annexure 1](https://iucee.org/wp-content/uploads/2026/03/IUCEE-Student-Chapter-Competition-2026.pdf#page=4)

| Theme 5 expectation | What the prototype demonstrates | Evidence needed to complete the requirement |
| --- | --- | --- |
| Satellite and drone geographic inputs | IZI Mini file import, a WGS84 project boundary, JPEG capture points, and a prepared image overlay. The sample video analyzer works in image coordinates. | Import licensed satellite data with source, date, resolution, and CRS. Validate a real georeferenced drone orthomosaic against independent checkpoints. |
| Identify important civic infrastructure | Road and building candidates from OpenCV and optional YOLOv8, plus manual evidence-linked findings. | Evaluate candidates on labeled local imagery. Join verified municipal registers for schools, hospitals, utilities, and other infrastructure whose service or function cannot be established from imagery. |
| Population-normalized city benchmarks | A measured road-deficiency percentage based on assessed length. | Obtain a population denominator that matches the service area and period. Compute facility or service benchmarks with source, unit, and coverage recorded. |
| Validate against city-level NSS reports | The prototype can record a measurement source. Statistical validation against NSS is pending. | Select a published NSS measure whose geographic level, year, population group, and definition match the proposed benchmark. Record unavailable or incompatible comparisons explicitly and use municipal records or field measurements for the relevant local indicators. |
| Usable by municipal employees | A municipal viewer can inspect published maps, review accepted findings, export reports, and request a revisit. | Run task-based usability sessions with municipal staff and record completion, time, and interpretation errors. |
| Add new amenities | Manual findings use a shared category, evidence, location, and review structure. The current category list is defined in code. | Add a configurable category registry and define the required evidence, detection method, and acceptance rules for each new amenity. |

The project aligns with **SDG 11** through safer local infrastructure and **SDG 9** through infrastructure monitoring. More targeted inspections and fewer duplicate site visits are intended benefits. A field pilot should measure them against the current workflow. [UN Goal 11](https://sdgs.un.org/goals/goal11) · [UN Goal 9](https://sdgs.un.org/goals/goal9)

## 2. Engineering approach

| Approach considered | Where it helps | Trade-off |
| --- | --- | --- |
| Field survey and paper or spreadsheet records | Direct condition assessment and independently measured lengths | Staff must manually connect measurements, photos, and follow-up visits. Use it as the field reference and baseline for evaluation. |
| AI-only analysis of aerial imagery | Rapidly screens footage and suggests areas for inspection | Camera angle, shadow, occlusion, and training data affect detections. Metric results also depend on georeferencing and coverage. |
| Evidence-linked survey with AI assistance | Keeps field measurements, imagery, review decisions, reports, and re-surveys together | Requires a reviewer and a documented measurement source. It can still run when the AI model or drone GPS metadata is unavailable. |

The prototype implements the third approach. The operator captures and submits evidence, a Super Admin reviews it, and the Municipal Viewer sees published results. OpenCV and YOLO help find candidates. Road-condition statistics come from measured lengths recorded with a source.

| User | Main requirement | Prototype acceptance check |
| --- | --- | --- |
| Survey operator | Capture evidence offline and keep it attached to the correct visit | Upload a photo or clip, view its metadata or warnings, link evidence to a finding, and submit the visit. |
| Survey reviewer | Trace findings and control publication | Verify or reject each pending finding with notes, then approve the visit or return it for corrections. |
| Municipal employee | Understand the result and follow up | Open an approved visit, identify assessed and unassessed lengths, compare with a later visit, and export the report. |
| Student handover team | Reproduce the demo on a second laptop | Install from the lockfiles, seed the two visits, and show the survey map, comparison, PDF, and available clip analysis. |

## 3. System architecture

```mermaid
flowchart LR
    Drone["IZI Mini originals or prepared imagery"] --> Survey["React survey workspace"]
    Survey --> API["Express survey API on localhost"]
    API --> DB["SQLite projects, visits and review records"]
    API --> Files["Protected survey originals and job previews"]
    API --> Media["Python and OpenCV media validation and screening"]
    Media --> API
    API --> Export["Approved CSV or A4 PDF"]
    Clip["Recorded clip or supported local video source"] --> Analyzer["Admin video analyzer"]
    Analyzer --> CV["OpenCV timeline and panorama"]
    CV --> YOLO["Optional YOLOv8 segmentation"]
    YOLO --> Review["Panorama overlay review and GeoJSON export"]
```

| Layer | Implementation and entry points |
| --- | --- |
| Browser | React and Vite provide sign-in and the two workspaces. Leaflet displays boundaries, imagery, and findings. See [App.jsx](../frontend/src/App.jsx), [SurveyWorkspace.jsx](../frontend/src/components/SurveyWorkspace.jsx), [SurveyImagery.jsx](../frontend/src/components/SurveyImagery.jsx), and [SurveyReview.jsx](../frontend/src/components/SurveyReview.jsx). |
| API and storage | Node.js and Express handle authentication, uploads, reports, and Python subprocesses. `better-sqlite3` stores the database in WAL mode with foreign keys enabled. See [server.js](../backend/server.js), [db.js](../backend/db.js), [survey-data.js](../backend/survey-data.js), and [survey-routes.js](../backend/survey-routes.js). |
| Media inspection | OpenCV and NumPy inspect originals and generate visit-specific previews. See [survey_media.py](../pipeline/survey_media.py). |
| Video analyzer | Video ingest extracts JPEG keyframes. The analyzer produces timestamped frame results and a panorama or keyframe composite. See [video_ingest.py](../pipeline/video_ingest.py), [video_analyze.py](../pipeline/video_analyze.py), and [LiveVideoPlayer.jsx](../frontend/src/components/LiveVideoPlayer.jsx). |
| Optional model and photogrammetry | CPU-based YOLOv8 segmentation creates road and building polygons. OpenDroneMap in Docker is a separate path for reconstructing a GeoTIFF from suitable overlapping photographs. See [ai_detect.py](../pipeline/ai_detect.py) and [odm_stitch.py](../pipeline/odm_stitch.py). |
| Reports | The survey API writes CSV and sends approved visit data to ReportLab for an A4 PDF through `pipeline/survey_report.py` in the prototype workspace. |
| Demo setup | The seeder creates three demo accounts and, with `--survey`, two approved visits. The prototype's `backend/demo/` maps are simulated fixtures. See [seed-demo.js](../backend/seed-demo.js) and the prototype's `backend/seed-demo-survey.js`. |

### 3.1 Roles, data, and workflow

- **Super Admin** manages accounts and assignments, verifies findings, approves or returns submitted visits, and schedules re-surveys. The shared Video analyzer is admin-only.
- **Drone Survey Operator** can edit assigned draft or returned visits, add evidence and observations, record measurements, and submit.
- **Municipal Viewer** sees approved visits and accepted findings. Viewers can download approved reports and request a revisit to a published project.

A project has one boundary and an assigned operator. A project can have multiple visits, with at most one open visit. A visit stores the plan, capture date, measurements, and review outcome. Media records store the original filename, storage filename, size, SHA-256, and metadata. A finding can link to one of the visit's media records and can have coordinates, notes, source, and a review decision. Screening jobs, re-survey requests, and activity entries are stored alongside the visit or project.

A visit goes from **Draft** to **Awaiting verification** after a capture date and some evidence are saved. The admin can return it for changes or approve it after all findings are reviewed. The normal edit routes prevent edits after approval. A follow-up creates another visit with its own media and measurements. The approved report is generated on demand from approved records.

### 3.2 Main API entry points

| Action | Endpoint |
| --- | --- |
| Check service and sign in | `GET /api/health` and `POST /api/auth/login` |
| List or create surveys and view a project | `GET/POST /api/surveys/projects` and `GET /api/surveys/projects/:projectId` |
| Read a visit and save its plan or measurements | `GET/PATCH /api/surveys/visits/:visitId` |
| Upload original evidence and start screening | `POST /api/surveys/visits/:visitId/media/:kind` and `POST /api/surveys/visits/:visitId/jobs` |
| Record and review findings | `POST /api/surveys/visits/:visitId/findings` and `POST /api/surveys/visits/:visitId/findings/:findingId/review` |
| Submit and decide a visit | `POST /api/surveys/visits/:visitId/submit` and `POST /api/surveys/visits/:visitId/review` |
| Request and schedule a revisit | `POST /api/surveys/projects/:projectId/requests` and `POST /api/surveys/projects/:projectId/visits` |
| Download an approved report | `GET /api/surveys/visits/:visitId/report.csv` or `report.pdf` |
| Load the admin scene and timeline | `GET /api/orthomosaic` and `GET /api/video/timeline` |
| Upload in the admin analyzer or run a model | `POST /api/drone/upload-video` and `POST /api/pipeline/run` with step `detect` for YOLOv8 |

The backend binds to `127.0.0.1`. Named account passwords use salted scrypt hashes. The API checks roles and project ownership on the server. Sign-in issues a bearer token for API operations and an HTTP-only session cookie for authenticated browser reads such as media playback and report downloads.

## 4. Media, GIS, and detection methods

### Survey evidence

Transfer originals from the IZI Mini microSD card. The survey import accepts JPEG or PNG images up to 60 MB and MP4 or MOV videos up to 1 GB. It checks the file header and decoding, uses a SHA-256 check for duplicate files of the same media kind within the visit, and assigns a unique storage filename. Image inspection reads JPEG EXIF where present and can flag low resolution, limited sharpness, or missing GPS. Original filenames and warnings remain visible in the visit.

The optional **Screen video** action starts a visit-specific OpenCV job. It extracts keyframes, assembles a pixel preview, and adds pending road or building observations when the heuristic finds candidates. The visit shows running, completed, or failed status. An interrupted running job is marked failed on server restart and can be retried.

### Shared admin clip analysis

**Clip analysis** plays a recording with an overlay and a side panel driven by the nearest sampled timestamp. OpenCV uses image features such as edges, contours, texture, and color for candidate buildings, road surface and possible damage, visible wires, vegetation, and water. Frame counts and percentage estimates describe the visible image. A candidate can recur in consecutive frames, and a cable-like line gives no evidence that a public utility works.

**Stitched Panorama** displays the image assembled from keyframes or a composite if stitching fails. The optional YOLOv8 models segment road surfaces and building outlines on the active scene. The default downloadable checkpoints were trained on different imagery domains, so inspect outputs from oblique drone footage separately from overhead images. The backend checks the image and metadata fingerprints against the saved detection file before using its layers. Review or export the polygons from the admin analyzer. Record a visit finding separately if that observation is relevant to the approved survey.

### Coordinates and measurement

| Evidence type | Supported interpretation |
| --- | --- |
| WGS84 GeoJSON project boundary | Project area definition with longitude, latitude coordinate order. |
| JPEG EXIF capture point | Position recorded by the camera. In-boundary capture points count recorded positions, while coverage needs image footprints or an aligned mosaic. |
| Ungeoreferenced video or pixel panorama | Visual screening, manual review, and image-space outlines. Distance, area, and parcel measurements require georeferenced evidence. |
| Prepared north-up Web Mercator image | The survey accepts a JPEG or PNG prepared in EPSG:3857 with geographic bounds entered in WGS84 degrees. Check its alignment before field use. |
| OpenDroneMap GeoTIFF | Optional output for suitable overlapping images. Check the CRS and independent control points, then prepare the supported image and bounds for import. Use a suitable local projected CRS for field measurements. [OpenDroneMap mapping accuracy guidance](https://docs.opendronemap.org/map-accuracy/) |

## 5. Indicators and report interpretation

Enter the assessed road length, deficient length, and a measurement source. If known, also enter the total network length. The backend requires a positive assessed length, a deficient length between zero and the assessed length, and any supplied network length to be at least the assessed length.

- **Deficient share (%)** = 100 × deficient length ÷ assessed length.
- **Unassessed length (m)** = known network length − assessed length. A missing network total leaves this value unavailable.
- **Change (percentage points)** = follow-up deficient share − baseline deficient share. The app compares recorded visit totals. The reviewer must confirm that the visits cover the same road segments and use the same assessment criteria.

| Simulated example | Baseline | Follow-up |
| --- | ---: | ---: |
| Known road network | 1,200 m | 1,200 m |
| Assessed road | 1,000 m | 1,000 m |
| Deficient road | 400 m | 120 m |
| Unassessed road | 200 m | 200 m |
| Deficient share | 40% | 12% |

The fixture demonstrates a reduction of 28 percentage points over the same assessed distance. Its locations, map overlays, measurements, and findings are illustrative.

Approved reports list the visit, evidence, review outcome, and measurement source. CSV includes the media register and file checksums. PDF includes an evidence preview when a supported linked photo or prepared overlay is available. Pending and rejected findings stay out of approved exports. A future per-capita indicator would use **verified facility count ÷ matched population × 10,000**, with the population source, year, and boundaries stored alongside the result.

## 6. Reproduce and present the demo

Follow the [Windows installation instructions](../README.md#local-setup-on-windows). Use Node.js 20.20.0 to match the verified build. The Python environment needs OpenCV, NumPy, and ReportLab with Pillow for the full walkthrough. For a fresh laptop, install the optional YOLO dependencies and weights before an offline demonstration. Use an approved local recording on the presentation laptop, since original MP4s and model weights are local assets.

Run from the repository root in PowerShell.

```powershell
$env:GEOHEX_DATA_DIR = Join-Path (Get-Location).Path 'data\prototype\demo-runtime'
$env:PORT = '4170'
npm.cmd --prefix backend run seed:demo -- --survey --maintenance
npm.cmd --prefix frontend run build
npm.cmd --prefix backend start
```

Open [the local prototype](http://127.0.0.1:4170). Follow the [demo account table](../README.md#demo-accounts) and sign out between roles. If port 4170 is already serving the demo, reuse that instance. Use a separate browser profile when working with another GeoInfraVision server on the same host because browser cookies are shared across ports.

| Presentation step | What to show |
| --- | --- |
| **Problem and users** | Explain how verified maintenance evidence helps a municipal officer decide what to inspect or revisit. |
| **Admin clip** | Sign in as `demo-admin`. Open **Video analyzer** and upload either local original clip. Play or scrub the video in **Clip analysis**. Show the **Frame analysis** and **Municipal Insights & Recommendations** panels. Switch to **Stitched Panorama** to show the image-space overlay and review controls. |
| **Budget recommendations** | Open **Maintenance → Budget** as `demo-admin`. Select **Demo West Ward** and preview ₹2,000. The streetlight repair costs ₹1,300, ₹700 remains, and the ₹1,050 clean-up is deferred. Switch the interface to Telugu or Hindi to review the same plan. |
| **Approved survey map** | Sign in as `demo-viewer`. Open **Demo · Sample locality road survey → Imagery & GIS**. Point out the boundary, simulated road plan, and accepted finding. |
| **Baseline and follow-up** | Open **History & requests**. Show the two approved visits, the change from 40% to 12%, and the unchanged sample denominator of 1,000 m. |
| **Evidence and export** | Open **AERIS & reports** and download the PDF or CSV. Explain that validation on field-measured segments is the next milestone. |

The local demo clip was verified at **21.6 seconds with 33 analyzed samples and 24 extracted keyframes**. The clip demonstrates visual screening. The road comparison uses simulated field measurements. The prototype falls back to the bundled panorama on a checkout without the sample MP4.

## 7. Verification record, failure modes, and field pilot

IUCEE's published project report describes milestone reviews supported by user requirements, verification records, and failure analysis. The checklist below applies those practices to this prototype. [IUCEE student project competition report](https://iucee.org/wp-content/uploads/2026/02/IUCEE-Student-Chapter-Competition-2026.pdf)

| Check | Prototype evidence |
| --- | --- |
| Frontend production build and service | Vite build passed and `GET /api/health` returned `status: ok`. |
| Sample survey lifecycle | Isolated API smoke test passed assignment, upload, duplicate rejection, findings review, approval, viewer CSV download, and follow-up scheduling. |
| Prepared demo browser walkthrough | Viewer sign-in, map overlay, approved before-and-after comparison, and PDF download passed. The one-page sample PDF was rendered and inspected. An unauthenticated PDF request was denied. |
| Admin clip and optional model | Browser playback and panorama passed on the local sample clip. On that scene, CPU YOLO returned three building candidates and zero road candidates. These are model outputs on one unlabeled scene. Field detection accuracy remains unmeasured. |
| Stakeholder and external data validation | Municipal usability tests, independent road measurements, geographic accuracy, satellite integration, and NSS validation remain open. |

| Failure mode | How to identify it and recover |
| --- | --- |
| Missing JPEG coordinates | Read the upload warning and inspect the original file. Use a separately verified location for findings or a prepared georeferenced overlay. |
| Clip will not play or decode | Import the local original with **Upload Video** and test an H.264 MP4 in the same browser. The bundled panorama offers illustrative recommendations before an upload. |
| Shadows, occlusion, or unusual camera angle | Review the image and flag questionable detections. Use another view or field observation before reporting the asset or defect. |
| YOLO layer is missing after changing the image | Run detection on the active panorama. Verify the weights and Python environment. A valid model run can also return an empty layer. |
| Missing or unequal assessment coverage | Compare lengths, source, and segment list before interpreting the difference. Carry unassessed segments forward for a later visit. |
| PDF generator unavailable | Confirm the selected interpreter can import ReportLab and Pillow. Use CSV during recovery. |
| Recommendations missing after a pull | Rebuild the frontend with `npm.cmd --prefix frontend run build`, restart the backend, and confirm it uses the intended `GEOHEX_DATA_DIR`. Run the prepared demo seed in a fresh isolated directory to recreate the sample maintenance plan. |

### Field pilot acceptance criteria

1. Select one permitted locality or campus road section. Ask the intended municipal or facilities user to confirm the question being answered and how a deficient section should be defined.
2. Record the road-segment IDs, measurement method, visit date, and coordinate reference. Have a second person independently check sample lengths and road conditions. Retain usable originals and record camera metadata where available.
3. Publish a baseline with a traceable recording, accepted findings, and a clear coverage denominator. Revisit the same segments using the same criteria and report any differences in coverage or evidence quality.
4. Independently label representative frames. Match candidate predictions one-to-one to annotated features using a declared overlap threshold and report precision, recall, and sample size by class. Where an orthomosaic is used, report positional error on checkpoints that were held out of georeferencing.
5. Ask intended users to locate a finding, explain the percentage denominator, and export a report without assistance. Record completion, errors, and time. Compare time to assemble a report with the current manual process before claiming efficiency gains.
6. Verify one external reference end to end. Record its source, year, geography, indicator definition, and denominator. Publish the per-capita or NSS comparison only where the definitions match and the uncertainty is clear.

## 8. Maintainer handover

| Runtime item | Location or setting |
| --- | --- |
| Server port and data root | `PORT` defaults to 4000. `GEOHEX_DATA_DIR` defaults to `data/`. The prepared demo uses port 4170 and an isolated database under `data/prototype/demo-runtime/`. |
| Python interpreters | `GEOHEX_PYTHON` overrides the interpreter used for processing. `GEOHEX_REPORT_PYTHON` can specify a separate interpreter for PDF export. |
| Database and originals | `geohex.db` under the data root with survey evidence in `surveys/originals/` and previews in `surveys/jobs/`. |
| Shared analyzer assets | `drone_videos/`, `drone_images/`, `orthomosaics/`, and `geojson/`. The active panorama is selected by `orthomosaics/metadata.json`. |
| Frontend development | The Vite dev proxy points to port 4000. For the port 4170 demo, build the frontend and let the backend serve it from `frontend/dist/`. |

**Transfer and restore**

1. Record `git rev-parse HEAD` and inspect `git status --short`. Record the prototype's working-tree changes alongside the base commit. Transfer a team-approved revision or sanitized archive that includes the report generator, demo seeder, demo maps, and dependency lockfiles.
2. On the receiving laptop, reinstall Node and Python dependencies using the setup guide. Seed a fresh demo first, or stop the source server and back up the database together with its referenced media and previews for an authorized restore. Restore into a distinct data directory before running the app.
3. Transfer approved sample media and local model weights separately if required. Keep real survey footage, runtime databases, and credentials out of the repository. Use named local accounts and restrict access to field media during a pilot.
4. Verify sign-in, media playback, approved exports, and the viewer workflow on the receiving laptop. Capture a short fallback recording of the presentation with approved sample material.

**Suggested team responsibilities**

| Owner role | Handover responsibility |
| --- | --- |
| Faculty mentor and municipal or campus contact | Agree on the pilot scope, measurements, ethical handling of footage, and criteria for use. Coordinate an IASF submission through the institution where applicable. |
| Civil and GIS students | Maintain the segment inventory, field measurements, coordinate references, and independent validation evidence. |
| Software and AI students | Maintain the local build, role checks, report exports, detector evaluation, and clearly labeled demo fixtures. |
| Demo operator | Rehearse both workspaces on the presentation laptop, confirm the clip is available locally, and explain simulated versus field-verified results. |

**Recommended milestone order**

1. Reproduce the prototype and demonstrate both the clip analyzer and the approved survey.
2. Complete one independently checked baseline and follow-up. Fix any gaps in provenance, comparability, or usability discovered in the pilot.
3. Add licensed satellite import, a verified amenity registry, configurable categories, and a matched population reference.
4. Validate compatible city benchmarks against the applicable published NSS source. Record unavailable comparisons and evaluate repeatability across several localities before expanding.
