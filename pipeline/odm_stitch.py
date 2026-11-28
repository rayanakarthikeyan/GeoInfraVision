"""
GeoHex (GeoInfraVision) — Local Photogrammetry Pipeline (WebODM / OpenDroneMap via Docker)
REQ-005: Accepts 50+ overlapping .JPG drone images from data/drone_images/ and stitches
them into a georeferenced GeoTIFF orthomosaic using WebODM / OpenDroneMap via Docker.
"""

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRONE_DIR = os.path.join(BASE_DIR, "data", "drone_images")
ORTHO_DIR = os.path.join(BASE_DIR, "data", "orthomosaics")


def check_docker() -> bool:
    return shutil.which("docker") is not None


def run_odm(min_images: int = 50, json_status: bool = False) -> int:
    images = sorted(
        glob.glob(os.path.join(DRONE_DIR, "*.jpg"))
        + glob.glob(os.path.join(DRONE_DIR, "*.JPG"))
        + glob.glob(os.path.join(DRONE_DIR, "*.jpeg"))
    )

    if len(images) < min_images:
        msg = (
            f"Found {len(images)} drone images in data/drone_images/ (minimum {min_images} overlapping "
            f"images recommended for WebODM stitching). Using existing pre-stitched orthomosaic in data/orthomosaics/."
        )
        if json_status:
            print(json.dumps({"status": "ready_demo", "image_count": len(images), "message": msg}))
        else:
            print(msg)
        return 0

    if not check_docker():
        msg = (
            "Docker Desktop is not installed or not on PATH. Start Docker Desktop and ensure "
            "the 'opendronemap/odm' image is pulled for offline WebODM photogrammetry."
        )
        if json_status:
            print(json.dumps({"status": "docker_missing", "image_count": len(images), "message": msg}))
        else:
            print(f"[ERROR] {msg}", file=sys.stderr)
        return 1

    work_dir = os.path.join(ORTHO_DIR, "odm_project")
    code_images = os.path.join(work_dir, "images")
    os.makedirs(code_images, exist_ok=True)
    for img in images:
        shutil.copy2(img, os.path.join(code_images, os.path.basename(img)))

    cmd = [
        "docker", "run", "--rm",
        "-v", f"{work_dir}:/datasets/code",
        "opendronemap/odm",
        "--project-path", "/datasets",
        "--orthophoto-resolution", "5.0",
        "--fast-orthophoto",
    ]
    print("Running OpenDroneMap Docker container:", " ".join(cmd))
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(proc.stderr, file=sys.stderr)
        return proc.returncode

    geotiff_src = os.path.join(work_dir, "odm_orthophoto", "odm_orthophoto.tif")
    if os.path.exists(geotiff_src):
        shutil.copy2(geotiff_src, os.path.join(ORTHO_DIR, "odm_orthomosaic.tif"))
        print("Orthomosaic GeoTIFF saved to data/orthomosaics/odm_orthomosaic.tif")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="GeoHex WebODM Docker Photogrammetry Runner")
    parser.add_argument("--min-images", type=int, default=50)
    parser.add_argument("--json-status", action="store_true")
    args = parser.parse_args()
    sys.exit(run_odm(min_images=args.min_images, json_status=args.json_status))
