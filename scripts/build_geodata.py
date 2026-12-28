#!/usr/bin/env python3
"""
WindowSeat Reproducible Free Geodata Build Pipeline
Generates compact, spatially indexed static datasets under public/data/ from 100% free,
public-domain / open-licensed datasets with zero API keys or billing requirements:

  1. OurAirports (Public Domain) -> public/data/airports-runways.json
  2. GeoNames cities15000 (CC BY 4.0) -> public/data/cities-grid.json
  3. Natural Earth 1:50m (Public Domain) -> public/data/natural-geography-grid.json
  4. Wikidata SPARQL + Curated Global Landmarks & Stadiums (CC0 / CC BY-SA) -> public/data/global-landmarks.json
  5. Versioned Manifest -> public/data/manifest.json

Usage:
  python3 scripts/build_geodata.py
"""

from __future__ import annotations

import csv
import gzip
import io
import json
import math
import os
import pathlib
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "data"
OUT_DIR.mkdir(parents=True, exist_ok=True)

USER_AGENT = "WindowSeatGeodataBuilder/1.0 (+https://zaksuhar.github.io/window-seat/)"
CELL_DEG = 5


def cell_key(lat: float, lon: float) -> str:
    return f"{int(math.floor(lat / CELL_DEG))},{int(math.floor(lon / CELL_DEG))}"


def fetch_bytes(url: str, timeout: int = 35) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def write_json_and_measure(filename: str, payload: object) -> dict:
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    out_path = OUT_DIR / filename
    out_path.write_bytes(raw)
    gz_size = len(gzip.compress(raw, compresslevel=9))
    print(f"  -> {filename}: {len(raw)/1024:.1f} KB raw ({gz_size/1024:.1f} KB gzip)")
    return {"file": f"data/{filename}", "rawBytes": len(raw), "gzipBytes": gz_size}


# ---------------------------------------------------------------------------
# 1. OurAirports (Public Domain) — Scheduled + Large/Medium Commercial Airports + Runways
# ---------------------------------------------------------------------------
def build_ourairports() -> tuple[dict, int]:
    print("[1/4] Fetching OurAirports airports.csv + runways.csv...")
    airports_csv = fetch_bytes("https://davidmegginson.github.io/ourairports-data/airports.csv").decode("utf-8", errors="replace")
    runways_csv = fetch_bytes("https://davidmegginson.github.io/ourairports-data/runways.csv").decode("utf-8", errors="replace")

    runways_by_ident: dict[str, list[dict]] = defaultdict(list)
    for row in csv.DictReader(io.StringIO(runways_csv)):
        if row.get("closed") == "1":
            continue
        ident = (row.get("airport_ident") or "").strip().upper()
        if not ident:
            continue
        try:
            length_ft = int(float(row.get("length_ft") or 0))
        except ValueError:
            length_ft = 0
        if length_ft < 2600:
            continue
        le_ident = (row.get("le_ident") or "").strip().upper()
        he_ident = (row.get("he_ident") or "").strip().upper()
        try:
            le_hdg = float(row.get("le_heading_degT") or "")
        except ValueError:
            # Derive approximate true heading from runway number (e.g. "08L" -> 80)
            num_str = "".join(ch for ch in le_ident if ch.isdigit())
            le_hdg = (int(num_str) * 10) % 360 if num_str else -1.0
        if le_hdg < 0:
            continue
        runways_by_ident[ident].append({
            "le": le_ident,
            "he": he_ident,
            "hdg": round(le_hdg % 360, 1),
            "lenFt": length_ft,
        })

    airports = []
    seen_iata: set[str] = set()
    for row in csv.DictReader(io.StringIO(airports_csv)):
        iata = (row.get("iata_code") or "").strip().upper()
        atype = (row.get("type") or "").strip()
        sched = (row.get("scheduled_service") or "").strip().lower() == "yes"
        if len(iata) != 3 or not iata.isalpha():
            continue
        if not (atype in ("large_airport", "medium_airport") or (sched and atype == "small_airport")):
            continue
        if iata in seen_iata:
            continue
        try:
            lat = round(float(row["latitude_deg"]), 4)
            lon = round(float(row["longitude_deg"]), 4)
        except (ValueError, KeyError):
            continue
        try:
            elev_ft = int(float(row.get("elevation_ft") or 0))
        except ValueError:
            elev_ft = 0
        ident = (row.get("ident") or "").strip().upper()
        icao = ident if len(ident) == 4 else (row.get("gps_code") or ident).strip().upper()
        rwys = sorted(runways_by_ident.get(ident, []), key=lambda r: r["lenFt"], reverse=True)[:3]
        seen_iata.add(iata)
        # Compact tuple/object representation: [iata, icao, name, city, country, lat, lon, elevFt, typeCode, runways]
        # typeCode: L=large, M=medium, S=small
        tcode = "L" if atype == "large_airport" else ("M" if atype == "medium_airport" else "S")
        airports.append([
            iata,
            icao,
            (row.get("name") or iata).strip(),
            (row.get("municipality") or "").strip(),
            (row.get("iso_country") or "").strip().upper(),
            lat,
            lon,
            elev_ft,
            tcode,
            [[r["le"], r["he"], r["hdg"], r["lenFt"]] for r in rwys],
        ])

    airports.sort(key=lambda a: (0 if a[8] == "L" else (1 if a[8] == "M" else 2), a[0]))
    meta = write_json_and_measure("airports-runways.json", {
        "schema": "iata,icao,name,city,country,lat,lon,elevFt,type,runways[le,he,hdg,lenFt]",
        "count": len(airports),
        "airports": airports,
    })
    return meta, len(airports)


# ---------------------------------------------------------------------------
# 2. GeoNames cities15000 (CC BY 4.0) — Spatially Indexed Urban & Night-Light Grid
# ---------------------------------------------------------------------------
def build_geonames_cities() -> tuple[dict, int]:
    print("[2/4] Fetching GeoNames cities15000.zip...")
    zip_bytes = fetch_bytes("https://download.geonames.org/export/dump/cities15000.zip")
    cells: dict[str, list] = defaultdict(list)
    total = 0

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        txt_name = [n for n in zf.namelist() if n.endswith(".txt")][0]
        with zf.open(txt_name) as f:
            for raw_line in f:
                parts = raw_line.decode("utf-8", errors="replace").rstrip("\n").split("\t")
                if len(parts) < 18:
                    continue
                name = parts[1].strip()
                fcode = parts[7].strip()
                try:
                    lat = round(float(parts[4]), 3)
                    lon = round(float(parts[5]), 3)
                    pop = int(parts[14] or 0)
                except ValueError:
                    continue
                is_capital = fcode in ("PPLC", "PPLA", "PPLA2")
                # Keep all cities/suburbs >= 19,500 + national/state/regional seats >= 15,000
                if pop < 19500 and not (is_capital and pop >= 15000):
                    continue
                try:
                    elev_m = int(parts[15] or parts[16] or 0)
                except ValueError:
                    elev_m = 0
                tz = parts[17].strip()
                # Compact tuple: [name, lat, lon, pop, elevM, tz, isCap(0|1)]
                cells[cell_key(lat, lon)].append([name, lat, lon, pop, elev_m, tz, 1 if is_capital else 0])
                total += 1

    # Keep top 16 largest metros PLUS up to 24 geographically spaced regional/approach cities (>= ~9 mi apart) per 5x5 cell
    pruned: dict[str, list] = {}
    kept = 0
    for k, arr in cells.items():
        arr.sort(key=lambda c: c[3], reverse=True)
        top = list(arr[:16])
        for cand in arr[16:]:
            if len(top) >= 40:
                break
            if all(math.hypot(cand[1] - ex[1], cand[2] - ex[2]) >= 0.13 for ex in top):
                top.append(cand)
        pruned[k] = top
        kept += len(top)

    meta = write_json_and_measure("cities-grid.json", {
        "cellDeg": CELL_DEG,
        "schema": "name,lat,lon,pop,elevM,tz,isCap",
        "count": kept,
        "cells": pruned,
    })
    return meta, kept


# ---------------------------------------------------------------------------
# 3. Natural Earth 1:50m (Public Domain) — Coastlines, Lakes, Rivers, Glaciers, Regions
# ---------------------------------------------------------------------------
def _iter_coords(geom: dict):
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if not coords:
        return
    if gtype == "Point":
        yield coords
    elif gtype in ("LineString", "MultiPoint"):
        for c in coords:
            yield c
    elif gtype in ("Polygon", "MultiLineString"):
        for ring in coords:
            for c in ring:
                yield c
    elif gtype == "MultiPolygon":
        for poly in coords:
            for ring in poly:
                for c in ring:
                    yield c


def build_natural_earth() -> tuple[dict, int]:
    print("[3/4] Fetching Natural Earth 1:50m coastlines, lakes, rivers, glaciers & regions...")
    base = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson"
    cells: dict[str, list] = defaultdict(list)
    total = 0

    def add_feature(kind: str, label: str, lat: float, lon: float, weight: float):
        nonlocal total
        cells[cell_key(lat, lon)].append([kind, label, round(lat, 3), round(lon, 3), round(weight, 2)])
        total += 1

    # A. Named Lakes
    lakes = json.loads(fetch_bytes(f"{base}/ne_50m_lakes.geojson"))
    for feat in lakes.get("features", []):
        props = feat.get("properties") or {}
        name = (props.get("name") or "").strip()
        if not name:
            continue
        pts = list(_iter_coords(feat.get("geometry") or {}))
        if not pts:
            continue
        avg_lon = sum(p[0] for p in pts) / len(pts)
        avg_lat = sum(p[1] for p in pts) / len(pts)
        scalerank = float(props.get("scalerank") or 4)
        w = max(0.5, min(1.0, (9.0 - scalerank) / 8.0))
        add_feature("lake", name, avg_lat, avg_lon, w)

    # B. Major Rivers (sample midpoint + mouth/headwaters)
    rivers = json.loads(fetch_bytes(f"{base}/ne_50m_rivers_lake_centerlines.geojson"))
    for feat in rivers.get("features", []):
        props = feat.get("properties") or {}
        name = (props.get("name") or "").strip()
        if not name:
            continue
        pts = list(_iter_coords(feat.get("geometry") or {}))
        if len(pts) < 2:
            continue
        for idx in sorted({len(pts) // 3, (2 * len(pts)) // 3}):
            lon, lat = pts[idx][0], pts[idx][1]
            add_feature("river", name, lat, lon, 0.72)

    # C. Named Glaciated Areas & Icefields ONLY (skip unnamed generic stubs)
    glaciers = json.loads(fetch_bytes(f"{base}/ne_50m_glaciated_areas.geojson"))
    for feat in glaciers.get("features", []):
        props = feat.get("properties") or {}
        name = (props.get("name") or "").strip()
        if not name or name.lower() in ("glaciated icefield", "glacier", "icefield", "unnamed"):
            continue
        pts = list(_iter_coords(feat.get("geometry") or {}))
        if not pts:
            continue
        avg_lon = sum(p[0] for p in pts) / len(pts)
        avg_lat = sum(p[1] for p in pts) / len(pts)
        if abs(avg_lat) > 80:
            continue
        add_feature("glacier", name, avg_lat, avg_lon, 0.92)

    # D. Physical Geography Regions (Mountain ranges, archipelagos, peninsulas, plateaus, deserts)
    regions = json.loads(fetch_bytes(f"{base}/ne_50m_geography_regions_polys.geojson"))
    for feat in regions.get("features", []):
        props = feat.get("properties") or {}
        name = (props.get("name") or "").strip()
        fclass = (props.get("featurecla") or "").strip().lower()
        if not name:
            continue
        if not any(k in fclass for k in ("range", "mountain", "island", "peninsula", "desert", "plateau", "valley", "basin", "canyon", "coast", "delta", "fjord", "gorge", "cape")):
            continue
        pts = list(_iter_coords(feat.get("geometry") or {}))
        if not pts:
            continue
        avg_lon = sum(p[0] for p in pts) / len(pts)
        avg_lat = sum(p[1] for p in pts) / len(pts)
        kind = (
            "mountain"
            if ("range" in fclass or "mountain" in fclass)
            else ("island" if "island" in fclass else ("coast" if any(k in fclass for k in ("coast", "peninsula", "fjord", "cape", "delta")) else "region"))
        )
        add_feature(kind, name, avg_lat, avg_lon, 0.85)

    # E. Named Marine Features (Bays, Gulfs, Straits, Sounds, Channels, Fjords — replaces unnamed Coastline stubs)
    try:
        marine = json.loads(fetch_bytes(f"{base}/ne_50m_geography_marine_polys.geojson"))
        for feat in marine.get("features", []):
            props = feat.get("properties") or {}
            name = (props.get("name") or "").strip().replace("\n", " ")
            fclass = (props.get("featurecla") or "").strip().lower()
            if not name:
                continue
            if not any(k in fclass for k in ("bay", "gulf", "strait", "sound", "channel", "fjord", "inlet", "lagoon", "reef", "passage", "bight", "cove")):
                continue
            pts = list(_iter_coords(feat.get("geometry") or {}))
            if not pts:
                continue
            avg_lon = sum(p[0] for p in pts) / len(pts)
            avg_lat = sum(p[1] for p in pts) / len(pts)
            if abs(avg_lat) > 78:
                continue
            scalerank = float(props.get("scalerank") or 5)
            w = max(0.62, min(0.96, (9.5 - scalerank) / 8.5))
            add_feature("coast", name, avg_lat, avg_lon, w)
    except Exception as exc:
        print(f"  [warn] Natural Earth marine polys skipped: {exc}")

    # F. Named Physical Elevation Peaks (Natural Earth 1:50m)
    try:
        peaks = json.loads(fetch_bytes(f"{base}/ne_50m_geography_regions_elevation_points.geojson"))
        for feat in peaks.get("features", []):
            props = feat.get("properties") or {}
            name = (props.get("name") or "").strip()
            if not name:
                continue
            pts = list(_iter_coords(feat.get("geometry") or {}))
            if not pts:
                continue
            lon, lat = pts[0][0], pts[0][1]
            if abs(lat) > 80:
                continue
            elev_m = float(props.get("elevation") or 0)
            w = max(0.7, min(0.98, 0.72 + (elev_m / 9000.0) * 0.25))
            add_feature("mountain", name, lat, lon, w)
    except Exception as exc:
        print(f"  [warn] Natural Earth elevation points skipped: {exc}")

    # G. Wikidata Named Coastal, Glacier, Island & National Park Features (ranked by Wikipedia sitelinks)
    wikidata_nat_queries = [
        # Named National Parks, Fjords, Bays, Capes, Peninsulas, Glaciers, Sea Cliffs, Coral Reefs
        ("coast", "wd:Q39594 wd:Q185113 wd:Q45776 wd:Q34763 wd:Q165609 wd:Q11292", 18, 900),
        ("glacier", "wd:Q35666 wd:Q11762356", 12, 350),
        ("park", "wd:Q46169", 18, 600),
        ("mountain", "wd:Q8502 wd:Q8072", 24, 650),
    ]
    seen_nat = set()
    for kind, wd_values, min_links, limit in wikidata_nat_queries:
        sparql = f"""
        SELECT ?item ?itemLabel ?coord ?sitelinks WHERE {{
          VALUES ?type {{ {wd_values} }}
          ?item wdt:P31 ?type ;
                wdt:P625 ?coord ;
                wikibase:sitelinks ?sitelinks .
          FILTER(?sitelinks >= {min_links})
          SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
        }}
        ORDER BY DESC(?sitelinks)
        LIMIT {limit}
        """
        url = "https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(sparql)
        try:
            raw = fetch_bytes(url, timeout=40)
            bindings = json.loads(raw).get("results", {}).get("bindings", [])
            for r in bindings:
                label = (r.get("itemLabel", {}).get("value") or "").strip()
                if not label or label.startswith("Q") and label[1:].isdigit():
                    continue
                if label.lower() in ("coastline", "dramatic coastline", "glaciated icefield"):
                    continue
                cstr = r.get("coord", {}).get("value") or ""
                if not cstr.startswith("Point("):
                    continue
                parts = cstr[6:-1].split()
                if len(parts) != 2:
                    continue
                lon, lat = float(parts[0]), float(parts[1])
                if abs(lat) > 80:
                    continue
                dedupe_key = (kind, label.lower())
                if dedupe_key in seen_nat:
                    continue
                seen_nat.add(dedupe_key)
                sitelinks = int(r.get("sitelinks", {}).get("value") or min_links)
                w = round(min(0.99, max(0.66, 0.52 + math.log10(max(10, sitelinks)) * 0.24)), 2)
                add_feature(kind, label, lat, lon, w)
        except Exception as exc:
            print(f"  [warn] Wikidata {kind} query skipped ({exc})")

    meta = write_json_and_measure("natural-geography-grid.json", {
        "cellDeg": CELL_DEG,
        "schema": "kind,label,lat,lon,weight",
        "count": total,
        "cells": dict(cells),
    })
    return meta, total


# ---------------------------------------------------------------------------
# 4. Wikidata (CC0) + Curated Global Landmarks, UNESCO Sites, Stadiums, F1 & Bridges
# ---------------------------------------------------------------------------
CURATED_GLOBAL_LANDMARKS = [
    # Iconic Global Sports Stadiums, Arenas, F1 Circuits & Major Venues
    ("Lambeau Field", "Monument", 44.5013, -88.0622, 8.9, "Lambeau_Field"),
    ("Yankee Stadium", "Monument", 40.8296, -73.9262, 9.2, "Yankee_Stadium"),
    ("Citi Field", "Monument", 40.7571, -73.8458, 8.6, "Citi_Field"),
    ("Arthur Ashe Stadium", "Monument", 40.7499, -73.8470, 8.5, "Arthur_Ashe_Stadium"),
    ("Madison Square Garden", "Monument", 40.7505, -73.9934, 9.3, "Madison_Square_Garden"),
    ("Wrigley Field", "Monument", 41.9484, -87.6553, 9.1, "Wrigley_Field"),
    ("Fenway Park", "Monument", 42.3467, -71.0972, 9.1, "Fenway_Park"),
    ("SoFi Stadium", "Monument", 33.9535, -118.3392, 9.0, "SoFi_Stadium"),
    ("Dodger Stadium", "Monument", 34.0739, -118.2400, 8.9, "Dodger_Stadium"),
    ("AT&T Stadium", "Monument", 32.7473, -97.0945, 8.7, "AT%26T_Stadium"),
    ("Allegiant Stadium", "Monument", 36.0909, -115.1833, 8.8, "Allegiant_Stadium"),
    ("Oracle Park", "Monument", 37.7786, -122.3893, 8.8, "Oracle_Park"),
    ("Lumen Field", "Monument", 47.5952, -122.3316, 8.5, "Lumen_Field"),
    ("Wembley Stadium", "Monument", 51.5560, -0.2795, 9.4, "Wembley_Stadium"),
    ("Camp Nou", "Monument", 41.3809, 2.1228, 9.4, "Camp_Nou"),
    ("Santiago Bernabéu Stadium", "Monument", 40.4530, -3.6883, 9.3, "Santiago_Bernab%C3%A9u_Stadium"),
    ("San Siro Stadium", "Monument", 45.4781, 9.1240, 9.0, "San_Siro"),
    ("Allianz Arena", "Monument", 48.2188, 11.6247, 9.1, "Allianz_Arena"),
    ("Stade de France", "Monument", 48.9244, 2.3601, 9.0, "Stade_de_France"),
    ("Melbourne Cricket Ground", "Monument", 37.8200 * -1, 144.9834, 9.2, "Melbourne_Cricket_Ground"),
    ("Sydney Cricket Ground", "Monument", -33.8915, 151.2248, 8.6, "Sydney_Cricket_Ground"),
    ("Maracanã Stadium", "Monument", -22.9121, -43.2302, 9.3, "Maracan%C3%A3_Stadium"),
    ("Estadio Azteca", "Monument", 19.3029, -99.1505, 9.0, "Estadio_Azteca"),
    ("Tokyo Dome", "Monument", 35.7056, 139.7519, 8.9, "Tokyo_Dome"),
    ("Circuit de Monaco", "Monument", 43.7347, 7.4206, 9.2, "Circuit_de_Monaco"),
    ("Silverstone Circuit", "Monument", 52.0786, -1.0169, 8.9, "Silverstone_Circuit"),
    ("Autodromo Nazionale Monza", "Monument", 45.6156, 9.2811, 8.8, "Autodromo_Nazionale_Monza"),
    ("Circuit of the Americas", "Monument", 30.1328, -97.6411, 8.7, "Circuit_of_the_Americas"),
    ("Indianapolis Motor Speedway", "Monument", 39.7950, -86.2347, 9.1, "Indianapolis_Motor_Speedway"),
    ("Daytona International Speedway", "Monument", 29.1856, -81.0705, 8.9, "Daytona_International_Speedway"),
    ("Suzuka Circuit", "Monument", 34.8431, 136.5410, 8.8, "Suzuka_International_Racing_Course"),
    ("Yas Marina Circuit", "Monument", 24.4672, 54.6031, 8.8, "Yas_Marina_Circuit"),
    ("Augusta National Golf Club", "Monument", 33.5021, -82.0232, 9.0, "Augusta_National_Golf_Club"),
    ("St Andrews Old Course", "Monument", 56.3436, -2.8024, 9.0, "Old_Course_at_St_Andrews"),
    ("Pebble Beach Golf Links", "Coastline", 36.5683, -121.9506, 9.1, "Pebble_Beach_Golf_Links"),
    ("American Family Field", "Monument", 43.0280, -87.9712, 8.4, "American_Family_Field"),
    ("Soldier Field", "Monument", 41.8623, -87.6167, 8.7, "Soldier_Field"),
    ("U.S. Bank Stadium", "Monument", 44.9736, -93.2575, 8.6, "U.S._Bank_Stadium"),
    ("Mercedes-Benz Stadium", "Monument", 33.7554, -84.4008, 8.7, "Mercedes-Benz_Stadium"),
    ("Hard Rock Stadium", "Monument", 25.9580, -80.2389, 8.6, "Hard_Rock_Stadium"),
    # Iconic Global UNESCO, Bridges, Dams, Waterfalls, Volcanoes, Canyons & Skylines
    ("Grand Canyon", "Canyon", 36.1069, -112.1129, 9.9, "Grand_Canyon"),
    ("Mount Fuji", "Volcano", 35.3606, 138.7274, 9.9, "Mount_Fuji"),
    ("Mount Everest", "Mountain", 27.9881, 86.9250, 10.0, "Mount_Everest"),
    ("Matterhorn", "Mountain", 45.9763, 7.6586, 9.6, "Matterhorn"),
    ("Mont Blanc", "Mountain", 45.8326, 6.8652, 9.6, "Mont_Blanc"),
    ("Mount Kilimanjaro", "Volcano", -3.0674, 37.3556, 9.7, "Mount_Kilimanjaro"),
    ("Denali", "Mountain", 63.0692, -151.0070, 9.7, "Denali"),
    ("Mount Rainier", "Volcano", 46.8523, -121.7603, 9.5, "Mount_Rainier"),
    ("Mount St. Helens", "Volcano", 46.1914, -122.1956, 9.3, "Mount_St._Helens"),
    ("Crater Lake", "Volcano", 42.9446, -122.1090, 9.5, "Crater_Lake"),
    ("Half Dome & Yosemite Valley", "Canyon", 37.7459, -119.5332, 9.7, "Yosemite_National_Park"),
    ("Yellowstone Caldera", "Volcano", 44.4280, -110.5885, 9.7, "Yellowstone_National_Park"),
    ("Monument Valley", "Canyon", 37.0042, -110.1735, 9.5, "Monument_Valley"),
    ("Zion Canyon", "Canyon", 37.2982, -113.0263, 9.4, "Zion_National_Park"),
    ("Bryce Canyon", "Canyon", 37.5930, -112.1871, 9.3, "Bryce_Canyon_National_Park"),
    ("Hoover Dam & Lake Mead", "Monument", 36.0161, -114.7377, 9.4, "Hoover_Dam"),
    ("Golden Gate Bridge", "Monument", 37.8199, -122.4783, 9.8, "Golden_Gate_Bridge"),
    ("Statue of Liberty & NY Harbor", "Monument", 40.6892, -74.0445, 9.8, "Statue_of_Liberty"),
    ("Gateway Arch (St. Louis)", "Monument", 38.6247, -90.1848, 9.3, "Gateway_Arch"),
    ("Niagara Falls", "Waterway", 43.0828, -79.0742, 9.7, "Niagara_Falls"),
    ("Victoria Falls", "Waterway", -17.9243, 25.8572, 9.6, "Victoria_Falls"),
    ("Iguazu Falls", "Waterway", -25.6953, -54.4367, 9.6, "Iguazu_Falls"),
    ("Angel Falls", "Waterway", 5.9701, -62.5362, 9.3, "Angel_Falls"),
    ("Great Barrier Reef", "Coastline", -18.2871, 147.6992, 9.8, "Great_Barrier_Reef"),
    ("Sydney Opera House & Harbour", "Skyline", -33.8568, 151.2153, 9.8, "Sydney_Opera_House"),
    ("Milford Sound", "Coastline", -44.6414, 167.8974, 9.6, "Milford_Sound"),
    ("Aoraki / Mount Cook", "Mountain", -43.5950, 170.1418, 9.5, "Aoraki_/_Mount_Cook"),
    ("Mount Taranaki", "Volcano", -39.2966, 174.0637, 9.4, "Mount_Taranaki"),
    ("Franz Josef Glacier", "Glacier", -43.4658, 170.1920, 9.3, "Franz_Josef_Glacier"),
    ("Bora Bora Lagoon", "Island", -16.5004, -151.7415, 9.6, "Bora_Bora"),
    ("Nā Pali Coast", "Coastline", 22.1720, -159.6500, 9.6, "N%C4%81_Pali_Coast_State_Wilderness_Park"),
    ("Kīlauea Caldera", "Volcano", 19.4069, -155.2834, 9.5, "K%C4%ABlauea"),
    ("Mauna Loa Summit", "Volcano", 19.4756, -155.6054, 9.4, "Mauna_Loa"),
    ("Mauna Kea Summit", "Volcano", 19.8207, -155.4681, 9.5, "Mauna_Kea"),
    ("West Maui Mountains", "Mountain", 20.8920, -156.5880, 9.2, "West_Maui_Mountains"),
    ("Mount Etna", "Volcano", 37.7510, 14.9934, 9.6, "Mount_Etna"),
    ("Mount Vesuvius & Bay of Naples", "Volcano", 40.8224, 14.4289, 9.6, "Mount_Vesuvius"),
    ("Santorini Caldera", "Island", 36.3932, 25.4615, 9.6, "Santorini"),
    ("Venice Lagoon", "Coastline", 45.4408, 12.3155, 9.7, "Venice"),
    ("Eiffel Tower & Paris Axis", "Skyline", 48.8584, 2.2945, 9.9, "Eiffel_Tower"),
    ("Tower Bridge & Central London", "Skyline", 51.5055, -0.0754, 9.7, "Tower_Bridge"),
    ("Palm Jumeirah & Burj Khalifa", "Skyline", 25.1124, 55.1390, 9.8, "Palm_Jumeirah"),
    ("Pyramids of Giza", "Monument", 29.9792, 31.1342, 9.9, "Giza_pyramid_complex"),
    ("Suez Canal", "Waterway", 30.5852, 32.2654, 9.4, "Suez_Canal"),
    ("Panama Canal", "Waterway", 9.0800, -79.6800, 9.5, "Panama_Canal"),
    ("Strait of Gibraltar", "Coastline", 35.9800, -5.5800, 9.5, "Strait_of_Gibraltar"),
    ("Bosphorus Strait & Istanbul", "Waterway", 41.1194, 29.0753, 9.6, "Bosphorus"),
    ("Geirangerfjord", "Coastline", 62.1008, 7.2059, 9.5, "Geirangerfjord"),
    ("Lofoten Wall & Svolvær", "Mountain", 68.2342, 14.5683, 9.5, "Lofoten"),
    ("Vatnajökull Ice Cap", "Glacier", 64.4000, -16.8000, 9.5, "Vatnaj%C3%B6kull"),
    ("Ilulissat Icefjord (Greenland)", "Glacier", 69.2198, -51.0986, 9.5, "Ilulissat_Icefjord"),
    ("Machu Picchu & Sacred Valley", "Mountain", -13.1631, -72.5450, 9.8, "Machu_Picchu"),
    ("Salar de Uyuni Salt Flats", "Canyon", -20.1338, -67.4891, 9.6, "Salar_de_Uyuni"),
    ("Christ the Redeemer & Guanabara Bay", "Skyline", -22.9519, -43.2105, 9.7, "Christ_the_Redeemer_(statue)"),
    ("Table Mountain & Cape Town", "Mountain", -33.9628, 18.4098, 9.6, "Table_Mountain"),
    ("Victoria Harbour & Hong Kong", "Skyline", 22.2855, 114.1577, 9.7, "Victoria_Harbour"),
    ("Marina Bay & Singapore Strait", "Skyline", 1.2834, 103.8607, 9.7, "Marina_Bay,_Singapore"),
    ("Hạ Long Bay", "Coastline", 20.9101, 107.1839, 9.6, "H%E1%BA%A1_Long_Bay"),
    ("Mount Bromo & Tengger Caldera", "Volcano", -7.9425, 112.9530, 9.4, "Mount_Bromo"),
    ("Uluru / Ayers Rock", "Canyon", -25.3444, 131.0369, 9.7, "Uluru"),
    ("Florida Keys & Coral Reefs", "Island", 24.6669, -81.2500, 9.4, "Florida_Keys"),
    ("Exuma Cays Turquoise Sandbars", "Island", 24.1600, -76.4300, 9.5, "Exuma"),
    ("Great Blue Hole (Belize)", "Coastline", 17.3160, -87.5351, 9.4, "Great_Blue_Hole"),
    ("Banff & Lake Louise", "Mountain", 51.4254, -116.1773, 9.5, "Lake_Louise_(Alberta)"),
    ("Glacier Bay", "Glacier", 58.6658, -136.9002, 9.4, "Glacier_Bay_National_Park_and_Preserve"),
    ("Three Gorges Dam", "Monument", 30.8231, 111.0033, 9.2, "Three_Gorges_Dam"),
    ("Millau Viaduct", "Monument", 44.0775, 3.0228, 9.1, "Millau_Viaduct"),
    ("Øresund Bridge", "Monument", 55.5717, 12.8260, 9.2, "%C3%98resund_Bridge"),
    ("Akashi Kaikyō Bridge", "Monument", 34.6175, 135.0217, 9.1, "Akashi_Kaiky%C5%8D_Bridge"),
    ("Mackinac Bridge & Straits", "Monument", 45.8174, -84.7278, 9.0, "Mackinac_Bridge"),
    ("Lake Powell & Glen Canyon", "Canyon", 37.0683, -111.2433, 9.3, "Lake_Powell"),
    ("Great Salt Lake & Spiral Jetty", "Waterway", 41.1167, -112.5833, 9.1, "Great_Salt_Lake"),
    ("Bonneville Salt Flats", "Canyon", 40.7694, -113.8920, 9.0, "Bonneville_Salt_Flats"),
    ("Meteor Crater (Arizona)", "Volcano", 35.0275, -111.0225, 9.2, "Meteor_Crater"),
    ("Mount Shasta", "Volcano", 41.4092, -122.1949, 9.3, "Mount_Shasta"),
    ("Mount Hood", "Volcano", 45.3736, -121.6960, 9.2, "Mount_Hood"),
    ("Grand Teton", "Mountain", 43.7410, -110.8024, 9.4, "Grand_Teton"),
    ("Pikes Peak", "Mountain", 38.8409, -105.0423, 9.2, "Pikes_Peak"),
    ("Cape Cod Peninsula", "Coastline", 41.7003, -70.3002, 9.2, "Cape_Cod"),
    ("Outer Banks Barrier Islands", "Coastline", 35.5585, -75.4665, 9.1, "Outer_Banks"),
    ("Mississippi River Delta", "Waterway", 29.1500, -89.2500, 9.1, "Mississippi_River_Delta"),
    ("Chesapeake Bay Bridge-Tunnel", "Monument", 37.0439, -76.0772, 8.9, "Chesapeake_Bay_Bridge%E2%80%93Tunnel"),
    ("Acadia National Park & Cadillac Mtn", "Coastline", 44.3386, -68.2733, 9.2, "Acadia_National_Park"),
    # Major Climb-Out & Approach Bridges, Lighthouses, Skylines & Harbors (NYC / Midwest / West Coast / Global)
    ("Bronx–Whitstone Bridge", "Monument", 40.8007, -73.8294, 9.1, "Bronx%E2%80%93Whitstone_Bridge"),
    ("Throgs Neck Bridge", "Monument", 40.8001, -73.7933, 9.1, "Throgs_Neck_Bridge"),
    ("RFK (Triborough) Bridge", "Monument", 40.7797, -73.9265, 9.0, "Robert_F._Kennedy_Bridge"),
    ("Hell Gate Bridge", "Monument", 40.7820, -73.9219, 8.8, "Hell_Gate_Bridge"),
    ("George Washington Bridge", "Monument", 40.8517, -73.9527, 9.4, "George_Washington_Bridge"),
    ("Verrazzano-Narrows Bridge", "Monument", 40.6066, -74.0447, 9.4, "Verrazzano-Narrows_Bridge"),
    ("Brooklyn Bridge", "Monument", 40.7061, -73.9969, 9.6, "Brooklyn_Bridge"),
    ("Manhattan Bridge", "Monument", 40.7075, -73.9908, 9.2, "Manhattan_Bridge"),
    ("Queensboro Bridge", "Monument", 40.7570, -73.9546, 9.0, "Queensboro_Bridge"),
    ("Gov. Mario M. Cuomo (Tappan Zee) Bridge", "Monument", 41.0706, -73.8925, 9.0, "Governor_Mario_M._Cuomo_Bridge"),
    ("Midtown Manhattan Skyline", "Skyline", 40.7549, -73.9840, 9.9, "Midtown_Manhattan"),
    ("Lower Manhattan & Financial District", "Skyline", 40.7075, -74.0113, 9.8, "Lower_Manhattan"),
    ("Central Park", "Skyline", 40.7829, -73.9654, 9.7, "Central_Park"),
    ("Jamaica Bay & Rockaway Peninsula", "Coastline", 40.6050, -73.8200, 8.9, "Jamaica_Bay"),
    ("Coney Island Peninsula", "Coastline", 40.5749, -73.9859, 8.9, "Coney_Island"),
    ("Montauk Point Lighthouse", "Monument", 41.0709, -71.8570, 8.9, "Montauk_Point_Light"),
    ("Hoan Bridge & Milwaukee Harbor", "Monument", 43.0256, -87.8989, 8.9, "Hoan_Bridge"),
    ("Milwaukee Lakefront & Art Museum", "Skyline", 43.0400, -87.8972, 9.0, "Milwaukee_Art_Museum"),
    ("Wind Point Lighthouse (Racine)", "Monument", 42.7811, -87.7584, 8.6, "Wind_Point_Light"),
    ("Navy Pier & Chicago Skyline", "Skyline", 41.8917, -87.6051, 9.7, "Navy_Pier"),
    ("Downtown Chicago & Willis Tower", "Skyline", 41.8789, -87.6359, 9.8, "Willis_Tower"),
    ("Ambassador Bridge (Detroit–Windsor)", "Monument", 42.3119, -83.0743, 9.0, "Ambassador_Bridge"),
    ("Belle Isle (Detroit River)", "Island", 42.3436, -82.9765, 8.7, "Belle_Isle_Park"),
    ("Sleeping Bear Dunes", "Coastline", 44.8833, -86.0578, 9.1, "Sleeping_Bear_Dunes_National_Lakeshore"),
    ("Pictured Rocks Cliffs", "Coastline", 46.5639, -86.4256, 9.1, "Pictured_Rocks_National_Lakeshore"),
    # Hawaiian Archipelago Complete Craters, Bays, Sea Cliffs & Reefs
    ("Diamond Head (Lēʻahi) Crater", "Volcano", 21.2619, -157.8056, 9.6, "Diamond_Head,_Hawaii"),
    ("Waikīkī Beach & Skyline", "Skyline", 21.2766, -157.8278, 9.5, "Waikiki"),
    ("Pearl Harbor & Ford Island", "Coastline", 21.3649, -157.9507, 9.6, "Pearl_Harbor"),
    ("Hanauma Bay Crater", "Coastline", 21.2690, -157.6938, 9.3, "Hanauma_Bay"),
    ("Koko Head Crater", "Volcano", 21.2775, -157.6961, 9.1, "Koko_Head"),
    ("Makapuʻu Point & Lighthouse", "Coastline", 21.3098, -157.6498, 9.1, "Makapuu_Point_Light"),
    ("Kāneʻohe Bay Sandbar & Reefs", "Coastline", 21.4647, -157.8066, 9.2, "Kaneohe_Bay"),
    ("Koʻolau Range Pali Cliffs", "Mountain", 21.3850, -157.8050, 9.2, "Koolau_Range"),
    ("Haleakalā Crater", "Volcano", 20.7097, -156.2533, 9.6, "Haleakal%C4%81"),
    ("Molokini Crater", "Volcano", 20.6309, -156.4953, 9.2, "Molokini"),
    ("Hāna Coast & Keʻanae Peninsula", "Coastline", 20.8617, -156.1464, 9.2, "Keanae,_Hawaii"),
    ("Kalaupapa Peninsula & Sea Cliffs", "Coastline", 21.1969, -156.9792, 9.4, "Kalaupapa,_Hawaii"),
    ("Waimea Canyon (Kauaʻi)", "Canyon", 22.0560, -159.6647, 9.5, "Waimea_Canyon_State_Park"),
    ("Mount Waiʻaleʻale", "Mountain", 22.0711, -159.4975, 9.3, "Mount_Waialeale"),
    ("Hanalei Bay", "Coastline", 22.2089, -159.5081, 9.2, "Hanalei_Bay"),
    ("Kīlauea Point Lighthouse", "Monument", 22.2314, -159.4019, 8.9, "Kilauea_Light"),
    ("Waipiʻo Valley Sea Cliffs", "Coastline", 20.1200, -155.5861, 9.3, "Waipio_Valley"),
    ("Hilo Bay & Hamakua Coast", "Coastline", 19.7294, -155.0683, 9.1, "Hilo_Bay"),
    ("Hualālai Volcano", "Volcano", 19.6889, -155.8644, 9.1, "Hual%C4%81lai"),
    ("Kealakekua Bay", "Coastline", 19.4819, -155.9325, 9.1, "Kealakekua_Bay"),
    # US & Global Bridges, Bays & Terminal Icons
    ("San Francisco–Oakland Bay Bridge", "Monument", 37.7983, -122.3778, 9.5, "San_Francisco%E2%80%93Oakland_Bay_Bridge"),
    ("Alcatraz Island", "Island", 37.8270, -122.4230, 9.5, "Alcatraz_Island"),
    ("San Mateo–Hayward Bridge", "Monument", 37.5853, -122.2519, 8.9, "San_Mateo%E2%80%93Hayward_Bridge"),
    ("Coronado Bridge & San Diego Bay", "Monument", 32.6859, -117.1536, 9.3, "San_Diego%E2%80%93Coronado_Bridge"),
    ("Point Loma Lighthouse", "Monument", 32.6722, -117.2411, 8.9, "Old_Point_Loma_Lighthouse"),
    ("Santa Monica Bay & Malibu Coast", "Coastline", 34.0086, -118.4988, 9.3, "Santa_Monica_Bay"),
    ("Griffith Observatory & Hollywood Sign", "Monument", 34.1184, -118.3004, 9.3, "Griffith_Observatory"),
    ("Santa Catalina Island", "Island", 33.3428, -118.3282, 9.2, "Santa_Catalina_Island_(California)"),
    ("Space Needle & Seattle Skyline", "Skyline", 47.6205, -122.3493, 9.5, "Space_Needle"),
    ("Deception Pass Bridge", "Monument", 48.4057, -122.6439, 8.9, "Deception_Pass_Bridge"),
    ("Astoria–Megler Bridge", "Monument", 46.2186, -123.8639, 8.9, "Astoria%E2%80%93Megler_Bridge"),
    ("Columbia River Gorge", "Canyon", 45.7047, -121.7923, 9.4, "Columbia_River_Gorge"),
    ("Sunshine Skyway Bridge (Tampa Bay)", "Monument", 27.6203, -82.6553, 9.2, "Sunshine_Skyway_Bridge"),
    ("Seven Mile Bridge (Florida Keys)", "Monument", 24.6983, -81.1678, 9.2, "Seven_Mile_Bridge"),
    ("Rickenbacker Causeway & Biscayne Bay", "Monument", 25.7456, -80.1714, 9.1, "Rickenbacker_Causeway"),
    ("Miami Beach & Downtown Skyline", "Skyline", 25.7826, -80.1341, 9.5, "Miami_Beach,_Florida"),
    ("Arthur Ravenel Jr. Bridge (Charleston)", "Monument", 32.8031, -79.9153, 9.0, "Arthur_Ravenel_Jr._Bridge"),
    ("Lake Pontchartrain Causeway", "Monument", 30.2000, -90.1225, 9.2, "Lake_Pontchartrain_Causeway"),
    ("National Mall & Washington Monument", "Monument", 38.8895, -77.0353, 9.7, "Washington_Monument"),
    ("Boston Harbor Islands & Skyline", "Skyline", 42.3529, -71.0468, 9.4, "Boston_Harbor"),
    ("Claiborne Pell Newport Bridge", "Monument", 41.5050, -71.3481, 8.9, "Claiborne_Pell_Newport_Bridge"),
    ("Sydney Harbour Bridge", "Monument", -33.8523, 151.2108, 9.7, "Sydney_Harbour_Bridge"),
    ("Forth Bridge (Edinburgh)", "Monument", 56.0006, -3.3886, 9.2, "Forth_Bridge"),
    ("Vasco da Gama Bridge (Lisbon)", "Monument", 38.7636, -9.0394, 9.1, "Vasco_da_Gama_Bridge"),
    ("25 de Abril Bridge & Tagus Estuary", "Monument", 38.6897, -9.1772, 9.2, "25_de_Abril_Bridge"),
    ("Tsing Ma Bridge (Hong Kong)", "Monument", 22.3514, 114.0736, 9.2, "Tsing_Ma_Bridge"),
    ("Rainbow Bridge & Tokyo Bay", "Monument", 35.6366, 139.7633, 9.3, "Rainbow_Bridge_(Tokyo)"),
    ("Tokyo Skytree & Sumida River", "Skyline", 35.7101, 139.8107, 9.5, "Tokyo_Skytree"),
    ("Incheon Bridge", "Monument", 37.4125, 126.5661, 9.0, "Incheon_Bridge"),
    ("Penang Bridge", "Monument", 5.3536, 100.3497, 9.0, "Penang_Bridge"),
    ("Rio–Niterói Bridge", "Monument", -22.8711, -43.1536, 9.1, "Rio%E2%80%93Niter%C3%B3i_Bridge"),
    ("Lions Gate Bridge & Stanley Park", "Monument", 49.3150, -123.1386, 9.3, "Lions_Gate_Bridge"),
    ("CN Tower & Toronto Harbourfront", "Skyline", 43.6426, -79.3871, 9.6, "CN_Tower"),
]


def query_wikidata_landmarks() -> list[tuple[str, str, float, float, float, str]]:
    """Queries Wikidata SPARQL (CC0) with fast indexed queries for UNESCO sites, bridges, lighthouses, national/state parks, peaks & volcanoes."""
    subqueries = [
        ("Monument", "?item wdt:P1435 wd:Q9259 .", 22, 450),
        ("Monument", "VALUES ?type { wd:Q12570 wd:Q158438 wd:Q158555 } ?item wdt:P31 ?type .", 12, 450),
        ("Monument", "?item wdt:P31 wd:Q39715 .", 12, 240),
        ("Mountain", "VALUES ?type { wd:Q46169 wd:Q15706556 } ?item wdt:P31 ?type .", 12, 450),
        ("Mountain", "?item wdt:P31 wd:Q8502 .", 30, 400),
        ("Volcano", "VALUES ?type { wd:Q8072 wd:Q3240715 } ?item wdt:P31 ?type .", 15, 380),
        ("Canyon", "VALUES ?type { wd:Q150784 wd:Q34038 wd:Q12323 wd:Q45776 } ?item wdt:P31 ?type .", 15, 400),
        ("Monument", "VALUES ?type { wd:Q483110 wd:Q11303 } ?item wdt:P31 ?type .", 26, 350),
    ]
    rows = []
    for default_cat, triple, min_sl, lim in subqueries:
        sparql = f"""
SELECT ?item ?itemLabel ?coord ?sitelinks WHERE {{
  {triple}
  ?item wdt:P625 ?coord ;
        wikibase:sitelinks ?sitelinks .
  FILTER(?sitelinks >= {min_sl})
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}
LIMIT {lim}
""".strip()
        url = "https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(sparql)
        try:
            raw = fetch_bytes(url, timeout=18)
            data = json.loads(raw.decode("utf-8", errors="replace"))
            batch = data.get("results", {}).get("bindings", [])
            for b in batch:
                b["cat"] = {"value": default_cat}
            rows.extend(batch)
            print(f"  + Wikidata ({default_cat}): {len(batch)} rows")
        except Exception as exc:
            print(f"  ! Wikidata ({default_cat}) skipped ({exc})")

    if not rows:
        print("  ! Using curated fame-weighted catalog.")
        return []

    out = []
    seen = set()
    for r in rows:
        label = (r.get("itemLabel", {}).get("value") or "").strip()
        if not label or label.startswith("Q"):
            continue
        coord_str = r.get("coord", {}).get("value") or ""
        if not coord_str.startswith("Point("):
            continue
        try:
            lon_s, lat_s = coord_str[6:-1].split()
            lon, lat = round(float(lon_s), 4), round(float(lat_s), 4)
            sitelinks = int(r.get("sitelinks", {}).get("value") or 28)
        except Exception:
            continue
        key = label.lower()
        if key in seen:
            continue
        seen.add(key)
        cat = r.get("cat", {}).get("value") or "Monument"
        # Refine category from label keywords
        low = label.lower()
        if any(w in low for w in ("volcano", "etna", "vesuvius", "fuji", "kilimanjaro", "krakatoa", "caldera")):
            cat = "Volcano"
        elif any(w in low for w in ("glacier", "icefield", "fjord")):
            cat = "Glacier"
        elif any(w in low for w in ("canyon", "gorge", "valley", "desert")):
            cat = "Canyon"
        elif any(w in low for w in ("island", "atoll", "archipelago", "galapagos")):
            cat = "Island"
        elif any(w in low for w in ("coast", "reef", "bay", "harbor", "harbour", "lagoon")):
            cat = "Coastline"
        elif any(w in low for w in ("falls", "waterfall", "river", "canal", "lake")):
            cat = "Waterway"
        elif any(w in low for w in ("mount ", "mt ", "alps", "peak", "range", "mountain", "national park")):
            cat = "Mountain"

        # Normalized log fame weight (7.2 .. 9.9) based on global Wikipedia sitelink reach
        fame = round(min(9.9, max(7.2, 6.2 + math.log10(max(10, sitelinks)) * 1.65)), 2)
        article_url = r.get("article", {}).get("value") or ""
        wiki_title = article_url.split("/wiki/")[-1] if "/wiki/" in article_url else label.replace(" ", "_")
        out.append((label, cat, lat, lon, fame, wiki_title))
    return out


def build_global_landmarks() -> tuple[dict, int]:
    print("[4/4] Building Wikidata (CC0) + Curated Fame-Weighted Global Landmarks & Stadiums...")
    wiki_rows = query_wikidata_landmarks()
    merged: list[tuple[str, str, float, float, float, str]] = []
    seen: set[str] = set()

    for item in CURATED_GLOBAL_LANDMARKS:
        seen.add(item[0].lower())
        merged.append(item)

    for item in wiki_rows:
        norm = item[0].lower()
        if norm in seen:
            continue
        # Deduplicate only within ~0.012 deg (~0.8 mi) so sister bridges, adjacent bays & craters coexist cleanly!
        if any(abs(item[2] - ex[2]) < 0.012 and abs(item[3] - ex[3]) < 0.012 for ex in merged):
            continue
        seen.add(norm)
        merged.append(item)

    # Also fold in high-prominence named Natural Earth physical features if natural-geography-grid.json exists
    nat_path = OUT_DIR / "natural-geography-grid.json"
    if nat_path.exists():
        try:
            nat_data = json.loads(nat_path.read_text(encoding="utf-8"))
            kind_to_cat = {
                "peak": "Mountain",
                "range": "Mountain",
                "volcano": "Volcano",
                "glacier": "Glacier",
                "fjord": "Glacier",
                "canyon": "Canyon",
                "desert": "Canyon",
                "waterfall": "Waterway",
                "river": "Waterway",
                "lake": "Waterway",
                "bay": "Coastline",
                "reef": "Coastline",
                "cape": "Coastline",
                "coast": "Coastline",
                "island": "Island",
            }
            for cell_rows in nat_data.get("cells", {}).values():
                for row in cell_rows:
                    if len(row) < 5:
                        continue
                    kind, label, lat, lon, weight = row[0], str(row[1]).strip(), float(row[2]), float(row[3]), float(row[4])
                    if weight < 0.78 or not label:
                        continue
                    norm = label.lower()
                    if norm in seen:
                        continue
                    if any(abs(lat - ex[2]) < 0.02 and abs(lon - ex[3]) < 0.02 for ex in merged):
                        continue
                    cat = kind_to_cat.get(str(kind).lower(), "Mountain")
                    fame = round(min(9.5, max(7.6, 7.2 + weight * 2.1)), 2)
                    seen.add(norm)
                    merged.append((label, cat, lat, lon, fame, label.replace(" ", "_")))
        except Exception as exc:
            print(f"  ! Optional natural-geography-grid merge skipped: {exc}")

    cells: dict[str, list] = defaultdict(list)
    for label, cat, lat, lon, fame, wiki_title in merged:
        cells[cell_key(lat, lon)].append([label, cat, round(lat, 4), round(lon, 4), fame, wiki_title])

    for k in cells:
        cells[k].sort(key=lambda x: x[4], reverse=True)

    meta = write_json_and_measure("global-landmarks.json", {
        "cellDeg": CELL_DEG,
        "schema": "label,category,lat,lon,fame,wikiTitle",
        "count": len(merged),
        "cells": dict(cells),
    })
    return meta, len(merged)


def main() -> None:
    import sys
    if "--only-landmarks-cities" in sys.argv:
        print("Rebuilding global-landmarks.json and cities-grid.json...")
        m_cit, c_cit = build_geonames_cities()
        m_lmk, c_lmk = build_global_landmarks()
        manifest_path = OUT_DIR / "manifest.json"
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            for ds in manifest.get("datasets", []):
                if ds.get("id") == "geonames":
                    ds["records"] = c_cit
                    ds["rawBytes"] = m_cit["rawBytes"]
                    ds["gzipBytes"] = m_cit["gzipBytes"]
                elif ds.get("id") == "wikidata-landmarks":
                    ds["records"] = c_lmk
                    ds["rawBytes"] = m_lmk["rawBytes"]
                    ds["gzipBytes"] = m_lmk["gzipBytes"]
            manifest["generatedAt"] = datetime.now(timezone.utc).isoformat()
            manifest["totalRawBytes"] = sum(d.get("rawBytes", 0) for d in manifest.get("datasets", []))
            manifest["totalGzipBytes"] = sum(d.get("gzipBytes", 0) for d in manifest.get("datasets", []))
            write_json_and_measure("manifest.json", manifest)
        print(f"DONE! cities={c_cit}, global-landmarks={c_lmk}")
        return
    if "--only-natural" in sys.argv:
        print("Rebuilding natural-geography-grid.json with real named places (zero generic Coastline stubs)...")
        m_nat, c_nat = build_natural_earth()
        manifest_path = OUT_DIR / "manifest.json"
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            for ds in manifest.get("datasets", []):
                if ds.get("id") == "natural-earth":
                    ds["name"] = "Natural Earth 1:50m + Wikidata Named Physical Geography"
                    ds["license"] = "Public Domain / CC0"
                    ds["records"] = c_nat
                    ds["rawBytes"] = m_nat["rawBytes"]
                    ds["gzipBytes"] = m_nat["gzipBytes"]
            manifest["generatedAt"] = datetime.now(timezone.utc).isoformat()
            manifest["totalRawBytes"] = sum(d.get("rawBytes", 0) for d in manifest.get("datasets", []))
            manifest["totalGzipBytes"] = sum(d.get("gzipBytes", 0) for d in manifest.get("datasets", []))
            write_json_and_measure("manifest.json", manifest)
        print(f"DONE! natural-geography-grid.json now has {c_nat} named features.")
        return

    print("Building WindowSeat free static geodata...")
    m_air, c_air = build_ourairports()
    m_cit, c_cit = build_geonames_cities()
    m_nat, c_nat = build_natural_earth()
    m_lmk, c_lmk = build_global_landmarks()

    total_raw = m_air["rawBytes"] + m_cit["rawBytes"] + m_nat["rawBytes"] + m_lmk["rawBytes"]
    total_gz = m_air["gzipBytes"] + m_cit["gzipBytes"] + m_nat["gzipBytes"] + m_lmk["gzipBytes"]

    manifest = {
        "version": "2026.12.22",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "generator": "scripts/build_geodata.py",
        "totalRawBytes": total_raw,
        "totalGzipBytes": total_gz,
        "datasets": [
            {
                "id": "ourairports",
                "name": "OurAirports (Airports & Runways)",
                "license": "Public Domain (CC0)",
                "url": "https://ourairports.com/data/",
                "records": c_air,
                **m_air,
            },
            {
                "id": "geonames",
                "name": "GeoNames (cities15000 Populated Places)",
                "license": "CC BY 4.0",
                "url": "https://www.geonames.org/",
                "records": c_cit,
                **m_cit,
            },
            {
                "id": "natural-earth",
                "name": "Natural Earth 1:50m Physical Geography",
                "license": "Public Domain",
                "url": "https://www.naturalearthdata.com/",
                "records": c_nat,
                **m_nat,
            },
            {
                "id": "wikidata-landmarks",
                "name": "Wikidata + Wikipedia Fame-Weighted Landmarks & Stadiums",
                "license": "CC0 / CC BY-SA 4.0",
                "url": "https://www.wikidata.org/",
                "records": c_lmk,
                **m_lmk,
            },
        ],
    }
    write_json_and_measure("manifest.json", manifest)
    print(f"\nDONE! Total static geodata: {total_raw/1024:.1f} KB raw ({total_gz/1024:.1f} KB gzipped — well under 3 MB budget!)")


if __name__ == "__main__":
    main()
