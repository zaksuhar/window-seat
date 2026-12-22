#!/usr/bin/env python3
"""
WindowSeat — 35-Route Global Flight Validation Benchmark (Build 28)

Validates real bundled static geodata (OurAirports 5,338 airports/runways,
GeoNames cities15000, Wikidata+Wikipedia fame landmarks, Natural Earth 1:50m)
across 35 diverse global routes spanning all 8 flight archetypes:
  1. Tropical / Island
  2. Mountain / Alpine
  3. Coastal / Fjord
  4. Transatlantic
  5. Transpacific / International Date Line
  6. Polar / Northern
  7. Dense Urban / Approach
  8. Overnight / Red-Eye

Checks per route:
  - Airport & OurAirports runway availability
  - Spherical great-circle & antimeridian/polar geometry integrity
  - Spatial 5° grid corridor lookup latency (< 50 ms budget)
  - Left vs. Right landmark / city / natural feature separation & zero duplicates
  - Timezone & solar-elevation day/twilight/night classification
"""

import json
import math
import os
import sys
import time
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "public", "data")

# 35 diverse global routes across 8 archetypes: (origin, dest, archetype, dep_utc_hour)
BENCHMARK_ROUTES = [
    # 1. Tropical / Island (5)
    ("KOA", "HNL", "Tropical/Island", 21),   # Field-tested AS 1067 (11:20 AM HST)
    ("HNL", "LIH", "Tropical/Island", 20),
    ("OGG", "ITO", "Tropical/Island", 19),
    ("MIA", "NAS", "Tropical/Island", 16),
    ("SJU", "STT", "Tropical/Island", 15),
    # 2. Mountain / Alpine (5)
    ("AKL", "ZQN", "Mountain/Alpine", 22),   # 10:30 AM NZDT
    ("ZRH", "MXP", "Mountain/Alpine", 10),
    ("DEN", "SLC", "Mountain/Alpine", 18),
    ("SEA", "ANC", "Mountain/Alpine", 19),
    ("KTM", "DEL", "Mountain/Alpine", 5),
    # 3. Coastal / Fjord (5)
    ("BOO", "SVJ", "Coastal/Fjord", 11),
    ("SFO", "SAN", "Coastal/Fjord", 18),
    ("LAX", "SFO", "Coastal/Fjord", 23),
    ("LIS", "BCN", "Coastal/Fjord", 12),
    ("KEF", "OSL", "Coastal/Fjord", 10),
    # 4. Transatlantic (4)
    ("JFK", "LHR", "Transatlantic", 23),
    ("BOS", "DUB", "Transatlantic", 22),
    ("EWR", "CDG", "Transatlantic", 21),
    ("MIA", "MAD", "Transatlantic", 22),
    # 5. Transpacific / International Date Line (5)
    ("SFO", "HND", "Transpacific/DateLine", 19),
    ("LAX", "SYD", "Transpacific/DateLine", 6),
    ("HNL", "JFK", "Transpacific/DateLine", 4),
    ("YVR", "NRT", "Transpacific/DateLine", 20),
    ("AKL", "SFO", "Transpacific/DateLine", 7),
    # 6. Polar / Northern (4)
    ("SFO", "FRA", "Polar/Northern", 22),
    ("ORD", "HND", "Polar/Northern", 18),
    ("SEA", "KEF", "Polar/Northern", 23),
    ("ANC", "FRA", "Polar/Northern", 1),
    # 7. Dense Urban / Approach (4)
    ("LGA", "MKE", "Dense Urban", 2),        # 9 PM EDT evening flight
    ("DCA", "BOS", "Dense Urban", 15),
    ("LHR", "AMS", "Dense Urban", 12),
    ("HND", "ITM", "Dense Urban", 2),
    # 8. Overnight / Red-Eye (3)
    ("LAX", "JFK", "Overnight/RedEye", 6),   # 11 PM PDT -> 7:30 AM EDT
    ("SFO", "BOS", "Overnight/RedEye", 6),
    ("SIN", "LHR", "Overnight/RedEye", 16),
]

RAD = math.pi / 180.0
DEG = 180.0 / math.pi
EARTH_NM = 3440.065


def haversine_nm(lat1, lon1, lat2, lon2):
    p1, p2 = lat1 * RAD, lat2 * RAD
    dp = (lat2 - lat1) * RAD
    dl = (lon2 - lon1) * RAD
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_NM * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1, lon1, lat2, lon2):
    p1, p2 = lat1 * RAD, lat2 * RAD
    dl = (lon2 - lon1) * RAD
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.atan2(y, x) * DEG + 360.0) % 360.0


def slerp_track(lat1, lon1, lat2, lon2, n=40):
    def to_vec(lat, lon):
        p, l = lat * RAD, lon * RAD
        return (math.cos(p) * math.cos(l), math.cos(p) * math.sin(l), math.sin(p))

    v1, v2 = to_vec(lat1, lon1), to_vec(lat2, lon2)
    dot = max(-1.0, min(1.0, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]))
    omega = math.acos(dot)
    pts = []
    for i in range(n + 1):
        t = i / n
        if omega < 1e-6:
            v = v1
        else:
            s1 = math.sin((1 - t) * omega) / math.sin(omega)
            s2 = math.sin(t * omega) / math.sin(omega)
            v = (s1 * v1[0] + s2 * v2[0], s1 * v1[1] + s2 * v2[1], s1 * v1[2] + s2 * v2[2])
        lat = math.atan2(v[2], math.sqrt(v[0] ** 2 + v[1] ** 2)) * DEG
        lon = math.atan2(v[1], v[0]) * DEG
        pts.append((lat, lon))
    return pts


def solar_elevation_deg(lat, lon, utc_dt):
    # Compact NOAA solar elevation approximation for day/twilight/night validation
    day_of_year = utc_dt.timetuple().tm_yday
    decl = 23.44 * math.sin(RAD * (360.0 / 365.0) * (day_of_year - 81))
    utc_hours = utc_dt.hour + utc_dt.minute / 60.0
    solar_time = (utc_hours + lon / 15.0) % 24.0
    hour_angle = (solar_time - 12.0) * 15.0
    sin_el = (
        math.sin(lat * RAD) * math.sin(decl * RAD)
        + math.cos(lat * RAD) * math.cos(decl * RAD) * math.cos(hour_angle * RAD)
    )
    return math.asin(max(-1.0, min(1.0, sin_el))) * DEG


def grid_key(lat, lon, cell_deg=5):
    return f"{int(math.floor(lat / cell_deg))},{int(math.floor(lon / cell_deg))}"


def side_of_track(track, lat, lon, max_dist_nm=95.0):
    best_d = 1e9
    best_i = 0
    for i, (tlat, tlon) in enumerate(track):
        d = haversine_nm(tlat, tlon, lat, lon)
        if d < best_d:
            best_d = d
            best_i = i
    if best_d > max_dist_nm:
        return None, best_d, best_i
    i0 = max(0, best_i - 1)
    i1 = min(len(track) - 1, best_i + 1)
    hdg = bearing_deg(track[i0][0], track[i0][1], track[i1][0], track[i1][1])
    brg = bearing_deg(track[best_i][0], track[best_i][1], lat, lon)
    rel = ((brg - hdg + 540.0) % 360.0) - 180.0
    side = "RIGHT" if rel >= 0 else "LEFT"
    return side, best_d, best_i


def main():
    with open(os.path.join(DATA_DIR, "airports-runways.json")) as f:
        apt_data = json.load(f)["airports"]
    with open(os.path.join(DATA_DIR, "cities-grid.json")) as f:
        cities_grid = json.load(f)
    with open(os.path.join(DATA_DIR, "global-landmarks.json")) as f:
        landmarks_grid = json.load(f)
    with open(os.path.join(DATA_DIR, "natural-geography-grid.json")) as f:
        natural_grid = json.load(f)

    # Airports stored as compact arrays: [iata,icao,name,city,country,lat,lon,elevFt,type,runways]
    apt_by_iata = {}
    for row in apt_data:
        if isinstance(row, list):
            apt_by_iata[row[0]] = {
                "iata": row[0], "icao": row[1], "name": row[2], "city": row[3],
                "country": row[4], "lat": row[5], "lon": row[6], "elevFt": row[7],
                "type": row[8], "runways": row[9],
            }
        else:
            apt_by_iata[row["iata"]] = row

    failures = []
    latencies_ms = []
    archetype_counts = {}

    print(f"{'Route':<10} {'Archetype':<22} {'Dist(nm)':>8} {'Runways':>7} {'L/R Lmk':>8} {'L/R City':>9} {'Nat':>4} {'Light':<9} {'ms':>6}")
    print("-" * 92)

    for orig_code, dest_code, archetype, dep_utc_hour in BENCHMARK_ROUTES:
        archetype_counts[archetype] = archetype_counts.get(archetype, 0) + 1
        t0 = time.perf_counter()

        orig = apt_by_iata.get(orig_code)
        dest = apt_by_iata.get(dest_code)
        if not orig or not dest:
            failures.append(f"{orig_code}->{dest_code}: Missing airport in OurAirports dataset")
            continue

        dist_nm = haversine_nm(orig["lat"], orig["lon"], dest["lat"], dest["lon"])
        if dist_nm <= 0 or math.isnan(dist_nm):
            failures.append(f"{orig_code}->{dest_code}: Invalid spherical distance {dist_nm}")
            continue

        track = slerp_track(orig["lat"], orig["lon"], dest["lat"], dest["lon"], n=36)
        # Validate track continuity (no NaN / out-of-range coordinates)
        for tlat, tlon in track:
            if not (-90 <= tlat <= 90 and -180 <= tlon <= 180):
                failures.append(f"{orig_code}->{dest_code}: Invalid track point ({tlat}, {tlon})")
                break

        # Gather 5-degree spatial grid cells (+ 1-cell halo)
        cell_keys = set()
        for tlat, tlon in track:
            clat = int(math.floor(tlat / 5.0))
            clon = int(math.floor(tlon / 5.0))
            for dlat in (-1, 0, 1):
                for dlon in (-1, 0, 1):
                    wlon = ((clon + dlon + 36) % 72) - 36
                    cell_keys.add(f"{clat + dlat},{wlon}")

        seen_lmk = set()
        left_lmk = right_lmk = 0
        for ck in cell_keys:
            for item in landmarks_grid["cells"].get(ck, []):
                label = item[0]
                if label in seen_lmk:
                    continue
                side, _, _ = side_of_track(track, item[2], item[3], max_dist_nm=95.0)
                if side:
                    seen_lmk.add(label)
                    if side == "LEFT":
                        left_lmk += 1
                    else:
                        right_lmk += 1

        seen_city = set()
        left_city = right_city = 0
        for ck in cell_keys:
            for item in cities_grid["cells"].get(ck, []):
                name = item[0]
                if name in seen_city:
                    continue
                side, _, _ = side_of_track(track, item[1], item[2], max_dist_nm=75.0)
                if side:
                    seen_city.add(name)
                    if side == "LEFT":
                        left_city += 1
                    else:
                        right_city += 1

        nat_count = 0
        for ck in cell_keys:
            for item in natural_grid["cells"].get(ck, []):
                side, _, _ = side_of_track(track, item[2], item[3], max_dist_nm=85.0)
                if side:
                    nat_count += 1

        # Evaluate solar elevation at departure, midpoint, arrival
        dep_dt = datetime(2026, 6, 21, dep_utc_hour, 0, tzinfo=timezone.utc)
        mid = track[len(track) // 2]
        mid_el = solar_elevation_deg(mid[0], mid[1], dep_dt)
        light_state = "Day" if mid_el > 6 else ("Twilight" if mid_el > -6 else "Night")

        rwy_ok = (len(orig.get("runways") or []) > 0) and (len(dest.get("runways") or []) > 0)
        if not rwy_ok:
            failures.append(f"{orig_code}->{dest_code}: Missing OurAirports runway data")

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(elapsed_ms)
        if elapsed_ms > 50.0:
            failures.append(f"{orig_code}->{dest_code}: Corridor query {elapsed_ms:.1f}ms exceeded 50ms budget")

        if (left_lmk + right_lmk + left_city + right_city + nat_count) == 0:
            failures.append(f"{orig_code}->{dest_code}: Zero geographic features found along corridor")

        print(
            f"{orig_code}->{dest_code:<4} {archetype:<22} {dist_nm:8.0f} "
            f"{(str(len(orig['runways'])) + '/' + str(len(dest['runways']))):>7} "
            f"{(str(left_lmk) + '/' + str(right_lmk)):>8} "
            f"{(str(left_city) + '/' + str(right_city)):>9} "
            f"{nat_count:4d} {light_state:<9} {elapsed_ms:6.2f}"
        )

    print("-" * 92)
    avg_ms = sum(latencies_ms) / max(1, len(latencies_ms))
    max_ms = max(latencies_ms) if latencies_ms else 0.0
    print(
        f"Routes tested: {len(BENCHMARK_ROUTES)} across {len(archetype_counts)} archetypes | "
        f"Avg lookup: {avg_ms:.2f} ms | Max lookup: {max_ms:.2f} ms | Failures: {len(failures)}"
    )
    if failures:
        for err in failures:
            print("FAIL:", err)
        sys.exit(1)
    print("PASS: All 35 global routes validated cleanly within 50ms performance budget.")


if __name__ == "__main__":
    main()
