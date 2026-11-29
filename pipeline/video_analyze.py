"""
GeoHex (GeoInfraVision) — High-Accuracy Local Municipal Video & Live Frame CV Analyzer
Works across diverse video types (oblique drone, top-down nadir drone, street-level survey):
1. Automatic Horizon / Sky Detection (adapts between nadir top-down vs oblique/street-level)
2. CLAHE Lighting Normalization + Adaptive Median Canny Thresholds
3. Buildings & Estimated Floors (solidity/rectangularity filtering + horizontal slab/window peak analysis)
4. Roads & Road Type (low-texture ground corridor segmentation -> Asphalt, Concrete, Unpaved/Dirt)
5. Road Damages (Morphological Black-Hat pothole/crack detector — immune to broad tree/building shadows)
6. Electrical Wires (thin-line cross-profile check in upper/mid frame)
7. Vegetation (HSV green/olive canopy %) & Lake/River Water Bodies (hue + low-texture smoothness check)
"""

import argparse
import glob
import json
import os
import sys

import cv2
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMAGES_DIR = os.path.join(BASE_DIR, "data", "drone_images")
ORTHO_DIR = os.path.join(BASE_DIR, "data", "orthomosaics")
GEOJSON_DIR = os.path.join(BASE_DIR, "data", "geojson")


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


def estimate_building_floors(gray_roi: np.ndarray, bh: int, bw: int) -> int:
    """Estimate story count from horizontal slab/window bands inside a building ROI."""
    if bh < 40 or bw < 30:
        return 1
    gy = cv2.Sobel(gray_roi, cv2.CV_32F, 0, 1, ksize=3)
    row_energy = np.mean(np.abs(gy), axis=1)
    # Smooth 1D energy signal to suppress noise
    k = max(3, (bh // 25) | 1)
    row_smooth = np.convolve(row_energy, np.ones(k) / k, mode="same")
    if np.max(row_smooth) < 4:
        return max(1, min(6, round(bh / 85)))

    thresh = np.mean(row_smooth) + 0.55 * np.std(row_smooth)
    min_sep = max(18, int(bh * 0.13))
    peaks = 0
    last_y = -min_sep
    for y in range(len(row_smooth)):
        if row_smooth[y] > thresh and (y - last_y) >= min_sep:
            peaks += 1
            last_y = y
    floors = max(1, min(10, peaks // 2 if peaks >= 4 else max(1, round(bh / 90))))
    return int(floors)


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

    # --- 1. BUILDINGS & ESTIMATED FLOORS ---
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel, iterations=2)
    contours, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

    min_area = (w * h) * 0.007
    max_area = (w * h) * 0.30
    scored = []
    for cnt in contours:
        hull = cv2.convexHull(cnt)
        area = cv2.contourArea(hull)
        if min_area <= area <= max_area:
            x, y, bw, bh = cv2.boundingRect(hull)
            rect_area = max(1, bw * bh)
            extent = area / rect_area
            # Architectural structures have reasonable rectangularity/solidity
            if extent >= 0.42:
                scored.append((area, hull, (x, y, bw, bh)))

    buildings = []
    seen_boxes = []
    b_idx = 0
    for area, hull, (x, y, bw, bh) in sorted(scored, key=lambda t: t[0], reverse=True):
        if (has_sky and y + bh * 0.45 < sky_cutoff) or bw > w * 0.68 or bh < 38 or bw < 35:
            continue

        # Exclude vegetation clusters
        roi_hsv = hsv[y : y + bh, x : x + bw]
        green_ratio = float(
            np.mean((roi_hsv[:, :, 0] >= 26) & (roi_hsv[:, :, 0] <= 86) & (roi_hsv[:, :, 1] > 32))
        )
        if green_ratio > 0.42:
            continue

        duplicate = False
        for sx, sy, sw, sh in seen_boxes:
            ix1, iy1 = max(x, sx), max(y, sy)
            ix2, iy2 = min(x + bw, sx + sw), min(y + bh, sy + sh)
            if ix2 > ix1 and iy2 > iy1:
                inter = (ix2 - ix1) * (iy2 - iy1)
                union = bw * bh + sw * sh - inter
                if inter / max(union, 1) > 0.38:
                    duplicate = True
                    break
        if duplicate:
            continue
        seen_boxes.append((x, y, bw, bh))

        peri = cv2.arcLength(hull, True)
        approx = cv2.approxPolyDP(hull, 0.03 * peri, True)
        if len(approx) < 4:
            continue

        floors = estimate_building_floors(gray[y : y + bh, x : x + bw], bh, bw) if has_sky else 1
        b_idx += 1
        conf = round(min(0.96, 0.74 + (area / max_area) * 0.45), 2)
        buildings.append({
            "id": f"BLD-{b_idx:02d}",
            "x": round(float(x), 1),
            "y": round(float(y), 1),
            "w": round(float(bw), 1),
            "h": round(float(bh), 1),
            "floors": floors,
            "confidence": conf,
            "type": f"~{floors}-Floor Building" if (has_sky and floors > 1) else "Building / Structure",
            "polygon": [[float(pt[0][0]), float(pt[0][1])] for pt in approx],
        })
        if b_idx >= 18:
            break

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
        "roads": roads,
        "wires": wires,
        "municipal_summary": {
            "scene_mode": "Oblique / Street" if has_sky else "Top-Down Aerial",
            "building_count": len(buildings),
            "max_floors": max((b["floors"] for b in buildings), default=0),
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


def build_video_timeline(video_path: str, interval_sec: float = 0.5) -> dict:
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"duration_sec": 0, "width": 0, "height": 0, "samples": []}

    native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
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
        "samples": samples,
    }


def analyze_images(source_name: str = "Uploaded Video", video_path: str | None = None) -> dict:
    os.makedirs(ORTHO_DIR, exist_ok=True)
    os.makedirs(GEOJSON_DIR, exist_ok=True)

    paths = sorted(
        glob.glob(os.path.join(IMAGES_DIR, "*.jpg"))
        + glob.glob(os.path.join(IMAGES_DIR, "*.jpeg"))
        + glob.glob(os.path.join(IMAGES_DIR, "*.png"))
    )
    if not paths:
        return {"ok": False, "error": "No keyframes found in data/drone_images/."}

    imgs = select_sharp_frames(paths, max_count=8)
    if not imgs:
        return {"ok": False, "error": "Could not decode extracted keyframes."}

    canvas_img, stitch_method = stitch_or_composite(imgs)
    h, w = canvas_img.shape[:2]

    out_img_path = os.path.join(ORTHO_DIR, "ward_orthomosaic.png")
    cv2.imwrite(out_img_path, canvas_img)

    pano_analysis = analyze_single_frame(canvas_img)

    b_features = [
        {
            "type": "Feature",
            "properties": {
                "id": b["id"],
                "structure_type": b["type"],
                "floors": b["floors"],
                "confidence": b["confidence"],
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

    with open(os.path.join(GEOJSON_DIR, "buildings.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": b_features}, f, indent=2)

    with open(os.path.join(GEOJSON_DIR, "roads.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": r_features}, f, indent=2)

    timeline_data = {"duration_sec": 0, "width": 0, "height": 0, "samples": []}
    if video_path and os.path.exists(video_path):
        timeline_data = build_video_timeline(video_path, interval_sec=0.5)
    with open(os.path.join(GEOJSON_DIR, "video_timeline.json"), "w", encoding="utf-8") as f:
        json.dump(timeline_data, f)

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
    with open(os.path.join(ORTHO_DIR, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    return {"ok": True, **meta}


def main():
    parser = argparse.ArgumentParser(description="GeoHex Municipal Video & Live Frame Analyzer")
    parser.add_argument("--source", default="Survey Video")
    parser.add_argument("--video", default=None, help="Source video path for timeline analysis")
    parser.add_argument("--frame", default=None, help="Analyze a single live image frame and print JSON")
    args = parser.parse_args()

    if args.frame:
        img = cv2.imread(args.frame)
        if img is None:
            print(json.dumps({"ok": False, "error": "Could not read live frame"}))
            sys.exit(1)
        res = analyze_single_frame(img)
        print(json.dumps({"ok": True, "width": img.shape[1], "height": img.shape[0], **res}))
        sys.exit(0)

    res = analyze_images(source_name=args.source, video_path=args.video)
    print(json.dumps(res))
    sys.exit(0 if res.get("ok") else 1)


if __name__ == "__main__":
    main()
