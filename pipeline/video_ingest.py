"""
GeoHex (GeoInfraVision) — Local Drone Video Frame Extractor
Extracts overlapping .JPG keyframes from an uploaded drone survey video (.mp4, .mov, .avi, .mkv, .webm)
into data/drone_images/ for WebODM photogrammetry and YOLO/Grounding DINO inference.
Supports ffmpeg (preferred) or OpenCV (cv2) locally with zero cloud calls.
"""

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMAGES_DIR = os.path.join(BASE_DIR, "data", "drone_images")


def extract_frames(video_path: str, fps: float = 1.0, max_frames: int = 120) -> dict:
    if not os.path.exists(video_path):
        return {"ok": False, "error": f"Video file not found: {video_path}", "frames_extracted": 0}

    os.makedirs(IMAGES_DIR, exist_ok=True)
    stem = os.path.splitext(os.path.basename(video_path))[0].replace(" ", "_")

    # 1. Try ffmpeg if available
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        out_pattern = os.path.join(IMAGES_DIR, f"{stem}_frame_%04d.jpg")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i", video_path,
            "-vf", f"fps={fps}",
            "-frames:v", str(max_frames),
            "-q:v", "2",
            out_pattern,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0:
            created = sorted(glob.glob(os.path.join(IMAGES_DIR, f"{stem}_frame_*.jpg")))
            return {
                "ok": True,
                "engine": "ffmpeg",
                "video": os.path.basename(video_path),
                "frames_extracted": len(created),
                "output_dir": "data/drone_images/",
            }

    # 2. Try OpenCV (cv2) if installed
    try:
        import cv2  # type: ignore

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return {"ok": False, "error": "OpenCV could not open video file.", "frames_extracted": 0}
        native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        step = max(1, int(round(native_fps / max(fps, 0.1))))
        idx = 0
        saved = 0
        while saved < max_frames:
            ret, frame = cap.read()
            if not ret:
                break
            if idx % step == 0:
                saved += 1
                out_file = os.path.join(IMAGES_DIR, f"{stem}_frame_{saved:04d}.jpg")
                cv2.imwrite(out_file, frame)
            idx += 1
        cap.release()
        return {
            "ok": True,
            "engine": "opencv",
            "video": os.path.basename(video_path),
            "frames_extracted": saved,
            "output_dir": "data/drone_images/",
        }
    except ImportError:
        pass

    return {
        "ok": False,
        "engine": "none",
        "video": os.path.basename(video_path),
        "frames_extracted": 0,
        "error": (
            "Video saved to data/drone_videos/, but neither 'ffmpeg' nor Python 'opencv-python' (cv2) "
            "is installed on this machine to extract .JPG keyframes."
        ),
    }


def main():
    parser = argparse.ArgumentParser(description="GeoHex Drone Video Frame Extractor")
    parser.add_argument("--video", required=True, help="Path to local drone video file")
    parser.add_argument("--fps", type=float, default=1.0, help="Frames per second to extract")
    parser.add_argument("--max-frames", type=int, default=120)
    args = parser.parse_args()

    res = extract_frames(args.video, fps=args.fps, max_frames=args.max_frames)
    print(json.dumps(res))
    sys.exit(0 if res.get("ok") else 1)


if __name__ == "__main__":
    main()
