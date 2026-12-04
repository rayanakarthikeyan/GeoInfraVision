"""Inspect original survey files and run the local CV preview in a survey's own directory."""

import argparse
import json
import math
import os
from pathlib import Path
import struct
import tempfile

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "80000000")

import cv2
import numpy as np

from video_analyze import analyze_single_frame, select_sharp_frames, stitch_or_composite
from video_ingest import extract_frames


def jpeg_exif(path):
    """Find the TIFF block in a JPEG APP1 segment before the compressed image."""
    with path.open("rb") as stream:
        if stream.read(2) != b"\xff\xd8":
            return b""
        while stream.read(1) == b"\xff":
            marker = stream.read(1)
            while marker == b"\xff":
                marker = stream.read(1)
            if marker in (b"\xda", b"\xd9", b""):
                break
            length = int.from_bytes(stream.read(2), "big")
            if length < 2:
                break
            if marker == b"\xe1":
                data = stream.read(length - 2)
                if data.startswith(b"Exif\x00\x00"):
                    return data[6:]
            else:
                stream.seek(length - 2, os.SEEK_CUR)
    return b""


def exif_metadata(data):
    endian = {b"II": "<", b"MM": ">"}.get(data[:2])
    if not endian:
        return {}

    def unpack(form, offset):
        return struct.unpack_from(endian + form, data, offset)

    def directory(offset):
        if offset < 8:
            raise ValueError("Invalid EXIF offset")
        count, = unpack("H", offset)
        if offset + 2 + count * 12 > len(data):
            raise ValueError("Incomplete EXIF directory")
        entries = {}
        for index in range(count):
            entry = offset + 2 + index * 12
            tag, kind, count_values = unpack("HHI", entry)
            size = {1: 1, 2: 1, 4: 4, 5: 8}.get(kind, 0) * count_values
            if 0 < size <= 256:
                start = entry + 8 if size <= 4 else unpack("I", entry + 8)[0]
                if start + size <= len(data):
                    entries[tag] = (kind, count_values, start)
        return entries

    def value(entries, tag, kind, count=None):
        item = entries.get(tag)
        if not item or item[0] != kind or (count is not None and item[1] != count):
            return None
        _, units, start = item
        if kind == 1:
            return data[start]
        if kind == 2:
            return data[start:start + units].split(b"\0", 1)[0].decode("ascii", "replace").strip()
        if kind == 4:
            return unpack("I", start)[0]
        numbers = [
            unpack("II", start + index * 8)
            for index in range(units)
        ]
        return [numerator / denominator for numerator, denominator in numbers]

    metadata = {}
    try:
        magic, root_offset = unpack("HI", 2)
        if magic != 42:
            return metadata
        root = directory(root_offset)
        metadata["camera"] = " ".join(filter(None, (value(root, 0x010F, 2), value(root, 0x0110, 2))))
        metadata["captured_at"] = value(root, 0x0132, 2) or None
    except (ValueError, struct.error):
        return metadata

    try:
        exif_offset = value(root, 0x8769, 4, 1)
        if exif_offset:
            metadata["captured_at"] = value(directory(exif_offset), 0x9003, 2) or metadata["captured_at"]
    except (ValueError, struct.error):
        pass

    try:
        gps_offset = value(root, 0x8825, 4, 1)
        if not gps_offset:
            return metadata
        gps = directory(gps_offset)
        lat_ref, lng_ref = value(gps, 1, 2), value(gps, 3, 2)
        lat, lng = value(gps, 2, 5, 3), value(gps, 4, 5, 3)
        if lat_ref not in ("N", "S") or lng_ref not in ("E", "W") or lat is None or lng is None:
            return metadata
        if any(part >= 60 for part in lat[1:] + lng[1:]):
            return metadata
        lat = lat[0] + lat[1] / 60 + lat[2] / 3600
        lng = lng[0] + lng[1] / 60 + lng[2] / 3600
        if lat <= 90 and lng <= 180:
            metadata["latitude"] = -lat if lat_ref == "S" else lat
            metadata["longitude"] = -lng if lng_ref == "W" else lng
        altitude = value(gps, 6, 5, 1)
        if altitude and "latitude" in metadata:
            metadata["gps_altitude_m"] = -altitude[0] if value(gps, 5, 1, 1) == 1 else altitude[0]
    except (ValueError, struct.error, ZeroDivisionError):
        pass
    return metadata


def inspect_image(path, ext, kind):
    with path.open("rb") as stream:
        header = stream.read(8)
    if ext in (".jpg", ".jpeg"):
        matches_format = header.startswith(b"\xff\xd8\xff")
    else:
        matches_format = header == b"\x89PNG\r\n\x1a\n"
    if not matches_format:
        raise ValueError("The image contents do not match its extension.")
    image = cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_GRAYSCALE | cv2.IMREAD_IGNORE_ORIENTATION)
    if image is None:
        raise ValueError("The image could not be decoded.")
    height, width = image.shape
    metadata = exif_metadata(jpeg_exif(path)) if ext in (".jpg", ".jpeg") and kind == "photo" else {}
    warnings = []
    if kind == "photo":
        if min(width, height) < 720:
            warnings.append("Low resolution")
        scale = min(1, 1024 / max(width, height))
        sample = cv2.resize(image, (max(1, round(width * scale)), max(1, round(height * scale))),
                            interpolation=cv2.INTER_AREA)
        if cv2.Laplacian(sample, cv2.CV_64F).var() < 35:
            warnings.append("Low sharpness or limited detail")
        if "latitude" not in metadata:
            warnings.append("No JPEG GPS coordinates")
    return {"width": width, "height": height, "warnings": warnings, **metadata}


def inspect_video(path):
    with path.open("rb") as stream:
        if stream.read(8)[4:] not in (b"ftyp", b"moov", b"mdat", b"free", b"wide", b"skip"):
            raise ValueError("The file is not an MP4 or QuickTime video.")
    capture = cv2.VideoCapture(str(path))
    try:
        valid, frame = capture.read()
        if not valid or frame is None:
            raise ValueError("The first video frame could not be decoded. Try an MP4 encoded with H.264.")
        height, width = frame.shape[:2]
        fps = capture.get(cv2.CAP_PROP_FPS)
        frames = capture.get(cv2.CAP_PROP_FRAME_COUNT)
        duration = round(frames / fps, 2) if all(math.isfinite(n) and n > 0 for n in (frames, fps)) else None
        return {
            "width": width, "height": height, "duration_seconds": duration,
            "warnings": ["Low resolution"] if min(width, height) < 720 else [],
        }
    finally:
        capture.release()


def analyze_video(video_path, output_dir):
    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output_dir) as frames_dir:
        result = extract_frames(str(video_path), max_frames=12, images_dir=frames_dir)
        if not result["ok"]:
            raise ValueError(result.get("error", "No keyframes could be extracted."))
        images = select_sharp_frames(sorted(str(path) for path in Path(frames_dir).glob("*.jpg")))
        if not images:
            raise ValueError("No keyframes could be decoded.")
        previews = []
        for image in images:
            height, width = image.shape[:2]
            scale = min(1, 1280 / max(width, height))
            previews.append(cv2.resize(image, (max(1, round(width * scale)), max(1, round(height * scale)))))
        canvas, method = stitch_or_composite(previews)
        analysis = analyze_single_frame(canvas)
        encoded, preview = cv2.imencode(".png", canvas)
        if not encoded:
            raise ValueError("Could not encode the preview.")
        preview.tofile(output_dir / "preview.png")
        return {
            "method": method, "frames": result["frames_extracted"],
            "roads": len(analysis["roads"]), "buildings": len(analysis["buildings"]),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["inspect", "analyze"])
    parser.add_argument("file", type=Path)
    parser.add_argument("--kind", choices=["photo", "video", "orthomosaic"])
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "analyze":
            result = analyze_video(args.file, args.output_dir)
        elif args.kind == "video":
            result = inspect_video(args.file)
        else:
            result = inspect_image(args.file, args.file.suffix.lower(), args.kind)
        print(json.dumps({"ok": True, **result}))
    except (OSError, ValueError, cv2.error) as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
