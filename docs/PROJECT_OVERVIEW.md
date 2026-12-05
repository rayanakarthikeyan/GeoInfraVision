# GeoInfraVision project overview

GeoInfraVision helps municipal teams use drone surveys to document infrastructure conditions, review the evidence, and decide where to investigate or revisit. The current workflow is built around the team's IZI Mini and runs on a local computer.

## Problem statement

Municipal staff need to know where an infrastructure problem was observed, what evidence supports it, and whether the condition changed after work. When flight logs, site photos, road measurements, and review notes live in different places, it is hard to reconstruct what was inspected and compare it with a later visit. A road assessment also needs to show how much of the network was measured before anyone can interpret the reported deficiency.

## What GeoInfraVision solves

- **Connect surveys to their location and purpose.** A project holds the site, survey brief, boundary when available, and the operator assignment. Each visit has its own flight record, original media, and findings.
- **Make infrastructure findings traceable.** Staff can open the evidence behind an observation and see the review decision and notes. Municipal viewers can use approved visits to brief their teams and export a CSV report.
- **Make road assessments comparable.** Each assessment records the measured deficient length, assessed length, and measurement source. The app shows unassessed length when the total network length is known.
- **Follow up on the same site.** A re-survey request can become another visit under the same project. Staff can compare approved baseline and follow-up results while retaining the history of each visit.

## Who uses it

| Role | Responsibility |
| --- | --- |
| Super Admin | Creates projects and local accounts, assigns operators, reviews findings in AERIS, approves surveys, and schedules follow-up visits. |
| Drone Survey Operator | Records flight details and pre-flight checks, imports original drone files, adds observations and measured road lengths, and submits surveys for review. |
| Municipal Viewer | Browses approved sites, imagery, and accepted findings, compares assessments, downloads reports, and requests re-surveys. |

## How it works

```mermaid
flowchart TD
    A["Admin creates a project and assigns an operator"] --> B["Operator records the visit and imports drone files"]
    B --> C["App checks the files and operator records findings"]
    C --> D{"Admin reviews the survey in AERIS"}
    D -->|"Changes requested"| C
    D -->|"Approved"| E["Municipal viewer opens the evidence and report"]
    E -->|"Follow-up requested"| F["Admin schedules another visit"]
    F --> B
```

1. **Define the survey area.** The admin records the location and expected evidence. A WGS84 GeoJSON polygon or a rectangle can mark the project boundary.
2. **Capture and import evidence.** The operator uses the IZI Mini controller and flight app in the field. In GeoInfraVision, they record the flight details and select original JPEG, PNG, MP4, or MOV files from the microSD card or a local copy.
3. **Check and map the files.** The app checks whether files decode, compares file hashes to detect duplicates, and flags basic image quality issues. When JPEGs contain GPS coordinates, the map marks the camera positions and counts those inside the project boundary. Operators can also display a prepared orthomosaic, a mapped aerial image assembled from overlapping photos, by supplying compatible imagery and its geographic bounds.
4. **Record and verify observations.** Operators can link findings to evidence and enter road measurements from a named source. Optional OpenCV video screening produces a pixel-based preview and flags candidate roads or buildings for review. In AERIS, the admin can return the survey for changes or approve it after deciding which findings to accept and which to reject.
5. **Review and compare approved visits.** Municipal viewers can open the approved evidence, accepted findings, and CSV report. They can compare the latest approved road assessments across projects or compare two approved visits at the same site.

## How road deficiency is calculated

**Deficiency (%) = 100 × deficient road length ÷ assessed road length.**

For example, a field team inspects 1,000 metres of a known 1,200-metre road network and measures 400 metres that need repair. The report shows **40% of assessed road length is deficient** and **200 metres remain unassessed**. Keeping both lengths and the source in the report gives reviewers the context they need when comparing different areas or visits.

## What runs locally

| Component | How it is used |
| --- | --- |
| React and Leaflet | Provide the three role dashboards, survey map, and evidence viewer. |
| Node.js, Express, and SQLite | Apply account permissions and store projects, visits, measurement sources, review decisions, and requests. |
| Python and OpenCV | Validate uploaded images and videos and generate optional video screening previews. |
| Local file storage | Keeps original survey files and previews in `data/surveys/` alongside the database in `data/geohex.db`. |

After dependency installation, the survey workflow runs on localhost. Super Admins also have access to the shared **Video analyzer** for local playback, panoramas, and detection review. The repository includes an optional OpenDroneMap script that uses Docker for photogrammetry.

## Project direction and validation

The current application supports evidence collection, verification, measured road comparisons, and re-surveys. Verified municipal asset registers and service benchmarks could extend that work to ward-level service gaps and help teams develop project proposals.

The workflow has been tested with sample footage and a GPS-tagged test image. For a field pilot, original IZI Mini files and independently measured road segments would establish the quality of the capture metadata and the reliability of the recorded assessment.

## Run the demo

The setup guide covers Windows installation, seeded accounts for all three roles, and a walkthrough from project assignment to re-survey. [Setup and workflow guide](../README.md)
