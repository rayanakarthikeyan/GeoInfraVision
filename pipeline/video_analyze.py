"""
GeoHex (GeoInfraVision) — Local Municipal Video & Live Frame CV Analyzer
Works across diverse video types (oblique drone, top-down nadir drone, street-level survey):
1. Automatic Horizon / Sky Detection (adapts between nadir top-down vs oblique/street-level)
2. CLAHE Lighting Normalization + Adaptive Median Canny Thresholds
3. Structure candidates with nested facade details suppressed
4. Roads & Road Type (low-texture ground corridor segmentation -> Asphalt, Concrete, Unpaved/Dirt)
5. Possible surface defects from morphological black-hat filtering
6. Electrical Wires (thin-line cross-profile check in upper/mid frame)
7. Vegetation (HSV green/olive canopy %) & Lake/River Water Bodies (hue + low-texture smoothness check)
"""

import argparse
import glob
import json
import os
import sys
from itertools import pairwise
from pathlib import Path
from tempfile import NamedTemporaryFile

import cv2
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DATA_DIR = os.path.join(BASE_DIR, "data")


def auto_canny(gray: np.ndarray, sigma: float = 0.33) -> np.ndarray:
    v = float(np.median(gray))
    lower = int(max(18, (1.0 - sigma) * v))
    upper = int(min(230, (1.0 + sigma) * v))
    if upper <= lower + 20:
        lower, upper = 40, 130
    return cv2.Canny(gray, lower, upper)


def detect_sky_horizon(hsv: np.ndarray, edges: np.ndarray, h: int, w: int) -> tuple[bool, int]:
    """Detects whether the frame has an open sky (oblique/street) vs top-down nadir."""
    top_band_h = max(20, int(h * 0.22))
    top_hsv = hsv[:top_band_h, :, :]
    top_edges = edges[:top_band_h, :]
    # Sky: bright & low saturation (overcast/hazy) OR bright blue & smooth
    sky_mask = (
        ((top_hsv[:, :, 2] > 165) & (top_hsv[:, :, 1] < 55))
        | ((top_hsv[:, :, 0] >= 90) & (top_hsv[:, :, 0] <= 125) & (top_hsv[:, :, 2] > 130))
    ) & (top_edges == 0)
    sky_ratio = float(np.mean(sky_mask))
    if sky_ratio < 0.22:
        return False, 0  # Top-down nadir or close-up (no sky)

    # Find approximate horizon row where sky ends
    row_sky = np.mean(
        ((hsv[:, :, 2] > 160) & (hsv[:, :, 1] < 60))
        | ((hsv[:, :, 0] >= 90) & (hsv[:, :, 0] <= 125) & (hsv[:, :, 2] > 125)),
        axis=1,
    )
    horizon_y = 0
    for y in range(int(h * 0.55)):
        if row_sky[y] > 0.35:
            horizon_y = y
    return True, min(int(h * 0.45), horizon_y)


def find_structure_candidates(edges: np.ndarray, hsv: np.ndarray, sky_cutoff: int) -> list[dict]:
    """Keep larger structure-shaped regions and suppress nested facade details."""
    h, w = edges.shape
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(5, round(w * 0.012)) | 1,
                                                         max(7, round(h * 0.026)) | 1))
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    candidates = []
    for contour in contours:
        hull = cv2.convexHull(contour)
        area = cv2.contourArea(hull)
        x, y, bw, bh = cv2.boundingRect(hull)
        if not w * 0.095 <= bw <= w * 0.54 or not h * 0.19 <= bh <= h * 0.83:
            continue
        if area < w * h * 0.022 or area / (bw * bh) < 0.52 or not 0.34 <= bw / bh <= 3.3:
            continue
        if y + bh * 0.45 < sky_cutoff:
            continue
        roi = hsv[y:y + bh, x:x + bw]
        green = ((26 <= roi[:, :, 0]) & (roi[:, :, 0] <= 86) & (roi[:, :, 1] > 32)).mean()
        if green > 0.32:
            continue
        candidates.append((x, y, bw, bh))

    kept = []
    for x, y, bw, bh in sorted(candidates, key=lambda box: box[2] * box[3], reverse=True):
        for sx, sy, sw, sh in kept:
            overlap_w = max(0, min(x + bw, sx + sw) - max(x, sx))
            overlap_h = max(0, min(y + bh, sy + sh) - max(y, sy))
            if overlap_w * overlap_h >= 0.45 * bw * bh:
                break
        else:
            kept.append((x, y, bw, bh))

    return [
        structure_box(i, (x, y, x + bw, y + bh), "Structure candidate", "CV")
        for i, (x, y, bw, bh) in enumerate(sorted(kept), start=1)
    ]


def structure_box(index, bounds, label, prefix):
    x1, y1, x2, y2 = bounds
    return {
        "id": f"{prefix}-{index:02d}", "x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1,
        "type": label, "polygon": [[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
    }


def analyze_single_frame(img: np.ndarray) -> dict:
    """Runs lighting-normalized municipal CV analysis on a single BGR frame."""
    h, w = img.shape[:2]

    # CLAHE normalization on L-channel for robust contrast across overcast/sunny videos
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    l_norm = clahe.apply(l_chan)
    norm_bgr = cv2.cvtColor(cv2.merge((l_norm, a_chan, b_chan)), cv2.COLOR_LAB2BGR)

    gray = cv2.cvtColor(norm_bgr, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = auto_canny(blurred, sigma=0.33)

    has_sky, horizon_y = detect_sky_horizon(hsv, edges, h, w)
    sky_cutoff = int(horizon_y * 0.85) if has_sky else 0

    buildings = find_structure_candidates(edges, hsv, sky_cutoff)

    # --- 2. VEGETATION DETECTION (HSV Green & Olive Canopy) ---
    veg_mask = (
        (hsv[:, :, 0] >= 26) & (hsv[:, :, 0] <= 86) & (hsv[:, :, 1] >= 25) & (hsv[:, :, 2] >= 22)
    )
    veg_pct = round(float(np.mean(veg_mask) * 100.0), 1)
    vegetation_available = veg_pct >= 2.2

    # --- 3. LAKE / RIVER / WATER BODY DETECTION (Hue + Low-Texture Smoothness) ---
    search_y = max(sky_cutoff, int(h * 0.42)) if has_sky else 0
    w_hsv = hsv[search_y:, :, :]
    w_edges = edges[search_y:, :]
    # Water has blue/cyan/teal hue with high saturation AND low edge texture
    raw_water = (
        (w_hsv[:, :, 0] >= 90)
        & (w_hsv[:, :, 0] <= 122)
        & (w_hsv[:, :, 1] >= 85)
        & (w_hsv[:, :, 2] >= 35)
        & (w_hsv[:, :, 2] <= 205)
    )
    smooth_water = (raw_water & (w_edges == 0)).astype(np.uint8) * 255
    water_contours, _ = cv2.findContours(smooth_water, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    max_water_area = max((cv2.contourArea(c) for c in water_contours), default=0.0)
    search_area = max(1, w_hsv.shape[0] * w_hsv.shape[1])
    largest_water_pct = round(float(max_water_area / search_area * 100.0), 1)
    water_pct = round(float(np.mean(smooth_water > 0) * 100.0), 1)
    # Require a large contiguous smooth water body (>= 5.5% of search region) to avoid tarps/signs/shadows
    water_available = largest_water_pct >= 5.5

    # --- 4. ELECTRICAL WIRES DETECTION (Thin overhead lines in upper/mid frame) ---
    wires = []
    if has_sky:
        wire_roi = np.zeros_like(edges)
        wy1, wy2 = int(h * 0.12), int(h * 0.78)
        wire_roi[wy1:wy2, :] = edges[wy1:wy2, :]
        wire_lines = cv2.HoughLinesP(
            wire_roi,
            rho=1,
            theta=np.pi / 180,
            threshold=45,
            minLineLength=max(70, int(w * 0.06)),
            maxLineGap=24,
        )
        if wire_lines is not None:
            for seg in np.reshape(wire_lines, (-1, 4)):
                x1, y1, x2, y2 = int(seg[0]), int(seg[1]), int(seg[2]), int(seg[3])
                dx, dy = abs(x2 - x1), abs(y2 - y1)
                if dx > dy * 1.3 and dx > 70:
                    wires.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2})
                if len(wires) >= 12:
                    break

    # --- 5. ROADS, ROAD TYPE & MORPHOLOGICAL BLACK-HAT DAMAGE DETECTION ---
    # Adaptive ground band: bottom 45% for oblique/street, full frame for top-down nadir
    ground_y = max(int(h * 0.54), horizon_y + int(h * 0.15)) if has_sky else 0
    ground_y = min(ground_y, int(h * 0.72))
    g_hsv = hsv[ground_y:, :, :]
    g_gray = gray[ground_y:, :]

    # Smoothness mask: roads have lower high-frequency edge density than rubble/bushes
    smooth_ground = cv2.blur((edges[ground_y:, :] == 0).astype(np.float32), (15, 15)) > 0.72

    unpaved_mask = (
        (g_hsv[:, :, 0] >= 8)
        & (g_hsv[:, :, 0] <= 28)
        & (g_hsv[:, :, 1] >= 35)
        & (g_hsv[:, :, 1] <= 170)
        & (g_hsv[:, :, 2] >= 55)
        & (g_hsv[:, :, 2] <= 215)
        & smooth_ground
    )
    paved_mask = (g_hsv[:, :, 1] < 38) & (g_hsv[:, :, 2] >= 40) & (g_hsv[:, :, 2] <= 200) & smooth_ground

    unpaved_pct = float(np.mean(unpaved_mask) * 100.0)
    paved_pct = float(np.mean(paved_mask) * 100.0)

    roads = []
    road_type = "None Detected"
    road_damage_count = 0
    road_damage_status = "N/A"

    if unpaved_pct >= 6.5 or paved_pct >= 10.0:
        if unpaved_pct > paved_pct * 0.85:
            road_type = "Unpaved / Dirt Road"
            active_mask = unpaved_mask.astype(np.uint8) * 255
        else:
            mean_v = float(np.mean(g_hsv[:, :, 2][paved_mask])) if np.any(paved_mask) else 100.0
            road_type = "Concrete / CC Road" if mean_v > 128 else "Asphalt / Paved Road"
            active_mask = paved_mask.astype(np.uint8) * 255

        # Clean small noise blobs
        r_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9))
        active_mask = cv2.morphologyEx(active_mask, cv2.MORPH_CLOSE, r_kernel)
        r_contours, _ = cv2.findContours(active_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        gh = h - ground_y
        for rc in sorted(r_contours, key=cv2.contourArea, reverse=True)[:3]:
            rc_area = cv2.contourArea(rc)
            if rc_area < (w * gh) * 0.04:
                continue
            rx, ry, rw, rh = cv2.boundingRect(rc)
            cy = ground_y + ry + rh // 2
            roads.append({
                "id": f"RD-{len(roads)+1:02d}",
                "x1": int(rx),
                "y1": int(cy),
                "x2": int(rx + rw),
                "y2": int(cy),
                "road_type": road_type,
                "length_px": round(float(rw), 1),
                "confidence": round(min(0.95, 0.74 + rc_area / max(w * gh, 1) * 0.4), 2),
            })

        # Morphological Black-Hat pothole/crack detection (ignores broad shadows!)
        if roads:
            bh_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
            blackhat = cv2.morphologyEx(g_gray, cv2.MORPH_BLACKHAT, bh_kernel)
            pothole_mask = ((blackhat > 32) & (active_mask > 0)).astype(np.uint8) * 255
            p_contours, _ = cv2.findContours(pothole_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            road_damage_count = sum(1 for pc in p_contours if 35 < cv2.contourArea(pc) < 2800)
            if road_damage_count >= 3:
                road_damage_status = f"Surface Damage / Potholes ({road_damage_count} spots)"
            else:
                road_damage_status = "Good / Intact Surface"

    return {
        "buildings": buildings,
        "building_source": "structure_candidates",
        "roads": roads,
        "wires": wires,
        "municipal_summary": {
            "scene_mode": "Oblique / Street" if has_sky else "Top-Down Aerial",
            "building_count": len(buildings),
            "road_available": len(roads) > 0,
            "road_type": road_type,
            "road_damage": road_damage_status,
            "electrical_wires_available": len(wires) > 0,
            "electrical_wire_count": len(wires),
            "vegetation_available": vegetation_available,
            "vegetation_pct": veg_pct,
            "water_body_available": water_available,
            "water_body_pct": water_pct,
        },
    }


def select_sharp_frames(paths: list[str], max_count: int = 8) -> list[np.ndarray]:
    if not paths:
        return []
    step = max(1, len(paths) // max_count)
    imgs = []
    for p in paths[::step][:max_count]:
        img = cv2.imread(p)
        if img is not None:
            imgs.append(img)
    return imgs


def stitch_or_composite(images: list[np.ndarray]) -> tuple[np.ndarray, str]:
    if len(images) == 1:
        return images[0], "Single Keyframe"
    try:
        stitcher = cv2.Stitcher_create(cv2.Stitcher_PANORAMA)
        status, pano = stitcher.stitch(images[:6])
        if status == cv2.Stitcher_OK and pano is not None and pano.shape[1] >= images[0].shape[1]:
            gray = cv2.cvtColor(pano, cv2.COLOR_BGR2GRAY)
            _, thresh = cv2.threshold(gray, 5, 255, cv2.THRESH_BINARY)
            coords = cv2.findNonZero(thresh)
            if coords is not None:
                x, y, w, h = cv2.boundingRect(coords)
                if w > 200 and h > 150:
                    pano = pano[y : y + h, x : x + w]
            return pano, "OpenCV Panorama Stitch"
    except Exception:
        pass

    picks = images[:4]
    while len(picks) < 4:
        picks.append(picks[-1])
    h, w = picks[0].shape[:2]
    tw, th = min(w, 800), min(h, 450)
    resized = [cv2.resize(im, (tw, th)) for im in picks]
    return np.vstack([np.hstack([resized[0], resized[1]]), np.hstack([resized[2], resized[3]])]), "2x2 Keyframe Composite"


def reviewed_structures(timestamp, review):
    """Use reviewed anchor boxes or interpolate inside the same frontage view."""
    for series in review:
        for anchor in series:
            if abs(timestamp - anchor["time_sec"]) < 0.04:
                return anchor["boxes"], "reviewed_frontage"
        for left, right in pairwise(series):
            if not left["time_sec"] < timestamp < right["time_sec"] or len(left["boxes"]) != len(right["boxes"]):
                continue
            ratio = (timestamp - left["time_sec"]) / (right["time_sec"] - left["time_sec"])
            boxes = [[round(a + ratio * (b - a), 1) for a, b in zip(start, end, strict=True)]
                     for start, end in zip(left["boxes"], right["boxes"], strict=True)]
            return boxes, "interpolated_frontage"
    return None, None


def build_video_timeline(video_path: str, interval_sec: float = 0.5, reviewed=None) -> dict:
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"duration_sec": 0, "width": 0, "height": 0, "samples": []}

    native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    reviewed = reviewed["series"] if reviewed and reviewed["frame_size"] == [vw, vh] else []
    step = max(1, int(round(native_fps * interval_sec)))

    samples = []
    idx = 0
    consecutive_failures = 0
    while total_frames == 0 or idx < total_frames:
        ret, frame = cap.read()
        if not ret or frame is None:
            consecutive_failures += 1
            idx += 1
            if consecutive_failures >= 60:
                break
            continue
        consecutive_failures = 0
        if idx % step == 0:
            t_sec = round(idx / native_fps, 2)
            analysis = analyze_single_frame(frame)
            boxes, source = reviewed_structures(t_sec, reviewed)
            if source:
                analysis["buildings"] = [structure_box(i, box, "Visible frontage group", "FRONT")
                                         for i, box in enumerate(boxes, start=1)]
                analysis["building_source"] = source
                analysis["municipal_summary"]["building_count"] = len(boxes)
            samples.append({
                "time_sec": t_sec,
                "frame_idx": idx,
                **analysis,
            })
        idx += 1
    cap.release()
    duration_sec = round(total_frames / native_fps, 2) if total_frames > 0 else (samples[-1]["time_sec"] if samples else 0)
    return {
        "duration_sec": duration_sec,
        "fps": round(native_fps, 2),
        "total_frames": total_frames,
        "width": vw,
        "height": vh,
        "building_analysis_version": 2,
        "samples": samples,
    }


def write_video_timeline(video_path, data_dir):
    review = None
    review_path = Path(data_dir) / "reviewed_buildings.json"
    if video_path and review_path.is_file():
        record = json.loads(review_path.read_text(encoding="utf-8"))
        if record.get("video_file") == os.path.basename(video_path):
            review = record
    timeline = build_video_timeline(video_path, reviewed=review) if video_path else {
        "duration_sec": 0, "width": 0, "height": 0, "building_analysis_version": 2, "samples": [],
    }
    if video_path and not timeline["samples"]:
        raise ValueError("Could not decode any sampled video frames.")
    layer_dir = Path(data_dir) / "geojson"
    layer_dir.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=layer_dir, delete=False) as tmp:
        json.dump(timeline, tmp)
    os.replace(tmp.name, layer_dir / "video_timeline.json")
    return timeline


def analyze_images(source_name: str = "Uploaded Video", video_path: str | None = None,
                   data_dir: str = DEFAULT_DATA_DIR) -> dict:
    images_dir = os.path.join(data_dir, "drone_images")
    ortho_dir = os.path.join(data_dir, "orthomosaics")
    layer_dir = os.path.join(data_dir, "geojson")
    os.makedirs(ortho_dir, exist_ok=True)
    os.makedirs(layer_dir, exist_ok=True)

    paths = sorted(
        glob.glob(os.path.join(images_dir, "*.jpg"))
        + glob.glob(os.path.join(images_dir, "*.jpeg"))
        + glob.glob(os.path.join(images_dir, "*.png"))
    )
    if not paths:
        return {"ok": False, "error": "No keyframes found in data/drone_images/."}

    imgs = select_sharp_frames(paths, max_count=8)
    if not imgs:
        return {"ok": False, "error": "Could not decode extracted keyframes."}

    canvas_img, stitch_method = stitch_or_composite(imgs)
    h, w = canvas_img.shape[:2]

    out_img_path = os.path.join(ortho_dir, "ward_orthomosaic.png")
    encoded, png = cv2.imencode(".png", canvas_img)
    if not encoded:
        return {"ok": False, "error": "Could not encode the panorama."}
    png.tofile(out_img_path)

    pano_analysis = analyze_single_frame(canvas_img)

    b_features = [
        {
            "type": "Feature",
            "properties": {
                "id": b["id"],
                "structure_type": b["type"],
                "source": "cv_municipal_detector",
                "review_status": "pending",
            },
            "geometry": {
                "type": "Polygon",
                "coordinates": [[[p[0], h - p[1]] for p in b["polygon"]] + [[b["polygon"][0][0], h - b["polygon"][0][1]]]],
            },
        }
        for b in pano_analysis["buildings"]
    ]
    r_features = [
        {
            "type": "Feature",
            "properties": {
                "id": r["id"],
                "name": r["road_type"],
                "surface": r["road_type"],
                "length_px": r["length_px"],
                "confidence": r["confidence"],
                "source": "cv_municipal_detector",
                "review_status": "pending",
            },
            "geometry": {
                "type": "LineString",
                "coordinates": [[r["x1"], h - r["y1"]], [r["x2"], h - r["y2"]]],
            },
        }
        for r in pano_analysis["roads"]
    ]

    with open(os.path.join(layer_dir, "buildings.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": b_features}, f, indent=2)

    with open(os.path.join(layer_dir, "roads.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": r_features}, f, indent=2)

    timeline_data = write_video_timeline(video_path, data_dir)

    meta = {
        "name": source_name,
        "video_file": os.path.basename(video_path) if video_path and os.path.exists(video_path) else None,
        "image_file": "ward_orthomosaic.png",
        "crs": "pixel",
        "width": w,
        "height": h,
        "bounds": [[0, 0], [h, w]],
        "stitch_method": stitch_method,
        "image_count": len(paths),
        "buildings_detected": len(b_features),
        "roads_detected": len(r_features),
        "municipal_summary": pano_analysis["municipal_summary"],
        "timeline_samples": len(timeline_data.get("samples", [])),
    }
    with open(os.path.join(ortho_dir, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    return {"ok": True, **meta}


def main():
    parser = argparse.ArgumentParser(description="GeoHex Municipal Video & Live Frame Analyzer")
    parser.add_argument("--source", default="Survey Video")
    parser.add_argument("--video", default=None, help="Source video path for timeline analysis")
    parser.add_argument("--frame", default=None, help="Analyze a single live image frame and print JSON")
    parser.add_argument("--data-dir", default=DEFAULT_DATA_DIR)
    parser.add_argument("--timeline-only", action="store_true", help="Rebuild the saved video timeline without changing the panorama")
    args = parser.parse_args()

    if args.frame:
        img = cv2.imread(args.frame)
        if img is None:
            print(json.dumps({"ok": False, "error": "Could not read live frame"}))
            sys.exit(1)
        res = analyze_single_frame(img)
        print(json.dumps({"ok": True, "width": img.shape[1], "height": img.shape[0], **res}))
        sys.exit(0)

    if args.timeline_only:
        if not args.video:
            parser.error("--timeline-only requires --video")
        try:
            timeline = write_video_timeline(args.video, args.data_dir)
        except (OSError, ValueError) as error:
            print(json.dumps({"ok": False, "error": str(error)}))
            sys.exit(1)
        res = {"ok": True, "timeline_samples": len(timeline["samples"])}
    else:
        res = analyze_images(source_name=args.source, video_path=args.video, data_dir=args.data_dir)
    print(json.dumps(res))
    sys.exit(0 if res.get("ok") else 1)


if __name__ == "__main__":
    main()
