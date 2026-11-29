"""
GeoHex (GeoInfraVision) — Local Video Panorama Stitcher & Computer Vision Detector
1. Reads extracted keyframes from data/drone_images/.
2. Stitches overlapping keyframes into a wide scene panorama using OpenCV Stitcher
   (falls back to a sharp best-frame / multi-frame composite if parallax is too large).
3. Runs local OpenCV architectural contour + line detection to extract:
   - Buildings / Structures (Polygons) -> data/geojson/buildings.geojson
   - Roads / Paths / Edges (LineStrings) -> data/geojson/roads.geojson
4. Saves pixel-coordinate GeoJSON (for Leaflet L.CRS.Simple) and metadata.json.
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


def select_sharp_frames(paths: list[str], max_count: int = 8) -> list[np.ndarray]:
    if not paths:
        return []
    step = max(1, len(paths) // max_count)
    sampled = paths[::step][:max_count]
    imgs = []
    for p in sampled:
        img = cv2.imread(p)
        if img is not None:
            imgs.append(img)
    return imgs


def stitch_or_composite(images: list[np.ndarray]) -> tuple[np.ndarray, str]:
    if len(images) == 1:
        return images[0], "Single Keyframe"

    # Attempt OpenCV Panorama stitching on up to 6 evenly spaced frames
    try:
        stitch_imgs = images[:6]
        stitcher = cv2.Stitcher_create(cv2.Stitcher_PANORAMA)
        status, pano = stitcher.stitch(stitch_imgs)
        if status == cv2.Stitcher_OK and pano is not None and pano.shape[1] >= images[0].shape[1]:
            # Crop black borders gently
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

    # Fallback: 2x2 sharp keyframe mosaic composite so the user sees multiple angles
    picks = images[:4]
    while len(picks) < 4:
        picks.append(picks[-1])
    h, w = picks[0].shape[:2]
    tw, th = min(w, 800), min(h, 450)
    resized = [cv2.resize(im, (tw, th)) for im in picks]
    top = np.hstack([resized[0], resized[1]])
    bot = np.hstack([resized[2], resized[3]])
    return np.vstack([top, bot]), "2x2 Keyframe Composite"


def detect_structures_and_roads(img: np.ndarray) -> tuple[list[dict], list[dict]]:
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # Ignore top 22% sky band for building/ground detection
    sky_cutoff = int(h * 0.22)

    # 1. Building / Structure Polygon Detection via multi-scale edges + convex hull
    edges = cv2.Canny(blurred, 45, 135)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel, iterations=2)

    contours, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    min_area = (w * h) * 0.006
    max_area = (w * h) * 0.25

    buildings = []
    seen_boxes = []
    b_idx = 0
    scored_contours = []
    for cnt in contours:
        hull = cv2.convexHull(cnt)
        area = cv2.contourArea(hull)
        if min_area <= area <= max_area:
            scored_contours.append((area, hull))

    for area, hull in sorted(scored_contours, key=lambda x: x[0], reverse=True):
        x, y, bw, bh = cv2.boundingRect(hull)
        # Skip sky band or giant frame-border contours
        if y + bh * 0.5 < sky_cutoff or bw > w * 0.65 or bh < 35 or bw < 35:
            continue

        # Deduplicate overlapping boxes (IoU > 0.4)
        duplicate = False
        for sx, sy, sw, sh in seen_boxes:
            ix1, iy1 = max(x, sx), max(y, sy)
            ix2, iy2 = min(x + bw, sx + sw), min(y + bh, sy + sh)
            if ix2 > ix1 and iy2 > iy1:
                inter = (ix2 - ix1) * (iy2 - iy1)
                union = bw * bh + sw * sh - inter
                if inter / max(union, 1) > 0.40:
                    duplicate = True
                    break
        if duplicate:
            continue
        seen_boxes.append((x, y, bw, bh))

        # Approximate polygon from convex hull
        peri = cv2.arcLength(hull, True)
        approx = cv2.approxPolyDP(hull, 0.03 * peri, True)
        if len(approx) < 4:
            continue

        # Convert image (x, y) to Leaflet CRS.Simple [lng=x, lat=h-y]
        ring = [[float(pt[0][0]), float(h - pt[0][1])] for pt in approx]
        ring.append(ring[0])

        b_idx += 1
        conf = round(min(0.96, 0.72 + (area / max_area) * 0.6), 2)
        buildings.append({
            "type": "Feature",
            "properties": {
                "id": f"STR-{b_idx:03d}",
                "structure_type": "building_facade" if bh > bw * 0.9 else "structure",
                "confidence": conf,
                "area_px": int(area),
                "source": "cv_contour_detector",
                "review_status": "pending",
            },
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        })
        if b_idx >= 25:
            break

    # 2. Road / Path / Structural Line Detection via Probabilistic Hough Transform
    # Focus on lower 55% of frame (ground, roads, walls)
    ground_mask = np.zeros_like(edges)
    ground_y = int(h * 0.45)
    ground_mask[ground_y:, :] = edges[ground_y:, :]

    lines = cv2.HoughLinesP(
        ground_mask,
        rho=1,
        theta=np.pi / 180,
        threshold=65,
        minLineLength=max(60, int(w * 0.08)),
        maxLineGap=25,
    )

    roads = []
    r_idx = 0
    if lines is not None:
        for seg in np.reshape(lines, (-1, 4))[:20]:
            x1, y1, x2, y2 = int(seg[0]), int(seg[1]), int(seg[2]), int(seg[3])
            # Keep mostly horizontal/diagonal ground paths & road edges
            dx, dy = abs(x2 - x1), abs(y2 - y1)
            if dx < 20 and dy > 0:
                continue
            r_idx += 1
            length_px = float(np.hypot(x2 - x1, y2 - y1))
            roads.append({
                "type": "Feature",
                "properties": {
                    "id": f"PATH-{r_idx:03d}",
                    "name": f"Detected Path/Edge {r_idx}",
                    "surface": "detected_segment",
                    "length_px": round(length_px, 1),
                    "confidence": round(min(0.95, 0.70 + length_px / max(w, 1) * 0.5), 2),
                    "source": "cv_hough_detector",
                    "review_status": "pending",
                },
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[float(x1), float(h - y1)], [float(x2), float(h - y2)]],
                },
            })

    return buildings, roads


def analyze_images(source_name: str = "Uploaded Video") -> dict:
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

    buildings, roads = detect_structures_and_roads(canvas_img)

    with open(os.path.join(GEOJSON_DIR, "buildings.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": buildings}, f, indent=2)

    with open(os.path.join(GEOJSON_DIR, "roads.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": roads}, f, indent=2)

    meta = {
        "name": source_name,
        "image_file": "ward_orthomosaic.png",
        "crs": "pixel",
        "width": w,
        "height": h,
        "bounds": [[0, 0], [h, w]],
        "stitch_method": stitch_method,
        "image_count": len(paths),
        "buildings_detected": len(buildings),
        "roads_detected": len(roads),
    }
    with open(os.path.join(ORTHO_DIR, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    return {"ok": True, **meta}


def main():
    parser = argparse.ArgumentParser(description="GeoHex Video Stitch & CV Detector")
    parser.add_argument("--source", default="Survey Video")
    args = parser.parse_args()

    res = analyze_images(source_name=args.source)
    print(json.dumps(res))
    sys.exit(0 if res.get("ok") else 1)


if __name__ == "__main__":
    main()
