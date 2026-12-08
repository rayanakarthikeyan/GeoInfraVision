"""
GeoHex (GeoInfraVision) — Local Drone/Survey Video Frame Extractor
Reads video sequentially (avoiding H.264 seek errors) using OpenCV (cv2) or ffmpeg,
and extracts overlapping .JPG keyframes into data/drone_images/.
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


def clear_previous_frames(images_dir):
    if os.path.exists(images_dir):
        for f in glob.glob(os.path.join(images_dir, "*.jpg")) + glob.glob(os.path.join(images_dir, "*.jpeg")):
            try:
                os.remove(f)
            except OSError:
                pass


def extract_frames(
    video_path: str, fps: float = 1.5, max_frames: int = 60,
    clear_old: bool = True, images_dir: str = IMAGES_DIR,
) -> dict:
    if not os.path.exists(video_path):
        return {"ok": False, "error": f"Video file not found: {video_path}", "frames_extracted": 0}

    os.makedirs(images_dir, exist_ok=True)
    if clear_old:
        clear_previous_frames(images_dir)

    stem = os.path.splitext(os.path.basename(video_path))[0].replace(" ", "_")

    # 1. Try OpenCV sequential read (most reliable on H.264/MP4 without ffmpeg)
    try:
        import cv2  # type: ignore

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return {"ok": False, "error": "OpenCV could not open video file.", "frames_extracted": 0}

        native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        step = max(1, int(round(native_fps / max(fps, 0.2))))

        idx = 0
        saved = 0
        consecutive_failures = 0
        max_failures = 60
        while saved < max_frames and (total_frames == 0 or idx < total_frames):
            ret, frame = cap.read()
            if not ret or frame is None:
                consecutive_failures += 1
                idx += 1
                if consecutive_failures >= max_failures:
                    break
                continue
            consecutive_failures = 0
            if idx % step == 0:
                out_file = os.path.join(images_dir, f"{stem}_frame_{saved + 1:04d}.jpg")
                if not cv2.imwrite(out_file, frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92]):
                    cap.release()
                    return {"ok": False, "error": "Could not write extracted keyframes."}
                saved += 1
            idx += 1
        cap.release()

        return {
            "ok": saved > 0,
            "engine": "opencv",
            "video": os.path.basename(video_path),
            "resolution": f"{width}x{height}",
            "total_video_frames": total_frames,
            "native_fps": round(native_fps, 2),
            "frames_extracted": saved,
            "output_dir": "data/drone_images/" if images_dir == IMAGES_DIR else images_dir,
        }
    except ImportError:
        pass

    # 2. Fallback to ffmpeg CLI if installed
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        out_pattern = os.path.join(images_dir, f"{stem}_frame_%04d.jpg")
        cmd = [
            ffmpeg_bin, "-y", "-i", video_path,
            "-vf", f"fps={fps}", "-frames:v", str(max_frames), "-q:v", "2",
            out_pattern,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0:
            created = sorted(glob.glob(os.path.join(images_dir, f"{stem}_frame_*.jpg")))
            return {
                "ok": len(created) > 0,
                "engine": "ffmpeg",
                "video": os.path.basename(video_path),
                "frames_extracted": len(created),
                "output_dir": "data/drone_images/",
            }

    return {
        "ok": False,
        "engine": "none",
        "video": os.path.basename(video_path),
        "frames_extracted": 0,
        "error": "Neither OpenCV (cv2) nor ffmpeg is available.",
    }


def main():
    parser = argparse.ArgumentParser(description="GeoHex Video Keyframe Extractor")
    parser.add_argument("--video", required=True, help="Path to local video file")
    parser.add_argument("--fps", type=float, default=1.5, help="Frames per second to extract")
    parser.add_argument("--max-frames", type=int, default=60)
    parser.add_argument("--data-dir", default=os.path.join(BASE_DIR, "data"))
    args = parser.parse_args()

    res = extract_frames(args.video, fps=args.fps, max_frames=args.max_frames,
                         images_dir=os.path.join(args.data_dir, "drone_images"))
    print(json.dumps(res))
    sys.exit(0 if res.get("ok") else 1)


if __name__ == "__main__":
    main()
