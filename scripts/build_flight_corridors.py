#!/usr/bin/env python3
"""
Window Seat — Global Real Flight Corridors & FAA Preferred Routes Builder

Builds tiny per-route corridor JSON files under <out-dir>/corridors/{ORIG}-{DEST}.json
from two 100% free, commercially reusable data sources:
  1. adsb.lol daily globe history archives (ODbL — credit adsb.lol)
     - Captures 80+ curated global scenic/popular routes (160+ directional pairs across
       North America, Europe, Asia-Pacific, Latin America, Middle East & Africa)
       PLUS auto-discovers the top N most-flown commercial routes worldwide
     - Rejects incomplete, diverted, implausible-speed, and wrong-endpoint legs
     - Resamples each clean leg onto 41 uniform arc-length stations
     - Computes median centerline, 85th-percentile lateral corridor spread (nm),
       and dominant takeoff / landing runway heading clusters
  2. FAA Preferred IFR Routes database (public domain):
     https://www.fly.faa.gov/rmt/data_file/prefroutes_db.csv

Outputs are saved into the GitHub Actions cache / deploy artifact (never committed to git)
and fetched lazily one 2–3 KB file at a time for the active flight only.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import math
import statistics
import tarfile
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from build_flight_routes import (
    AirportIndex,
    MultiUrlStream,
    USER_AGENT,
    discover_release_tar_urls,
    haversine_nm,
)

FAA_PREF_ROUTES_URL = "https://www.fly.faa.gov/rmt/data_file/prefroutes_db.csv"

# Curated global scenic & major hub routes (automatically expanded in both directions)
_CURATED_UNDIRECTED_ROUTES: List[Tuple[str, str]] = [
    # US & Canada scenic & trunk corridors
    ("JFK", "SEA"), ("LAX", "SEA"), ("SFO", "SEA"), ("JFK", "LAX"), ("JFK", "SFO"),
    ("EWR", "SFO"), ("EWR", "LAX"), ("BOS", "SFO"), ("BOS", "LAX"), ("DCA", "SFO"),
    ("IAD", "SFO"), ("IAD", "LAX"), ("ORD", "SEA"), ("ORD", "SFO"), ("ORD", "LAX"),
    ("ORD", "DEN"), ("DEN", "SFO"), ("DEN", "SEA"), ("DEN", "LAX"), ("DEN", "LAS"),
    ("DEN", "JAC"), ("DEN", "ASE"), ("SLC", "SEA"), ("SLC", "SFO"), ("SLC", "JAC"),
    ("LAS", "SFO"), ("LAS", "LAX"), ("PHX", "SEA"), ("PHX", "SFO"), ("SAN", "SFO"),
    ("SAN", "SEA"), ("ATL", "LAX"), ("ATL", "SEA"), ("ATL", "SFO"), ("DFW", "SEA"),
    ("DFW", "SFO"), ("DFW", "LAX"), ("MIA", "JFK"), ("MIA", "LAX"), ("LGA", "MKE"),
    ("LGA", "ORD"), ("LGA", "DEN"), ("SEA", "ANC"), ("ANC", "FAI"), ("SEA", "JNU"),
    ("SFO", "HNL"), ("LAX", "HNL"), ("SEA", "HNL"), ("KOA", "HNL"), ("OGG", "HNL"),
    ("OGG", "ITO"), ("LIH", "HNL"), ("YVR", "YYZ"), ("YVR", "YYC"), ("YVR", "SFO"),
    ("YVR", "SEA"), ("YYZ", "YUL"),
    # Transatlantic & Europe
    ("JFK", "LHR"), ("EWR", "LHR"), ("BOS", "LHR"), ("LAX", "LHR"), ("SFO", "LHR"),
    ("ORD", "LHR"), ("JFK", "CDG"), ("JFK", "AMS"), ("JFK", "FCO"), ("JFK", "ZRH"),
    ("JFK", "DUB"), ("JFK", "LIS"), ("JFK", "KEF"), ("BOS", "KEF"), ("SEA", "KEF"),
    ("LHR", "GVA"), ("LHR", "ZRH"), ("LHR", "INN"), ("LHR", "FCO"), ("LHR", "LIS"),
    ("LHR", "ATH"), ("LHR", "KEF"), ("LHR", "BCN"), ("CDG", "NCE"), ("CDG", "ZRH"),
    ("FRA", "FCO"), ("MUC", "FCO"), ("ZRH", "NAP"), ("OSL", "TOS"), ("OSL", "BGO"),
    ("OSL", "BOO"),
    # Transpacific & Asia-Pacific
    ("SFO", "NRT"), ("SFO", "HND"), ("LAX", "HND"), ("LAX", "NRT"), ("SEA", "HND"),
    ("JFK", "HND"), ("LAX", "SYD"), ("SFO", "SYD"), ("LAX", "AKL"), ("SFO", "AKL"),
    ("AKL", "HNL"), ("AKL", "ZQN"), ("SYD", "ZQN"), ("SYD", "MEL"), ("SYD", "CNS"),
    ("SIN", "SYD"), ("SIN", "HND"), ("HKG", "HND"), ("ICN", "NRT"), ("HND", "CTS"),
    ("HND", "OKA"), ("DEL", "IXL"), ("KTM", "LUA"), ("SYD", "AKL"),
    # Latin America, Middle East & Africa
    ("MIA", "CUN"), ("LAX", "SJD"), ("DFW", "CUN"), ("SCL", "PUQ"), ("GRU", "IGU"),
    ("LIM", "CUZ"), ("BOG", "CTG"), ("DXB", "LHR"), ("DXB", "JFK"), ("DXB", "SYD"),
    ("DOH", "LHR"), ("CPT", "JNB"),
]
PILOT_ROUTE_PAIRS: List[Tuple[str, str]] = [
    pair for a, b in _CURATED_UNDIRECTED_ROUTES for pair in ((a, b), (b, a))
]
PILOT_ROUTE_SET = set(PILOT_ROUTE_PAIRS)

NUM_STATIONS = 41  # 0%, 2.5%, ..., 100%
MAX_TRACE_GAP_SEC = 45 * 60
LOW_ALT_FT = 12_000
MAX_AIRPORT_MATCH_NM = 15.0
MAX_AIRPORT_MATCH_AGL_FT = 6_000.0
MAX_STORED_LEGS_PER_ROUTE = 48
DEFAULT_MAX_AUTO_ROUTES = 350


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def unwrap_lon(lon: float, ref_lon: float) -> float:
    d = lon - ref_lon
    while d > 180.0:
        lon -= 360.0
        d = lon - ref_lon
    while d < -180.0:
        lon += 360.0
        d = lon - ref_lon
    return lon


def normalize_lon(lon: float) -> float:
    return ((lon + 180.0) % 360.0) - 180.0


def resample_track(points: List[Tuple[float, float]], n: int = NUM_STATIONS) -> List[Tuple[float, float]]:
    """Resamples a (lat, lon) polyline onto n uniformly spaced arc-length stations."""
    if len(points) < 2:
        return []
    cum = [0.0]
    total = 0.0
    for i in range(1, len(points)):
        seg = max(1e-4, haversine_nm(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]))
        total += seg
        cum.append(total)
    if total < 10.0:
        return []

    out: List[Tuple[float, float]] = []
    seg_idx = 0
    for s in range(n):
        target = (s / (n - 1)) * total
        while seg_idx < len(points) - 2 and cum[seg_idx + 1] < target:
            seg_idx += 1
        span = max(1e-6, cum[seg_idx + 1] - cum[seg_idx])
        t = max(0.0, min(1.0, (target - cum[seg_idx]) / span))
        lat1, lon1 = points[seg_idx]
        lat2, lon2 = points[seg_idx + 1]
        lon2u = unwrap_lon(lon2, lon1)
        lat = lat1 + (lat2 - lat1) * t
        lon = normalize_lon(lon1 + (lon2u - lon1) * t)
        out.append((round(lat, 4), round(lon, 4)))
    return out


def extract_pilot_tracks_from_trace(
    trace_doc: dict,
    airports: AirportIndex,
    target_pairs: Optional[set] = None,
) -> List[dict]:
    """
    Extracts complete, validated flight polylines from a single adsb.lol trace_full_*.json.
    When target_pairs is provided, filters to that set; when None, captures all valid global
    commercial routes so we can auto-discover the top flown corridors worldwide.
    Rejects incomplete, diverted, and implausible-speed legs.
    """
    trace = trace_doc.get("trace")
    if not isinstance(trace, list) or len(trace) < 12:
        return []

    aircraft_type = str(trace_doc.get("t") or "").strip().upper()
    out: List[dict] = []

    seg_pts: List[Tuple[float, float, float, float]] = []  # (lat, lon, alt_ft, ts)
    last_air_ts: Optional[float] = None
    last_air_alt = 0.0
    last_lat: Optional[float] = None
    last_lon: Optional[float] = None

    def flush_segment():
        nonlocal seg_pts
        if len(seg_pts) < 10:
            seg_pts = []
            return
        first_lat, first_lon, first_alt, first_ts = seg_pts[0]
        last_lat_s, last_lon_s, last_alt, last_ts = seg_pts[-1]
        orig = airports.match_airport(first_lat, first_lon, first_alt)
        dest = airports.match_airport(last_lat_s, last_lon_s, last_alt)
        if not orig or not dest or orig == dest:
            seg_pts = []
            return
        if target_pairs is not None and (orig, dest) not in target_pairs:
            seg_pts = []
            return

        # Reject implausible average speed or excessive detour/diversion (> 1.45x great circle)
        gc_nm = haversine_nm(first_lat, first_lon, last_lat_s, last_lon_s)
        dur_hr = max(0.05, (last_ts - first_ts) / 3600.0)
        avg_kt = gc_nm / dur_hr
        if gc_nm < 25.0 or avg_kt < 95.0 or avg_kt > 680.0:
            seg_pts = []
            return

        poly = [(p[0], p[1]) for p in seg_pts]
        path_nm = sum(
            haversine_nm(poly[i - 1][0], poly[i - 1][1], poly[i][0], poly[i][1])
            for i in range(1, len(poly))
        )
        if path_nm > gc_nm * 1.45:
            seg_pts = []
            return

        resampled = resample_track(poly, NUM_STATIONS)
        if len(resampled) != NUM_STATIONS:
            seg_pts = []
            return

        dep_hdg = round(bearing_deg(resampled[0][0], resampled[0][1], resampled[1][0], resampled[1][1]) / 10.0) * 10 % 360
        arr_hdg = round(bearing_deg(resampled[-2][0], resampled[-2][1], resampled[-1][0], resampled[-1][1]) / 10.0) * 10 % 360
        out.append({
            "origin": orig,
            "dest": dest,
            "stations": resampled,
            "depHdg": dep_hdg,
            "arrHdg": arr_hdg,
            "aircraft": aircraft_type or None,
        })
        seg_pts = []

    for row in trace:
        if not isinstance(row, list) or len(row) < 4:
            continue
        dt_sec, lat, lon, alt_raw = row[0], row[1], row[2], row[3]
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            continue
        if not isinstance(dt_sec, (int, float)):
            continue

        is_ground = alt_raw == "ground" or alt_raw is None
        alt_ft = 0.0 if is_ground else (float(alt_raw) if isinstance(alt_raw, (int, float)) else 0.0)

        if is_ground:
            if seg_pts:
                flush_segment()
            last_air_ts = None
            last_lat = None
            last_lon = None
            continue

        if last_air_ts is not None:
            gap = dt_sec - last_air_ts
            if gap > MAX_TRACE_GAP_SEC and min(last_air_alt, alt_ft) < LOW_ALT_FT:
                flush_segment()
                last_lat = None
                last_lon = None
            elif last_lat is not None and last_lon is not None and gap > 0:
                jump_nm = haversine_nm(last_lat, last_lon, float(lat), float(lon))
                # Reject impossible supersonic position glitches (> 900 kt)
                if (jump_nm / max(1.0, gap)) * 3600.0 > 900.0:
                    continue

        seg_pts.append((float(lat), float(lon), alt_ft, float(dt_sec)))
        last_air_ts = float(dt_sec)
        last_air_alt = alt_ft
        last_lat = float(lat)
        last_lon = float(lon)

    if seg_pts:
        flush_segment()

    return out


def fetch_faa_preferred_routes(target_pairs: set) -> Dict[str, List[dict]]:
    """
    Downloads the official FAA Preferred IFR Routes CSV (public domain) and extracts
    preferred routes for our US pilot pairs. Gracefully returns {} if unavailable.
    """
    by_pair: Dict[str, List[dict]] = defaultdict(list)
    req = urllib.request.Request(FAA_PREF_ROUTES_URL, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw_text = resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        print(f"[corridors] FAA preferred routes unavailable ({exc}); skipping gracefully.")
        return {}

    reader = csv.DictReader(io.StringIO(raw_text))
    for row in reader:
        orig = (row.get("Orig") or row.get("ORIG") or "").strip().upper()
        dest = (row.get("Dest") or row.get("DEST") or "").strip().upper()
        if len(orig) == 4 and orig.startswith("K"):
            orig = orig[1:]
        if len(dest) == 4 and dest.startswith("K"):
            dest = dest[1:]
        if (orig, dest) not in target_pairs:
            continue
        route_str = (row.get("Route String") or row.get("ROUTE STRING") or "").strip()
        if not route_str:
            continue
        entry = {
            "route": route_str,
            "type": (row.get("Type") or row.get("TYPE") or "").strip(),
            "altitude": (row.get("Altitude") or row.get("ALTITUDE") or "").strip(),
        }
        key = f"{orig}-{dest}"
        if len(by_pair[key]) < 6 and entry not in by_pair[key]:
            by_pair[key].append(entry)

    print(f"[corridors] Loaded FAA preferred routes for {len(by_pair)} pilot pairs.")
    return dict(by_pair)


def cluster_route_corridor(
    orig: str,
    dest: str,
    legs: List[dict],
    faa_routes: List[dict],
    date_range: Tuple[str, str],
) -> dict:
    """Computes median centerline + 10th-90th percentile lateral corridor width from flown legs."""
    n_flights = len(legs)
    if n_flights == 0:
        return {
            "origin": orig,
            "destination": dest,
            "sampleCount": 0,
            "coverage": "none",
            "timeRange": {"from": date_range[0], "to": date_range[1]},
            "centerline": [],
            "halfWidthNm": [],
            "dominantDepHeadings": [],
            "dominantArrHeadings": [],
            "faaPreferredRoutes": faa_routes,
            "source": "faa-preferred" if faa_routes else "none",
        }

    centerline: List[List[float]] = []
    half_width_nm: List[float] = []
    ref_lon0 = legs[0]["stations"][0][1]

    for s in range(NUM_STATIONS):
        lats = [leg["stations"][s][0] for leg in legs]
        lons = [unwrap_lon(leg["stations"][s][1], ref_lon0) for leg in legs]
        med_lat = statistics.median(lats)
        med_lon = normalize_lon(statistics.median(lons))
        centerline.append([round(med_lon, 4), round(med_lat, 4)])

        dists = sorted(
            haversine_nm(med_lat, med_lon, leg["stations"][s][0], leg["stations"][s][1])
            for leg in legs
        )
        p85_idx = min(len(dists) - 1, int(math.floor(0.85 * len(dists))))
        spread = max(2.5, min(38.0, dists[p85_idx]))
        half_width_nm.append(round(spread, 1))

    dep_counts = Counter(leg["depHdg"] for leg in legs if leg.get("depHdg") is not None)
    arr_counts = Counter(leg["arrHdg"] for leg in legs if leg.get("arrHdg") is not None)
    ac_counts = Counter(leg["aircraft"] for leg in legs if leg.get("aircraft"))

    return {
        "origin": orig,
        "destination": dest,
        "sampleCount": n_flights,
        "coverage": "typical" if n_flights >= 5 else "limited",
        "timeRange": {"from": date_range[0], "to": date_range[1]},
        "centerline": centerline,
        "halfWidthNm": half_width_nm,
        "dominantDepHeadings": [h for h, _ in dep_counts.most_common(2)],
        "dominantArrHeadings": [h for h, _ in arr_counts.most_common(2)],
        "commonAircraft": [a for a, _ in ac_counts.most_common(3)],
        "faaPreferredRoutes": faa_routes,
        "source": "adsb.lol",
        "attribution": "adsb.lol (ODbL)",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Build global real flight corridors + FAA routes")
    parser.add_argument("--airports", type=Path, required=True)
    parser.add_argument("--state-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--days", type=int, default=1)
    parser.add_argument(
        "--max-auto-routes",
        type=int,
        default=DEFAULT_MAX_AUTO_ROUTES,
        help="Additional top flown global directional routes to retain beyond curated priority pairs",
    )
    parser.add_argument("--skip-adsb", action="store_true", help="Only fetch FAA preferred routes")
    args = parser.parse_args()

    args.state_dir.mkdir(parents=True, exist_ok=True)
    corridors_out = args.out_dir / "corridors"
    corridors_out.mkdir(parents=True, exist_ok=True)

    airports = AirportIndex(args.airports)
    state_path = args.state_dir / "corridors_state.json"
    state: Dict[str, List[dict]] = {}
    if state_path.exists():
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            state = {}

    today = datetime.now(timezone.utc).date()
    dates = [today - timedelta(days=i) for i in range(max(1, args.days), 0, -1)]

    # Stream all valid global flights when auto-discovery is enabled, or only curated priority pairs when 0
    stream_filter = None if args.max_auto_routes > 0 else PILOT_ROUTE_SET

    if not args.skip_adsb:
        for d in dates:
            date_iso = d.isoformat()
            urls = discover_release_tar_urls(d)
            print(f"[corridors] Streaming adsb.lol {date_iso} for global flight corridors...")
            stream = MultiUrlStream(urls)
            try:
                with tarfile.open(fileobj=io.BufferedReader(stream, buffer_size=1024 * 1024), mode="r|") as tf:
                    for member in tf:
                        if not member.isfile():
                            continue
                        name = member.name.replace("\\", "/")
                        if "/traces/" not in f"/{name}":
                            continue
                        base = name.rsplit("/", 1)[-1]
                        if not (base.startswith("trace_full_") and base.endswith(".json")):
                            continue
                        fobj = tf.extractfile(member)
                        if fobj is None:
                            continue
                        raw = fobj.read()
                        if raw[:2] == b"\x1f\x8b":
                            try:
                                raw = gzip.decompress(raw)
                            except Exception:
                                continue
                        try:
                            doc = json.loads(raw.decode("utf-8", errors="ignore"))
                        except Exception:
                            continue
                        matched = extract_pilot_tracks_from_trace(doc, airports, stream_filter)
                        for m in matched:
                            rkey = f"{m['origin']}-{m['dest']}"
                            m["date"] = date_iso
                            bucket = state.setdefault(rkey, [])
                            bucket.append(m)
                            if len(bucket) > MAX_STORED_LEGS_PER_ROUTE:
                                state[rkey] = bucket[-MAX_STORED_LEGS_PER_ROUTE:]
            except Exception as exc:
                print(f"[corridors] Skipping {date_iso} ({exc}); keeping cached state.")
            finally:
                stream.close()

    # Prune entries older than 30 days
    cutoff = (today - timedelta(days=30)).isoformat()
    for rkey in list(state.keys()):
        pruned = [leg for leg in state[rkey] if leg.get("date", "9999-99-99") >= cutoff]
        if pruned:
            state[rkey] = pruned[-MAX_STORED_LEGS_PER_ROUTE:]
        else:
            del state[rkey]

    # Retain all curated priority pairs + top N busiest global directional routes to keep Actions cache compact
    priority_keys = {f"{o}-{d}" for o, d in PILOT_ROUTE_PAIRS}
    non_priority_ranked = sorted(
        ((k, len(v)) for k, v in state.items() if k not in priority_keys and len(v) >= 2),
        key=lambda item: item[1],
        reverse=True,
    )
    keep_auto_keys = {k for k, _ in non_priority_ranked[: max(0, args.max_auto_routes)]}
    keep_keys = priority_keys | keep_auto_keys
    state = {k: v for k, v in state.items() if k in keep_keys}

    state_path.write_text(json.dumps(state, separators=(",", ":")), encoding="utf-8")

    # Build final pair set for FAA preferred routes + output files
    output_pairs: List[Tuple[str, str]] = list(PILOT_ROUTE_PAIRS)
    seen_pair_keys = set(priority_keys)
    for rkey in sorted(keep_auto_keys):
        parts = rkey.split("-")
        if len(parts) == 2 and rkey not in seen_pair_keys:
            output_pairs.append((parts[0], parts[1]))
            seen_pair_keys.add(rkey)

    faa_by_pair = fetch_faa_preferred_routes(set(output_pairs))
    date_from = cutoff
    date_to = today.isoformat()

    manifest: Dict[str, dict] = {}
    for orig, dest in output_pairs:
        rkey = f"{orig}-{dest}"
        legs = state.get(rkey, [])
        faa_routes = faa_by_pair.get(rkey, [])
        # For auto-discovered routes, only emit once we have >= 3 legs so coverage is genuinely useful
        if rkey not in priority_keys and len(legs) < 3:
            continue
        corridor = cluster_route_corridor(
            orig,
            dest,
            legs,
            faa_routes,
            (date_from, date_to),
        )
        if corridor["sampleCount"] > 0 or corridor["faaPreferredRoutes"]:
            out_file = corridors_out / f"{rkey}.json"
            out_file.write_text(json.dumps(corridor, separators=(",", ":")), encoding="utf-8")
            manifest[rkey] = {
                "sampleCount": corridor["sampleCount"],
                "coverage": corridor["coverage"],
                "faaCount": len(corridor["faaPreferredRoutes"]),
            }

    (corridors_out / "index.json").write_text(
        json.dumps(
            {
                "updatedAt": datetime.now(timezone.utc).isoformat(),
                "totalRoutes": len(manifest),
                "curatedPairCount": len(PILOT_ROUTE_PAIRS),
                "routes": manifest,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"[corridors] Wrote {len(manifest)} global corridor files to {corridors_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
