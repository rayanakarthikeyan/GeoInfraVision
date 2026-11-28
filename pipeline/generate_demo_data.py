"""
GeoHex (GeoInfraVision) — Offline Demo Orthomosaic & GeoJSON Generator
Generates a pixel-aligned 1600x1200 aerial drone orthomosaic PNG and matching
GeoJSON layers (wards, roads, buildings, drainage_buffer, complaints) in data/.
Uses only the Python standard library so it works 100% offline with zero dependencies.
"""

import json
import math
import os
import random
import struct
import zlib

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORTHO_DIR = os.path.join(BASE_DIR, "data", "orthomosaics")
GEOJSON_DIR = os.path.join(BASE_DIR, "data", "geojson")

# Geographic bounding box: [south, west] to [north, east]
SOUTH, WEST = 17.3800, 78.4700
NORTH, EAST = 17.3920, 78.4860
WIDTH, HEIGHT = 1200, 900


def geo_to_px(lng: float, lat: float) -> tuple[float, float]:
    x = (lng - WEST) / (EAST - WEST) * WIDTH
    y = (NORTH - lat) / (NORTH - SOUTH) * HEIGHT
    return x, y


def write_png(filepath: str, width: int, height: int, rgb_bytes: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)  # filter type 0
        start = y * stride
        raw.extend(rgb_bytes[start : start + stride])

    compressed = zlib.compress(bytes(raw), level=6)
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    with open(filepath, "wb") as f:
        f.write(png)


def draw_filled_poly(buf: bytearray, pts: list[tuple[float, float]], color: tuple[int, int, int], jitter: int = 4, rng=None):
    if not pts:
        return
    min_x = max(0, int(min(p[0] for p in pts)))
    max_x = min(WIDTH - 1, int(max(p[0] for p in pts)) + 1)
    min_y = max(0, int(min(p[1] for p in pts)))
    max_y = min(HEIGHT - 1, int(max(p[1] for p in pts)) + 1)
    n = len(pts)
    r, g, b = color
    for y in range(min_y, max_y + 1):
        intersections = []
        for i in range(n):
            x1, y1 = pts[i]
            x2, y2 = pts[(i + 1) % n]
            if (y1 <= y < y2) or (y2 <= y < y1):
                ix = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
                intersections.append(ix)
        intersections.sort()
        for k in range(0, len(intersections) - 1, 2):
            x_start = max(min_x, int(math.ceil(intersections[k])))
            x_end = min(max_x, int(math.floor(intersections[k + 1])))
            for x in range(x_start, x_end + 1):
                idx = (y * WIDTH + x) * 3
                if jitter and rng:
                    d = rng.randint(-jitter, jitter)
                    buf[idx] = max(0, min(255, r + d))
                    buf[idx + 1] = max(0, min(255, g + d))
                    buf[idx + 2] = max(0, min(255, b + d))
                else:
                    buf[idx] = r
                    buf[idx + 1] = g
                    buf[idx + 2] = b


def draw_thick_line(buf: bytearray, p1: tuple[float, float], p2: tuple[float, float], thickness: float, color: tuple[int, int, int]):
    x1, y1 = p1
    x2, y2 = p2
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length == 0:
        return
    ux, uy = -dy / length * (thickness / 2.0), dx / length * (thickness / 2.0)
    poly = [(x1 + ux, y1 + uy), (x2 + ux, y2 + uy), (x2 - ux, y2 - uy), (x1 - ux, y1 - uy)]
    draw_filled_poly(buf, poly, color, jitter=0)


def make_rect_poly(cx: float, cy: float, w_deg: float, h_deg: float, angle_deg: float = 0.0) -> list[list[float]]:
    rad = math.radians(angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    hw, hh = w_deg / 2.0, h_deg / 2.0
    corners = [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]
    ring = []
    for dx, dy in corners:
        rx = dx * ca - dy * sa
        ry = dx * sa + dy * ca
        ring.append([round(cx + rx, 6), round(cy + ry, 6)])
    ring.append(ring[0])
    return ring


def main():
    os.makedirs(ORTHO_DIR, exist_ok=True)
    os.makedirs(GEOJSON_DIR, exist_ok=True)
    rng = random.Random(42)

    # 1. Define 3 Municipal Wards
    wards = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "ward_id": "WARD-14",
                    "ward_name": "Ward 14 - Rajiv Nagar",
                    "population": 12400,
                    "zone": "North-West Zone",
                    "threshold_km_per_1000": 2.5,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[78.4700, 17.3855], [78.4780, 17.3855], [78.4780, 17.3920], [78.4700, 17.3920], [78.4700, 17.3855]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "ward_id": "WARD-21",
                    "ward_name": "Ward 21 - Shanti Colony",
                    "population": 4200,
                    "zone": "North-East Zone",
                    "threshold_km_per_1000": 2.5,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[78.4780, 17.3855], [78.4860, 17.3855], [78.4860, 17.3920], [78.4780, 17.3920], [78.4780, 17.3855]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "ward_id": "WARD-08",
                    "ward_name": "Ward 08 - Canal View Basti",
                    "population": 9800,
                    "zone": "South Zone",
                    "threshold_km_per_1000": 2.5,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[78.4700, 17.3800], [78.4860, 17.3800], [78.4860, 17.3855], [78.4700, 17.3855], [78.4700, 17.3800]]],
                },
            },
        ],
    }

    # 2. Drainage Buffer Zone (30m buffer around stormwater canal)
    drainage_buffer = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": "DRAIN-BUF-01",
                    "name": "Primary Stormwater Nala (30m No-Build Buffer)",
                    "buffer_meters": 30,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[
                        [78.4705, 17.3886],
                        [78.4735, 17.3874],
                        [78.4765, 17.3858],
                        [78.4790, 17.3836],
                        [78.4825, 17.3812],
                        [78.4820, 17.3806],
                        [78.4784, 17.3830],
                        [78.4759, 17.3852],
                        [78.4729, 17.3868],
                        [78.4700, 17.3880],
                        [78.4705, 17.3886],
                    ]],
                },
            }
        ],
    }

    # 3. Roads (LineStrings)
    road_specs = [
        # Ward 14 (sparse)
        ("RD-101", "Rajiv Nagar Main Rd", "WARD-14", "asphalt", 0.94, [[78.4704, 17.3905], [78.4776, 17.3905]]),
        ("RD-102", "Link Lane 1", "WARD-14", "unpaved", 0.86, [[78.4720, 17.3916], [78.4720, 17.3860]]),
        ("RD-103", "Link Lane 2", "WARD-14", "asphalt", 0.91, [[78.4755, 17.3915], [78.4755, 17.3862]]),
        ("RD-104", "West Cross Rd", "WARD-14", "unpaved", 0.82, [[78.4706, 17.3870], [78.4775, 17.3870]]),
        # Ward 21 (dense grid -> ADEQUATE for 4,200 pop)
        ("RD-201", "Shanti Ave North", "WARD-21", "asphalt", 0.96, [[78.4783, 17.3910], [78.4856, 17.3910]]),
        ("RD-202", "Shanti Ave Central", "WARD-21", "asphalt", 0.95, [[78.4783, 17.3892], [78.4856, 17.3892]]),
        ("RD-203", "Shanti Ave South", "WARD-21", "concrete", 0.93, [[78.4783, 17.3874], [78.4856, 17.3874]]),
        ("RD-204", "Shanti Market Rd", "WARD-21", "asphalt", 0.94, [[78.4783, 17.3860], [78.4856, 17.3860]]),
        ("RD-205", "East Grid 1", "WARD-21", "asphalt", 0.92, [[78.4792, 17.3917], [78.4792, 17.3858]]),
        ("RD-206", "East Grid 2", "WARD-21", "concrete", 0.91, [[78.4812, 17.3917], [78.4812, 17.3858]]),
        ("RD-207", "East Grid 3", "WARD-21", "asphalt", 0.95, [[78.4832, 17.3917], [78.4832, 17.3858]]),
        ("RD-208", "East Grid 4", "WARD-21", "asphalt", 0.90, [[78.4850, 17.3917], [78.4850, 17.3858]]),
        # Ward 08 (South)
        ("RD-301", "Canal Bypass Rd", "WARD-08", "asphalt", 0.93, [[78.4705, 17.3845], [78.4854, 17.3845]]),
        ("RD-302", "Basti Main Rd", "WARD-08", "unpaved", 0.84, [[78.4705, 17.3820], [78.4854, 17.3820]]),
        ("RD-303", "South Feeder 1", "WARD-08", "asphalt", 0.89, [[78.4730, 17.3852], [78.4730, 17.3804]]),
        ("RD-304", "South Feeder 2", "WARD-08", "unpaved", 0.81, [[78.4775, 17.3852], [78.4775, 17.3804]]),
        ("RD-305", "South Feeder 3", "WARD-08", "asphalt", 0.88, [[78.4838, 17.3852], [78.4838, 17.3804]]),
    ]

    roads = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": rid,
                    "name": name,
                    "ward_id": wid,
                    "surface": surf,
                    "confidence": conf,
                    "source": "ai_yolo",
                    "review_status": "pending",
                },
                "geometry": {"type": "LineString", "coordinates": coords},
            }
            for rid, name, wid, surf, conf, coords in road_specs
        ],
    }

    # 4. Buildings (Polygons) — including deliberate drainage buffer encroachments
    bldg_specs = [
        # Ward 14
        ("BLD-101", "WARD-14", "residential", 0.93, 78.4712, 17.3911, 0.00038, 0.00028, 0),
        ("BLD-102", "WARD-14", "residential", 0.91, 78.4728, 17.3910, 0.00034, 0.00026, 4),
        ("BLD-103", "WARD-14", "commercial", 0.95, 78.4744, 17.3911, 0.00046, 0.00030, 0),
        ("BLD-104", "WARD-14", "residential", 0.88, 78.4765, 17.3911, 0.00035, 0.00025, -3),
        ("BLD-105", "WARD-14", "residential", 0.90, 78.4711, 17.3895, 0.00036, 0.00026, 0),
        ("BLD-106", "WARD-14", "shed", 0.79, 78.4742, 17.3894, 0.00030, 0.00022, 5),
        ("BLD-107", "WARD-14", "residential", 0.89, 78.4766, 17.3893, 0.00038, 0.00028, 0),
        # Encroaching buildings on DRAIN-BUF-01 in Ward 14!
        ("BLD-108", "WARD-14", "shed", 0.84, 78.4732, 17.3872, 0.00036, 0.00026, -15),
        ("BLD-109", "WARD-14", "residential", 0.87, 78.4761, 17.3856, 0.00034, 0.00025, -20),
        # Ward 21 (neat blocks)
        ("BLD-201", "WARD-21", "residential", 0.96, 78.4799, 17.3901, 0.00040, 0.00030, 0),
        ("BLD-202", "WARD-21", "residential", 0.94, 78.4804, 17.3901, 0.00036, 0.00028, 0),
        ("BLD-203", "WARD-21", "commercial", 0.95, 78.4822, 17.3901, 0.00048, 0.00032, 0),
        ("BLD-204", "WARD-21", "residential", 0.92, 78.4841, 17.3901, 0.00040, 0.00030, 0),
        ("BLD-205", "WARD-21", "residential", 0.93, 78.4801, 17.3883, 0.00040, 0.00028, 0),
        ("BLD-206", "WARD-21", "commercial", 0.91, 78.4822, 17.3883, 0.00044, 0.00030, 0),
        ("BLD-207", "WARD-21", "residential", 0.94, 78.4841, 17.3883, 0.00040, 0.00028, 0),
        ("BLD-208", "WARD-21", "residential", 0.90, 78.4801, 17.3867, 0.00038, 0.00026, 0),
        ("BLD-209", "WARD-21", "residential", 0.92, 78.4822, 17.3867, 0.00040, 0.00026, 0),
        ("BLD-210", "WARD-21", "commercial", 0.95, 78.4841, 17.3867, 0.00044, 0.00028, 0),
        # Ward 08
        ("BLD-301", "WARD-08", "residential", 0.88, 78.4718, 17.3836, 0.00038, 0.00028, 0),
        ("BLD-302", "WARD-08", "residential", 0.85, 78.4746, 17.3835, 0.00040, 0.00028, 6),
        ("BLD-303", "WARD-08", "commercial", 0.90, 78.4763, 17.3835, 0.00042, 0.00030, 0),
        # Encroaching building in Ward 08!
        ("BLD-304", "WARD-08", "shed", 0.81, 78.4788, 17.3833, 0.00035, 0.00025, -22),
        ("BLD-305", "WARD-08", "residential", 0.89, 78.4810, 17.3834, 0.00040, 0.00028, 0),
        ("BLD-306", "WARD-08", "residential", 0.87, 78.4720, 17.3812, 0.00038, 0.00026, 0),
        ("BLD-307", "WARD-08", "residential", 0.86, 78.4752, 17.3812, 0.00040, 0.00028, 0),
        ("BLD-308", "WARD-08", "commercial", 0.91, 78.4847, 17.3834, 0.00044, 0.00030, 0),
    ]

    buildings = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": bid,
                    "ward_id": wid,
                    "structure_type": stype,
                    "confidence": conf,
                    "source": "ai_grounding_dino",
                    "review_status": "pending",
                },
                "geometry": {"type": "Polygon", "coordinates": [make_rect_poly(cx, cy, w, h, ang)]},
            }
            for bid, wid, stype, conf, cx, cy, w, h, ang in bldg_specs
        ],
    }

    # 5. Citizen Complaints (Points)
    complaints = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": "CMP-01",
                    "category": "Waterlogging",
                    "description": "Severe monsoon waterlogging near unpaved Link Lane 1",
                    "ward_id": "WARD-14",
                    "severity": "High",
                    "reported_date": "2026-11-18",
                },
                "geometry": {"type": "Point", "coordinates": [78.4721, 17.3885]},
            },
            {
                "type": "Feature",
                "properties": {
                    "id": "CMP-02",
                    "category": "Drainage Blockage",
                    "description": "Illegal shed obstructing stormwater nala flow",
                    "ward_id": "WARD-14",
                    "severity": "Critical",
                    "reported_date": "2026-11-21",
                },
                "geometry": {"type": "Point", "coordinates": [78.4733, 17.3872]},
            },
            {
                "type": "Feature",
                "properties": {
                    "id": "CMP-03",
                    "category": "Unpaved Road",
                    "description": "Mud road impassable for ambulance access",
                    "ward_id": "WARD-14",
                    "severity": "High",
                    "reported_date": "2026-11-23",
                },
                "geometry": {"type": "Point", "coordinates": [78.4748, 17.3870]},
            },
            {
                "type": "Feature",
                "properties": {
                    "id": "CMP-04",
                    "category": "Broken Culvert",
                    "description": "Damaged culvert at Basti Main Rd crossing",
                    "ward_id": "WARD-08",
                    "severity": "High",
                    "reported_date": "2026-11-24",
                },
                "geometry": {"type": "Point", "coordinates": [78.4775, 17.3821]},
            },
            {
                "type": "Feature",
                "properties": {
                    "id": "CMP-05",
                    "category": "Streetlight Outage",
                    "description": "3 LED poles non-functional near Shanti Market Rd",
                    "ward_id": "WARD-21",
                    "severity": "Low",
                    "reported_date": "2026-11-25",
                },
                "geometry": {"type": "Point", "coordinates": [78.4832, 17.3861]},
            },
        ],
    }

    # Save GeoJSON files
    for fname, data in [
        ("wards.geojson", wards),
        ("roads.geojson", roads),
        ("buildings.geojson", buildings),
        ("drainage_buffer.geojson", drainage_buffer),
        ("complaints.geojson", complaints),
    ]:
        with open(os.path.join(GEOJSON_DIR, fname), "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

    # 6. Render realistic aerial drone orthomosaic PNG
    print("Rendering 1200x900 aerial drone orthomosaic...")
    buf = bytearray(WIDTH * HEIGHT * 3)
    # Textured earthy/vegetated terrain background
    for y in range(HEIGHT):
        for x in range(WIDTH):
            idx = (y * WIDTH + x) * 3
            patch = math.sin(x * 0.015) * math.cos(y * 0.018) * 14 + math.sin((x + y) * 0.04) * 7
            n = rng.randint(-6, 6)
            # Mix of dry grass/earth and green vegetation patches
            buf[idx] = max(0, min(255, int(112 + patch + n)))
            buf[idx + 1] = max(0, min(255, int(124 + patch * 1.1 + n)))
            buf[idx + 2] = max(0, min(255, int(92 + patch * 0.6 + n)))

    # Draw green vegetation clusters
    for _ in range(38):
        vx, vy = rng.randint(20, WIDTH - 20), rng.randint(20, HEIGHT - 20)
        r_px = rng.randint(14, 34)
        pts = [
            (vx + r_px * math.cos(a), vy + r_px * math.sin(a))
            for a in [i * math.pi / 5 for i in range(10)]
        ]
        draw_filled_poly(buf, pts, (72, 108, 62), jitter=10, rng=rng)

    # Draw Drainage Canal (dark water + concrete banks)
    buf_pts = [geo_to_px(c[0], c[1]) for c in drainage_buffer["features"][0]["geometry"]["coordinates"][0]]
    draw_filled_poly(buf, buf_pts, (86, 104, 88), jitter=4, rng=rng)
    canal_center = [
        geo_to_px(78.4702, 17.3883),
        geo_to_px(78.4732, 17.3871),
        geo_to_px(78.4762, 17.3855),
        geo_to_px(78.4787, 17.3833),
        geo_to_px(78.4822, 17.3809),
    ]
    for i in range(len(canal_center) - 1):
        draw_thick_line(buf, canal_center[i], canal_center[i + 1], 11, (38, 68, 84))

    # Draw Roads (asphalt = dark grey, unpaved = sandy brown, concrete = light grey)
    for feat in roads["features"]:
        coords = feat["geometry"]["coordinates"]
        surf = feat["properties"]["surface"]
        col = (64, 68, 74) if surf == "asphalt" else ((156, 134, 106) if surf == "unpaved" else (142, 146, 150))
        w_px = 14 if surf == "asphalt" else 11
        for i in range(len(coords) - 1):
            draw_thick_line(buf, geo_to_px(*coords[i]), geo_to_px(*coords[i + 1]), w_px, col)

    # Draw Buildings (rooftops with subtle shadows)
    roof_colors = {
        "residential": (182, 168, 154),
        "commercial": (146, 162, 178),
        "shed": (164, 118, 92),
    }
    for feat in buildings["features"]:
        ring = feat["geometry"]["coordinates"][0]
        stype = feat["properties"]["structure_type"]
        px_pts = [geo_to_px(p[0], p[1]) for p in ring[:-1]]
        shadow_pts = [(x + 4, y + 4) for x, y in px_pts]
        draw_filled_poly(buf, shadow_pts, (46, 50, 44), jitter=0)
        draw_filled_poly(buf, px_pts, roof_colors.get(stype, (175, 170, 165)), jitter=5, rng=rng)

    ortho_path = os.path.join(ORTHO_DIR, "ward_orthomosaic.png")
    write_png(ortho_path, WIDTH, HEIGHT, buf)

    meta = {
        "name": "Municipal Drone Survey — Sector 4 (Orthomosaic)",
        "image_file": "ward_orthomosaic.png",
        "width": WIDTH,
        "height": HEIGHT,
        "bounds": [[SOUTH, WEST], [NORTH, EAST]],
        "gsd_cm": 12.5,
        "captured_at": "2026-11-26T09:45:00+05:30",
        "drone_model": "DJI Mavic 3 Enterprise (RTK)",
        "image_count": 64,
    }
    with open(os.path.join(ORTHO_DIR, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    print(f"Generated orthomosaic at {ortho_path} and 5 GeoJSON files in {GEOJSON_DIR}")


if __name__ == "__main__":
    main()
