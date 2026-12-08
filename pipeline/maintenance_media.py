"""Process edge keyframes and create privacy-safe evidence derivatives locally."""
import argparse
import base64
import bisect
import csv
import json
import math
from pathlib import Path
from uuid import uuid4

import cv2
import numpy as np

from video_analyze import analyze_single_frame


def privacy_preview(image):
    """Remove fine facial and registration detail even when a detector misses it."""
    h, w = image.shape[:2]
    ratio = 22 / max(w, h)
    coarse = cv2.resize(image, (max(1, round(w * ratio)), max(1, round(h * ratio))), interpolation=cv2.INTER_AREA)
    small = cv2.GaussianBlur(coarse, (3, 3), 0.65)
    return cv2.resize(small, (max(1, round(w * 640 / max(w, h))), max(1, round(h * 640 / max(w, h)))),
                      interpolation=cv2.INTER_NEAREST)


def decode_image(path):
    data = np.fromfile(path, np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if image is None or image.shape[0] * image.shape[1] > 30_000_000:
        raise ValueError("Choose a readable image below 30 megapixels.")
    return image


def log_read(log_path):
    if not log_path:
        return []
    with open(log_path, newline="", encoding="utf-8-sig") as file:
        rows = csv.DictReader(file)
        if not {"time_sec", "latitude", "longitude"}.issubset(rows.fieldnames or []):
            raise ValueError("GPS CSV must have time_sec, latitude, and longitude columns.")
        samples = [(float(row["time_sec"]), float(row["latitude"]), float(row["longitude"])) for row in rows]
    if len(samples) > 50_000 or any(not (math.isfinite(t) and t >= 0 and -90 <= y <= 90 and -180 <= x <= 180)
                                    for t, y, x in samples):
        raise ValueError("GPS CSV has invalid values or too many samples.")
    samples.sort()
    if not samples or len({s[0] for s in samples}) != len(samples):
        raise ValueError("Supply at least one GPS record with unique timestamps.")
    return samples


def aircraft_position(seconds, positions, times):
    index = bisect.bisect_left(times, seconds)
    if index < len(times) and abs(times[index] - seconds) < 0.01:
        _, lat, lon = positions[index]
        return {"latitude": lat, "longitude": lon}
    if not 0 < index < len(times):
        return None
    start, end = positions[index - 1], positions[index]
    gap = end[0] - start[0]
    if gap > 5 or abs(end[2] - start[2]) > 180:
        return None
    ratio = (seconds - start[0]) / gap
    return {"latitude": start[1] + ratio * (end[1] - start[1]),
            "longitude": start[2] + ratio * (end[2] - start[2])}


def select_frames(video_path):
    cap = cv2.VideoCapture(str(video_path))
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if not cap.isOpened() or not math.isfinite(fps) or fps <= 0 or count <= 0:
            raise ValueError("The video could not be opened as a timed recording.")
        # Probe nearby frames at a fixed maximum number of points to bound the packet size.
        for centre in np.linspace(0, count - 1, min(16, max(1, math.ceil(count / (fps * 3)))), dtype=int):
            best = None
            for offset in (0, 0.3, -0.3):
                index = max(0, min(count - 1, centre + round(offset * fps)))
                cap.set(cv2.CAP_PROP_POS_FRAMES, index)
                ok, frame = cap.read()
                if not ok:
                    continue
                h, w = frame.shape[:2]
                scale = min(1, 960 / max(w, h))
                frame = cv2.resize(frame, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
                sharpness = cv2.Laplacian(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), cv2.CV_32F).var()
                if best is None or sharpness > best[0]:
                    best = (sharpness, index / fps, frame)
            if best is not None:
                yield best
    finally:
        cap.release()


def edge_packet(video, gps=None):
    positions = log_read(gps)
    times = [position[0] for position in positions]
    candidates = []
    checkpoint = Path(__file__).resolve().parents[1] / "models" / "municipal_defects.pt"
    detector = None
    if checkpoint.is_file():
        from ultralytics import YOLO
        detector = YOLO(str(checkpoint))
    frames = []
    aliases = {
        "pothole": "pothole", "garbage": "garbage", "garbage pile": "garbage",
        "waterlogging": "waterlogging", "flooded road": "waterlogging",
        "damaged streetlight": "streetlight", "broken streetlight": "streetlight", "blocked drain": "drainage",
    }
    for sharpness, seconds, image in select_frames(video):
        if detector:
            result = detector.predict(image, conf=0.45, verbose=False)[0]
            classes = {aliases.get(result.names[int(class_id)].lower().replace("_", " ")) for class_id in result.boxes.cls.tolist()}
            found = sorted(classes - {None})
        else:
            summary = analyze_single_frame(image)["municipal_summary"]
            found = []
            if summary["road_available"] and "Damage" in summary["road_damage"]:
                found.append("pothole")
            if summary["water_body_available"] and summary["road_available"]:
                found.append("waterlogging")
        ok, jpeg = cv2.imencode(".jpg", privacy_preview(image), [cv2.IMWRITE_JPEG_QUALITY, 65])
        if not ok:
            continue
        index = len(frames)
        frames.append({
            "index": index, "time_sec": round(seconds, 2), "sharpness": round(float(sharpness), 1),
            "aircraft": aircraft_position(seconds, positions, times),
            "preview": base64.b64encode(jpeg).decode("ascii"),
        })
        for category in found:
            candidates.append({"frame": index, "category": category})
    if not frames:
        raise ValueError("No keyframes could be decoded.")
    return {"frames": frames, "candidates": candidates, "model": "Local defect detector" if detector else "Visual cues"}


def reapply_privacy(input_file):
    record = json.loads(Path(input_file).read_text(encoding="utf-8"))
    for frame in record["frames"]:
        payload = base64.b64decode(frame["preview"], validate=True)
        image = cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.shape[0] * image.shape[1] > 2_000_000:
            raise ValueError("A packet contains an invalid preview.")
        ok, jpeg = cv2.imencode(".jpg", privacy_preview(image), [cv2.IMWRITE_JPEG_QUALITY, 65])
        if not ok:
            raise ValueError("A packet preview could not be masked.")
        frame["preview"] = base64.b64encode(jpeg).decode("ascii")
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["edge", "redact", "sanitize"])
    parser.add_argument("file")
    parser.add_argument("--gps")
    parser.add_argument("--label")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        if args.command == "edge":
            packet = edge_packet(args.file, args.gps)
            packet.update(id=str(uuid4()), label=(args.label or Path(args.file).stem)[:140])
            Path(args.output).write_text(json.dumps(packet), encoding="utf-8")
        elif args.command == "sanitize":
            Path(args.output).write_text(json.dumps(reapply_privacy(args.file)), encoding="utf-8")
        else:
            ok, jpeg = cv2.imencode(".jpg", privacy_preview(decode_image(args.file)))
            if not ok:
                raise ValueError("Could not create a privacy-safe image.")
            jpeg.tofile(args.output)
        print(json.dumps({"ok": True}))
    except (OSError, ValueError, cv2.error) as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        raise SystemExit(1)
