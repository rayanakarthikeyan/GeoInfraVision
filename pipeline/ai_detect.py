"""Run local YOLOv8 segmentation on the active Video Analyzer image."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "models"
ENGINE = "ultralytics-yolov8"
OUTPUT_FILE = "yolov8_detections.json"
# The published single-class pavement checkpoint calls its class "item".
PAVEMENT_SHA256 = "82d92c90e955186d971bc54354418239e5e2b93cef5571c154310a359f71e712"
LABELS = {
    "roads": {"road", "roads", "road surface", "roadway", "pavement"},
    "buildings": {"building", "buildings", "building footprint"},
}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def image_coordinates(metadata, width, height):
    """Convert image x/y into the map's longitude/latitude or bottom-up x/y."""
    (south, west), (north, east) = metadata["bounds"]
    if not all(math.isfinite(v) for v in (west, south, east, north)):
        raise ValueError("Image bounds must be finite.")
    if west >= east or south >= north:
        raise ValueError("Image bounds must be ordered southwest to northeast.")

    if metadata.get("crs") == "pixel":
        return lambda x, y: [west + (east - west) * x / width, north - (north - south) * y / height]

    if metadata.get("crs", "EPSG:3857") != "EPSG:3857":
        raise ValueError("Use a pixel panorama or a north-up Web Mercator orthomosaic.")
    if not (-180 <= west < east <= 180 and -85.051129 <= south < north <= 85.051129):
        raise ValueError("Web Mercator image bounds must be valid longitude and latitude.")

    south_y = math.asinh(math.tan(math.radians(south)))
    north_y = math.asinh(math.tan(math.radians(north)))

    def geographic(x, y):
        longitude = west + (east - west) * x / width
        mercator_y = north_y - (north_y - south_y) * y / height
        return [longitude, math.degrees(math.atan(math.sinh(mercator_y)))]

    return geographic


def mask_polygons(mask, coordinates, cv2):
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is None:
        return

    def ring(contour, outer):
        simplified = cv2.approxPolyDP(contour, 1, True)
        area = cv2.contourArea(simplified, oriented=True)
        if len(simplified) < 3 or abs(area) < 4:
            return None
        points = simplified[:, 0]
        # The map's vertical axis points up, so conversion reverses winding.
        if (area < 0) != outer:
            points = points[::-1]
        mapped = [coordinates(int(x), int(y)) for x, y in points]
        return [*mapped, mapped[0]]

    for index, (_, _, child, parent) in enumerate(hierarchy[0]):
        if parent != -1:
            continue
        exterior = ring(contours[index], outer=True)
        if exterior is None:
            continue
        rings = [exterior]
        while child != -1:
            hole = ring(contours[child], outer=False)
            if hole is not None:
                rings.append(hole)
            child = hierarchy[0][child][0]
        yield rings


def detect_layer(model, class_ids, layer, image, valid_pixels, coordinates, scene_id, args, cv2):
    prediction = model.predict(
        image, classes=class_ids, conf=args.conf, imgsz=args.imgsz,
        device=args.device, retina_masks=True, verbose=False,
    )[0]
    features = []
    if prediction.masks is None:
        if len(prediction.boxes):
            raise ValueError(f"YOLO returned {layer} boxes without segmentation masks.")
        return {"type": "FeatureCollection", "features": features}

    masks = prediction.masks.data.cpu().numpy().astype("uint8")
    confidences = prediction.boxes.conf.cpu().tolist()
    for mask, confidence in zip(masks, confidences, strict=True):
        if valid_pixels is not None:
            clipped = mask & valid_pixels
            # Predictions crossing far into the stitch border are often padding artifacts.
            if cv2.countNonZero(clipped) < 0.75 * cv2.countNonZero(mask):
                continue
            mask = clipped
        polygons = list(mask_polygons(mask, coordinates, cv2))
        if not polygons:
            continue
        geometry = (
            {"type": "Polygon", "coordinates": polygons[0]}
            if len(polygons) == 1 else {"type": "MultiPolygon", "coordinates": polygons}
        )
        shape_id = sha256(json.dumps(geometry, separators=(",", ":")).encode())[:12]
        label = {"name": "Road surface"} if layer == "roads" else {"structure_type": "building"}
        features.append({
            "type": "Feature",
            "properties": {
                "id": f"yolov8-{layer}-{scene_id[:12]}-{shape_id}",
                **label,
                "confidence": round(confidence, 4),
                "source": ENGINE,
                "review_status": "pending",
            },
            "geometry": geometry,
        })
    return {"type": "FeatureCollection", "features": features}


def run_detection(args):
    metadata_path = args.data_dir / "orthomosaics" / "metadata.json"
    metadata_bytes = metadata_path.read_bytes()
    metadata = json.loads(metadata_bytes)
    image_name = metadata["image_file"]
    if image_name != Path(image_name).name or image_name in {"", ".", ".."}:
        raise ValueError("metadata.json must name an image in the orthomosaics folder.")
    image_path = metadata_path.parent / image_name
    image_bytes = image_path.read_bytes()
    image_hash = sha256(image_bytes)

    weights = {layer: path.resolve() for layer, path in (
        ("roads", args.road_weights or args.weights),
        ("buildings", args.building_weights or args.weights),
    )}
    checkpoints = dict.fromkeys(weights.values())
    for checkpoint in checkpoints:
        if not checkpoint.is_file():
            raise FileNotFoundError(f"YOLOv8 weights missing at {checkpoint}. See the README for model setup.")

    os.environ.setdefault("YOLO_CONFIG_DIR", str(MODELS / ".ultralytics"))
    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_AUTOINSTALL"] = "false"
    import cv2
    import numpy as np
    from ultralytics import YOLO

    image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"Could not decode {image_name}.")
    height, width = image.shape[:2]
    if (width, height) != (metadata.get("width"), metadata.get("height")):
        raise ValueError("Image dimensions do not match metadata.json. Finish preparing the image and try again.")
    valid_pixels = None
    if metadata.get("crs") == "pixel":
        # The stitcher leaves background outside the panorama as black padding.
        black = np.all(image == 0, axis=2).astype("uint8")
        _, components = cv2.connectedComponents(black)
        border = np.concatenate((components[0], components[-1], components[:, 0], components[:, -1]))
        padding_ids = np.unique(border[border != 0])
        valid_pixels = (~np.isin(components, padding_ids)).astype("uint8")
    scale = min(1, args.imgsz / max(width, height))
    if scale < 1:
        size = (max(1, round(width * scale)), max(1, round(height * scale)))
        image = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
        if valid_pixels is not None:
            valid_pixels = cv2.resize(valid_pixels, size, interpolation=cv2.INTER_NEAREST)
    coordinates = image_coordinates(metadata, image.shape[1], image.shape[0])

    models = {checkpoint: YOLO(str(checkpoint)) for checkpoint in checkpoints}
    metadata_hash = sha256(metadata_bytes)
    layers = {}
    for layer, checkpoint in weights.items():
        model = models[checkpoint]
        if model.task != "segment":
            raise ValueError(f"{checkpoint.name} must be a YOLOv8 segmentation checkpoint.")
        class_ids = [index for index, name in model.names.items()
                     if name.casefold().replace("_", " ").strip() in LABELS[layer]]
        if layer == "roads" and model.names == {0: "item"} and sha256(checkpoint.read_bytes()) == PAVEMENT_SHA256:
            class_ids = [0]
        if not class_ids:
            raise ValueError(f"{checkpoint.name} has no {layer} segmentation class. Found {list(model.names.values())}.")
        layers[layer] = detect_layer(
            model, class_ids, layer, image, valid_pixels, coordinates, image_hash, args, cv2,
        )

    # Publish both layers together, and decline to publish if another job changed the scene.
    if metadata_path.read_bytes() != metadata_bytes or sha256(image_path.read_bytes()) != image_hash:
        raise ValueError("The active image changed during inference. Run YOLOv8 again on the new image.")
    output_path = args.data_dir / "geojson" / OUTPUT_FILE
    output_path.parent.mkdir(parents=True, exist_ok=True)
    result = {
        "engine": ENGINE,
        "image_sha256": image_hash,
        "metadata_sha256": metadata_hash,
        "layers": layers,
    }
    stream = NamedTemporaryFile(dir=output_path.parent, prefix=".yolov8-", suffix=".tmp",
                                mode="w", encoding="utf-8", delete=False)
    temp_path = Path(stream.name)
    try:
        with stream:
            json.dump(result, stream, allow_nan=False)
        temp_path.replace(output_path)
    finally:
        temp_path.unlink(missing_ok=True)
    return {
        "ok": True, "engine": ENGINE, "status": "inferred",
        "roads_detected": len(layers["roads"]["features"]),
        "buildings_detected": len(layers["buildings"]["features"]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=("auto", "yolo"), default="auto",
                        help="Both settings run local YOLOv8 segmentation.")
    parser.add_argument("--data-dir", type=Path, default=Path(os.environ.get("GEOHEX_DATA_DIR") or ROOT / "data"))
    parser.add_argument("--weights", type=Path, default=MODELS / "yolov8_infra.pt",
                        help="Single checkpoint trained on road and building masks.")
    parser.add_argument("--road-weights", type=Path, help="Optional separate road checkpoint.")
    parser.add_argument("--building-weights", type=Path, help="Optional separate building checkpoint.")
    parser.add_argument("--conf", type=float, default=0.25)
    parser.add_argument("--imgsz", type=int, default=1280)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--json-status", action="store_true")
    args = parser.parse_args()
    if not 0 < args.conf <= 1 or args.imgsz < 32:
        parser.error("Use a confidence above 0 and at most 1, and an image size of at least 32.")
    # Preserve the combined-checkpoint convention. Otherwise use the local single-class pair.
    if args.weights == MODELS / "yolov8_infra.pt" and not args.weights.is_file():
        args.road_weights = args.road_weights or MODELS / "yolov8_roads.pt"
        args.building_weights = args.building_weights or MODELS / "yolov8_buildings.pt"
    try:
        result = run_detection(args)
    except ImportError as exc:
        result = {"ok": False, "error": f"Install the YOLOv8 dependencies in the project virtual environment: {exc}"}
    except Exception as exc:
        result = {"ok": False, "error": str(exc)}

    if args.json_status:
        print(json.dumps(result))
    elif result["ok"]:
        print(f"YOLOv8 detected {result['roads_detected']} road surfaces and {result['buildings_detected']} buildings.")
    else:
        print(f"YOLOv8 detection failed: {result['error']}")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
