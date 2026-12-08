"""Download the default road and building checkpoints for local inference."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

from ai_detect import MODELS, PAVEMENT_SHA256

CHECKPOINTS = {
    "yolov8_roads.pt": (
        "https://raw.githubusercontent.com/martinkenas/Road-Segmentation-for-type-wetness-and-roughness/"
        "a8412f0c8f8b9d732710f6d9b47b07f0191e5b70/trained_models/Galutinis_Pavirsiaus_Nustatymas.pt",
        PAVEMENT_SHA256,
    ),
    "yolov8_buildings.pt": (
        "https://huggingface.co/keremberke/yolov8n-building-segmentation/resolve/"
        "eb61328c39fbc531470acba556858ec4ce71e6bf/best.pt",
        "152d6a9c5c76c9f2fd2fd5cc167efaed7c8c02e31002b15415899710f1d71f98",
    ),
}


def main():
    MODELS.mkdir(exist_ok=True)
    for name, (url, expected_hash) in CHECKPOINTS.items():
        path = MODELS / name
        if path.exists():
            if hashlib.sha256(path.read_bytes()).hexdigest() != expected_hash:
                raise SystemExit(f"{path} already contains different weights. Move it before downloading the default.")
            print(f"Verified {name}")
            continue
        with urlopen(url, timeout=60) as response:
            weights = response.read()
        if hashlib.sha256(weights).hexdigest() != expected_hash:
            raise SystemExit(f"Checksum mismatch for {name}.")
        with path.open("xb") as stream:
            stream.write(weights)
        print(f"Downloaded and verified {name}")


if __name__ == "__main__":
    main()
