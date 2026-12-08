"""Create a local review proxy. The original stays the source of evidence."""
import argparse
from hashlib import sha256
import json
import math
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import cv2
import numpy as np

from video_analyze import build_video_timeline

MODEL = Path(__file__).resolve().parents[1] / "models" / "superres_epoch100-44c6958e.pth"
MODEL_SHA256 = "44c6958ea9df3886ef120bad1fc827ffb913e4e6f667b24dc7aea9b032b6df75"


class FrameEnhancer:
    def __init__(self, use_model=True):
        self.torch = None
        self.network = None
        self.clahe = cv2.createCLAHE(clipLimit=1.6, tileGridSize=(8, 8))
        if not use_model or not MODEL.is_file():
            return
        if sha256(MODEL.read_bytes()).hexdigest() != MODEL_SHA256:
            raise ValueError("The installed super-resolution weights did not pass verification.")
        try:
            import torch
            from torch import nn
        except ImportError:
            return

        class SuperResolution(nn.Module):
            def __init__(self):
                super().__init__()
                self.conv1 = nn.Conv2d(1, 64, 5, padding=2)
                self.conv2 = nn.Conv2d(64, 64, 3, padding=1)
                self.conv3 = nn.Conv2d(64, 32, 3, padding=1)
                self.conv4 = nn.Conv2d(32, 9, 3, padding=1)
                self.pixel_shuffle = nn.PixelShuffle(3)

            def forward(self, x):
                for layer in (self.conv1, self.conv2, self.conv3):
                    x = torch.relu(layer(x))
                return self.pixel_shuffle(self.conv4(x))

        torch.set_num_threads(3)
        self.torch = torch
        self.network = SuperResolution()
        self.network.load_state_dict(torch.load(MODEL, map_location="cpu", weights_only=True))
        self.network.eval()

    @property
    def method(self):
        return "Adaptive restoration + neural detail at analysis frames" if self.network else "Adaptive restoration"

    def apply(self, frame, neural=True):
        color = cv2.cvtColor(frame, cv2.COLOR_BGR2YCrCb)
        y = color[:, :, 0]
        height, width = y.shape
        clean = cv2.bilateralFilter(y, 5, 12, 8)
        contrast = self.clahe.apply(clean)
        restored = cv2.addWeighted(clean, 0.68, contrast, 0.32, 0)
        if neural and self.network is not None and min(width, height) >= 48:
            scale = min(1, 360 / max(width, height))
            small = cv2.resize(clean, (max(16, round(width * scale / 3)), max(16, round(height * scale / 3))),
                               interpolation=cv2.INTER_AREA)
            tensor = self.torch.from_numpy(small.astype(np.float32) / 255)[None, None]
            with self.torch.inference_mode():
                prediction = self.network(tensor)[0, 0].clamp(0, 1).mul(255).byte().numpy()
            model_y = cv2.resize(prediction, (width, height), interpolation=cv2.INTER_LINEAR)
            smooth = cv2.GaussianBlur(model_y, (0, 0), 1.1)
            detail = np.clip(model_y.astype(np.int16) - smooth.astype(np.int16), -15, 15)
            restored = np.clip(restored.astype(np.float32) + detail * 0.38, 0, 255).astype(np.uint8)
        blur = cv2.GaussianBlur(restored, (0, 0), 1.0)
        color[:, :, 0] = cv2.addWeighted(restored, 1.13, blur, -0.13, 0)
        return cv2.cvtColor(color, cv2.COLOR_YCrCb2BGR)


def enhance_clip(source, directory):
    cv2.setNumThreads(2)
    cap = cv2.VideoCapture(str(source), cv2.CAP_MSMF if os.name == "nt" else cv2.CAP_ANY)
    ok, image = cap.read()
    if not ok and os.name == "nt":
        cap.release()
        cap = cv2.VideoCapture(str(source))
        ok, image = cap.read()
    if not ok or image is None:
        cap.release()
        raise ValueError("Could not decode the original video.")
    declared = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or not 1 <= fps <= 120 or declared < 1:
        cap.release()
        raise ValueError("A video with a stable frame rate and known duration is required.")
    height, width = image.shape[:2]
    proxy_fps = min(fps, 20.0)
    output_count = max(1, round(declared * proxy_fps / fps))
    wanted = {min(declared - 1, round(index * fps / proxy_fps)) for index in range(output_count)}
    directory = Path(directory)
    previous_file = directory / "enhancement.json"
    previous = json.loads(previous_file.read_text("utf-8")) if previous_file.is_file() else {}
    enhancement = FrameEnhancer()
    name = f"enhanced-{uuid4().hex}"
    with TemporaryDirectory(dir=directory) as work:
        temp = Path(work)
        encoder = None
        if os.name == "nt":
            derivative = temp / f"{name}.mp4"
            encoder = cv2.VideoWriter(str(derivative), cv2.CAP_MSMF, cv2.VideoWriter_fourcc(*"avc1"),
                                      proxy_fps, (width, height))
        if encoder is None or not encoder.isOpened():
            if encoder is not None:
                encoder.release()
            derivative = temp / f"{name}.webm"
            encoder = cv2.VideoWriter(str(derivative), cv2.VideoWriter_fourcc(*"VP80"), proxy_fps, (width, height))
        if not encoder.isOpened():
            cap.release()
            raise ValueError("This OpenCV installation cannot encode a VP8 review copy.")
        filled = 0
        previous_frame = None
        output_index = 0
        analysis_step = max(1, round(proxy_fps * 0.5))
        try:
            for i in range(max(wanted) + 1):
                if i:
                    ok, image = cap.read()
                if i not in wanted:
                    continue
                if ok and image is not None:
                    previous_frame = enhancement.apply(image, neural=output_index % analysis_step == 0)
                else:
                    filled += 1
                if filled > max(3, round(proxy_fps * 0.25)):
                    raise ValueError("The source has too many unreadable frames for a synchronized enhanced copy.")
                encoder.write(previous_frame)
                output_index += 1
        finally:
            cap.release()
            encoder.release()

        review_file = directory / "reviewed_buildings.json"
        review = json.loads(review_file.read_text("utf-8")) if review_file.is_file() else None
        review = review if review and review.get("video_file") == Path(source).name else None
        timeline = build_video_timeline(str(derivative), reviewed=review)
        if not timeline["samples"] or abs(timeline["duration_sec"] - declared / fps) > 0.3:
            raise ValueError("The enhanced clip did not pass the playback synchronization check.")
        timeline_file = temp / f"{name}.json"
        timeline_file.write_text(json.dumps(timeline), encoding="utf-8")
        result = {
            "source": Path(source).name, "video": derivative.name, "timeline": timeline_file.name,
            "method": enhancement.method, "frames": len(wanted), "repeated_frames": filled,
            "width": width, "height": height, "duration_sec": timeline["duration_sec"],
        }
        metadata = temp / "enhancement.json"
        metadata.write_text(json.dumps(result), encoding="utf-8")
        for item in (derivative, timeline_file, metadata):
            os.replace(item, directory / item.name)
    for field, suffixes in (("video", (".mp4", ".webm")), ("timeline", (".json",))):
        old = previous.get(field)
        if old and old != result[field] and old.startswith("enhanced-") and Path(old).name == old and old.endswith(suffixes):
            (directory / old).unlink(missing_ok=True)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True)
    parser.add_argument("--data-dir", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps({"ok": True, **enhance_clip(args.video, args.data_dir)}))
    except (OSError, ValueError, RuntimeError, cv2.error) as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        raise SystemExit(1)
