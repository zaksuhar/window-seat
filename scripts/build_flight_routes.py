#!/usr/bin/env python3
"""
Builds compact per-airline flight route lookup tables from free open data:
  1. adsb.lol daily globe_history_YYYY releases (streamed without saving multi-GB tar files)
  2. Optional US DOT BTS On-Time Marketing Carrier monthly performance zips (usual times & on-time rate)

Outputs:
  <out_dir>/adsblol/<ICAO>.json   (rolling 30-day history: from, to, seen, lastSeen)
  <out_dir>/dot/<IATA>.json       (usual local departure/arrival times & on-time %)
  <state_dir>/state.json          (30-day rolling counts + midnight UTC carry-over legs)

Credit: adsb.lol data is licensed under ODbL — keep derived route files under ODbL and credit adsb.lol.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import io
import json
import math
import os
import re
import sys
import tarfile
import urllib.error
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

USER_AGENT = "WindowSeat-RouteBuilder/1.0 (+https://github.com/zaksuhar/window-seat)"
MAX_AIRPORT_DIST_NM = 15.0
MAX_ALT_AGL_FT = 6000.0
SILENCE_SPLIT_SEC = 45 * 60
LOW_ALT_SPLIT_FT = 12000.0
RETENTION_DAYS = 30
SIZE_PRIORITY = {"L": 3, "M": 2, "S": 1}
CALLSIGN_RX = re.compile(r"^([A-Z]{3})0*([1-9]\d{0,3})$")


class MultiUrlStream(io.RawIOBase):
    """Sequentially streams multiple HTTP response bodies as one continuous byte stream."""

    def __init__(self, urls: List[str], timeout: int = 45):
        self._urls = list(urls)
        self._timeout = timeout
        self._resp = None
        self._idx = 0

    def readable(self) -> bool:
        return True

    def _open_next(self) -> bool:
        if self._resp is not None:
            try:
                self._resp.close()
            except Exception:
                pass
            self._resp = None
        if self._idx >= len(self._urls):
            return False
        url = self._urls[self._idx]
        self._idx += 1
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        self._resp = urllib.request.urlopen(req, timeout=self._timeout)
        return True

    def readinto(self, b: bytearray) -> int:
        while True:
            if self._resp is None:
                if not self._open_next():
                    return 0
            chunk = self._resp.read(len(b))
            if chunk:
                n = len(chunk)
                b[:n] = chunk
                return n
            if not self._open_next():
                return 0

    def close(self) -> None:
        if self._resp is not None:
            try:
                self._resp.close()
            except Exception:
                pass
            self._resp = None
        super().close()


def haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    return 2.0 * 3440.065 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


class AirportIndex:
    """Grid-indexed OurAirports lookup preferring larger commercial airports within 15 nm."""

    def __init__(self, airports_json_path: Path):
        data = json.loads(airports_json_path.read_text(encoding="utf-8"))
        self.cells: Dict[Tuple[int, int], List[Tuple[str, float, float, float, int]]] = defaultdict(list)
        for row in data.get("airports", []):
            iata = str(row[0]).upper()
            lat = float(row[5])
            lon = float(row[6])
            elev_ft = float(row[7] or 0)
            size_rank = SIZE_PRIORITY.get(str(row[8]), 1)
            cell = (int(math.floor(lat)), int(math.floor(lon)))
            self.cells[cell].append((iata, lat, lon, elev_ft, size_rank))

    def match_airport(self, lat: float, lon: float, alt_ft: float) -> Optional[str]:
        base_lat = int(math.floor(lat))
        base_lon = int(math.floor(lon))
        best: Optional[Tuple[int, float, str]] = None
        for dlat in (-1, 0, 1):
            for dlon in (-1, 0, 1):
                for iata, alat, alon, elev_ft, size_rank in self.cells.get((base_lat + dlat, base_lon + dlon), ()):
                    if alt_ft - elev_ft > MAX_ALT_AGL_FT:
                        continue
                    dist = haversine_nm(lat, lon, alat, alon)
                    if dist > MAX_AIRPORT_DIST_NM:
                        continue
                    # Prefer larger commercial airports (L > M > S), then closest distance
                    cand = (-size_rank, dist, iata)
                    if best is None or cand < best:
                        best = cand
        return best[2] if best is not None else None


def discover_release_tar_urls(date_obj: dt.date) -> List[str]:
    year = date_obj.year
    tag = f"v{date_obj:%Y.%m.%d}-planes-readsb-prod-0"
    api_url = f"https://api.github.com/repos/adsblol/globe_history_{year}/releases/tags/{tag}"
    headers = {"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        req = urllib.request.Request(api_url, headers=headers)
        with urllib.request.urlopen(req, timeout=20) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
        assets = [
            a["browser_download_url"]
            for a in rel.get("assets", [])
            if re.search(r"\.tar\.a[a-z]$", a.get("name", ""))
        ]
        if assets:
            return sorted(assets)
    except Exception:
        pass
    base = f"https://github.com/adsblol/globe_history_{year}/releases/download/{tag}/{tag}"
    return [f"{base}.tar.aa", f"{base}.tar.ab"]


def parse_trace_legs(
    trace_doc: dict,
    day_ts_epoch: float,
    airports: AirportIndex,
    carry_in: Optional[dict],
) -> Tuple[List[Tuple[str, str, str]], Optional[dict]]:
    """
    Splits one aircraft's daily trace into completed (callsign, from_iata, to_iata) legs
    plus an optional open midnight-UTC carry-out leg if still airborne near 23:59 UTC.
    """
    raw_trace = trace_doc.get("trace") or []
    base_ts = float(trace_doc.get("timestamp") or day_ts_epoch)
    completed: List[Tuple[str, str, str]] = []
    trace_ac = str(trace_doc.get("t") or "").strip().upper() or None

    current_leg: Optional[dict] = None
    if carry_in is not None:
        current_leg = dict(carry_in)
        if trace_ac and not current_leg.get("ac"):
            current_leg["ac"] = trace_ac

    def flush_leg(leg: Optional[dict]) -> None:
        if not leg:
            return
        cs = leg.get("callsign")
        if not cs:
            return
        first_pt = leg.get("first")
        last_pt = leg.get("last")
        if not first_pt or not last_pt:
            return
        orig = airports.match_airport(first_pt[0], first_pt[1], first_pt[2])
        dest = airports.match_airport(last_pt[0], last_pt[1], last_pt[2])
        if orig and dest and orig != dest:
            ac = leg.get("ac") or trace_ac
            if ac:
                completed.append((cs, orig, dest, ac))  # type: ignore[arg-type]
            else:
                completed.append((cs, orig, dest))

    for pt in raw_trace:
        if not isinstance(pt, list) or len(pt) < 4:
            continue
        sec_offset, lat, lon, alt = pt[0], pt[1], pt[2], pt[3]
        if lat is None or lon is None:
            continue
        ts = base_ts + float(sec_offset)
        extra = pt[8] if len(pt) > 8 and isinstance(pt[8], dict) else None
        raw_cs = (extra.get("flight") if extra else None) or ""
        cs_clean = raw_cs.strip().upper()
        m = CALLSIGN_RX.match(cs_clean)
        normalized_cs = f"{m.group(1)}{m.group(2)}" if m else None

        if alt == "ground":
            flush_leg(current_leg)
            current_leg = None
            continue

        try:
            alt_ft = float(alt)
        except (TypeError, ValueError):
            continue

        if current_leg is not None:
            gap = ts - float(current_leg["last_ts"])
            prev_alt = float(current_leg["last"][2])
            if gap > SILENCE_SPLIT_SEC and min(prev_alt, alt_ft) < LOW_ALT_SPLIT_FT:
                flush_leg(current_leg)
                current_leg = None

        if current_leg is None:
            current_leg = {
                "callsign": normalized_cs,
                "first": [float(lat), float(lon), alt_ft],
                "last": [float(lat), float(lon), alt_ft],
                "last_ts": ts,
            }
        else:
            if normalized_cs and not current_leg.get("callsign"):
                current_leg["callsign"] = normalized_cs
            current_leg["last"] = [float(lat), float(lon), alt_ft]
            current_leg["last_ts"] = ts

    carry_out: Optional[dict] = None
    if current_leg is not None:
        end_of_day = day_ts_epoch + 86400.0
        if end_of_day - float(current_leg["last_ts"]) <= SILENCE_SPLIT_SEC:
            carry_out = current_leg
        else:
            flush_leg(current_leg)

    return completed, carry_out


def ingest_adsblol_day(
    date_obj: dt.date,
    airports: AirportIndex,
    open_legs: Dict[str, dict],
) -> Tuple[List[Tuple[str, str, str]], Dict[str, dict]]:
    urls = discover_release_tar_urls(date_obj)
    day_ts = dt.datetime(date_obj.year, date_obj.month, date_obj.day, tzinfo=dt.timezone.utc).timestamp()
    completed_all: List[Tuple[str, str, str]] = []
    next_open: Dict[str, dict] = {}

    stream = MultiUrlStream(urls)
    try:
        with tarfile.open(fileobj=io.BufferedReader(stream, buffer_size=1024 * 1024), mode="r|") as tf:
            for member in tf:
                if not member.isfile():
                    continue
                name = member.name
                if "/traces/" not in f"/{name}":
                    continue
                base = os.path.basename(name)
                if not (base.startswith("trace_full_") and base.endswith(".json")):
                    continue
                icao_hex = base[len("trace_full_") : -len(".json")].lower()
                fobj = tf.extractfile(member)
                if fobj is None:
                    continue
                raw = fobj.read()
                if not raw:
                    continue
                if raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                try:
                    doc = json.loads(raw.decode("utf-8", errors="ignore"))
                except json.JSONDecodeError:
                    continue
                legs, carry = parse_trace_legs(doc, day_ts, airports, open_legs.get(icao_hex))
                completed_all.extend(legs)
                if carry is not None:
                    next_open[icao_hex] = carry
    finally:
        stream.close()

    return completed_all, next_open


def ingest_us_dot_latest(out_dot_dir: Path, ref_date: dt.date) -> Optional[str]:
    """Fetches latest available US DOT BTS On-Time Marketing Carrier monthly zip (typically 2-3 months behind)."""
    out_dot_dir.mkdir(parents=True, exist_ok=True)
    for months_back in (2, 3, 4, 5):
        y = ref_date.year
        m = ref_date.month - months_back
        while m <= 0:
            m += 12
            y -= 1
        url = (
            "https://transtats.bts.gov/PREZIP/"
            f"On_Time_Marketing_Carrier_On_Time_Performance_Beginning_January_2018_{y}_{m}.zip"
        )
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw_zip = resp.read()
        except Exception:
            continue

        by_airline: Dict[str, Dict[str, Dict[Tuple[str, str], dict]]] = defaultdict(
            lambda: defaultdict(dict)
        )
        with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
            csv_names = [n for n in zf.namelist() if n.lower().endswith(".csv")]
            if not csv_names:
                continue
            with zf.open(csv_names[0]) as fcsv:
                reader = csv.DictReader(io.TextIOWrapper(fcsv, encoding="utf-8", errors="ignore"))
                for row in reader:
                    carrier = (row.get("Marketing_Airline_Network") or row.get("Reporting_Airline") or "").strip().upper()
                    fnum = (row.get("Flight_Number_Marketing_Airline") or row.get("Flight_Number_Reporting_Airline") or "").strip().lstrip("0")
                    orig = (row.get("Origin") or "").strip().upper()
                    dest = (row.get("Dest") or "").strip().upper()
                    if not (carrier and fnum and orig and dest and orig != dest):
                        continue
                    slot = by_airline[carrier][fnum].setdefault(
                        (orig, dest),
                        {"flights": 0, "onTime": 0, "depBins": defaultdict(int), "arrBins": defaultdict(int)},
                    )
                    slot["flights"] += 1
                    arr_del15 = row.get("ArrDel15")
                    if arr_del15 in ("0", "0.00"):
                        slot["onTime"] += 1
                    crs_dep = (row.get("CRSDepTime") or "").strip().zfill(4)
                    crs_arr = (row.get("CRSArrTime") or "").strip().zfill(4)
                    if len(crs_dep) == 4 and crs_dep.isdigit():
                        slot["depBins"][f"{crs_dep[:2]}:{crs_dep[2:]}"] += 1
                    if len(crs_arr) == 4 and crs_arr.isdigit():
                        slot["arrBins"][f"{crs_arr[:2]}:{crs_arr[2:]}"] += 1

        month_label = f"{y}-{m:02d}"
        for carrier, fnums in by_airline.items():
            routes_out: Dict[str, List[dict]] = {}
            for fnum, pairs in fnums.items():
                entries = []
                for (orig, dest), stats in sorted(pairs.items(), key=lambda kv: kv[1]["flights"], reverse=True):
                    flights_n = stats["flights"]
                    dep_mode = max(stats["depBins"].items(), key=lambda kv: kv[1])[0] if stats["depBins"] else None
                    arr_mode = max(stats["arrBins"].items(), key=lambda kv: kv[1])[0] if stats["arrBins"] else None
                    entry = {
                        "from": orig,
                        "to": dest,
                        "flights": flights_n,
                        "onTimePct": round((stats["onTime"] / max(1, flights_n)) * 100),
                    }
                    if dep_mode:
                        entry["usualDepLocal"] = dep_mode
                    if arr_mode:
                        entry["usualArrLocal"] = arr_mode
                    entries.append(entry)
                if entries:
                    routes_out[fnum] = entries
            payload = {"airline": carrier, "month": month_label, "routes": routes_out}
            (out_dot_dir / f"{carrier}.json").write_text(
                json.dumps(payload, separators=(",", ":")), encoding="utf-8"
            )
        return month_label
    return None


def export_adsblol_files(state: dict, out_adsb_dir: Path) -> int:
    out_adsb_dir.mkdir(parents=True, exist_ok=True)
    # Aggregate across retained days per ICAO airline prefix (preserving most common observed aircraft code)
    agg: Dict[str, Dict[str, Dict[Tuple[str, str], dict]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    ac_counts: Dict[Tuple[str, str, str, str], Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    days_map: Dict[str, Dict[str, List[str]]] = state.get("days", {})
    for day_str, callsign_routes in sorted(days_map.items()):
        for cs, pair_list in callsign_routes.items():
            airline_icao = cs[:3]
            for entry in pair_list:
                parts = entry.split("|", 1)
                pair = parts[0]
                ac_code = parts[1] if len(parts) > 1 and parts[1] else None
                orig, dest = pair.split("-", 1)
                slot = agg[airline_icao][cs].setdefault(
                    (orig, dest), {"from": orig, "to": dest, "seen": 0, "lastSeen": day_str}
                )
                slot["seen"] += 1
                if day_str > slot["lastSeen"]:
                    slot["lastSeen"] = day_str
                if ac_code:
                    ac_counts[(airline_icao, cs, orig, dest)][ac_code] += 1

    updated_at = dt.datetime.now(dt.timezone.utc).isoformat()
    count = 0
    for airline_icao, cs_map in agg.items():
        routes_out: Dict[str, List[dict]] = {}
        for cs, pairs in cs_map.items():
            rows = sorted(
                pairs.values(),
                key=lambda r: (r["seen"], r["lastSeen"]),
                reverse=True,
            )
            for row in rows:
                counts = ac_counts.get((airline_icao, cs, row["from"], row["to"]))
                if counts:
                    row["ac"] = max(counts.items(), key=lambda kv: kv[1])[0]
            routes_out[cs] = rows
        payload = {
            "airline": airline_icao,
            "updatedAt": updated_at,
            "daysCovered": len(days_map),
            "routes": routes_out,
        }
        (out_adsb_dir / f"{airline_icao}.json").write_text(
            json.dumps(payload, separators=(",", ":")), encoding="utf-8"
        )
        count += 1
    return count


def export_by_origin_files(
    out_adsb_dir: Path,
    out_dot_dir: Path,
    out_by_origin_dir: Path,
) -> int:
    """Builds compact /data/flight-routes/by-origin/{ORIG}.json indexes for the Day-Of Airport Picker."""
    out_by_origin_dir.mkdir(parents=True, exist_ok=True)
    ICAO_TO_IATA = {
        "DAL": "DL", "AAL": "AA", "UAL": "UA", "SWA": "WN", "ASA": "AS", "JBU": "B6",
        "HAL": "HA", "NKS": "NK", "FFT": "F9", "AAY": "G4", "ACA": "AC", "BAW": "BA",
        "DLH": "LH", "AFR": "AF", "KLM": "KL", "SWR": "LX", "JAL": "JL", "ANA": "NH",
        "QFA": "QF", "ANZ": "NZ", "SIA": "SQ", "UAE": "EK", "QTR": "QR", "VIR": "VS",
    }
    REGIONAL_PARTNERS = {
        "RPA": ["DL", "AA", "UA"],
        "SKW": ["UA", "DL", "AA", "AS"],
        "EDV": ["DL"],
        "ENY": ["AA"],
        "JIA": ["AA"],
        "PDT": ["AA"],
        "GJS": ["UA"],
        "ASH": ["UA"],
        "QXE": ["AS"],
    }

    by_orig: Dict[str, Dict[str, Dict[str, dict]]] = defaultdict(lambda: defaultdict(dict))

    if out_dot_dir.exists():
        for dot_path in sorted(out_dot_dir.glob("*.json")):
            try:
                doc = json.loads(dot_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            carrier = str(doc.get("airline") or dot_path.stem).upper()
            for fnum, rows in (doc.get("routes") or {}).items():
                for row in rows:
                    orig, dest = row.get("from"), row.get("to")
                    if not (orig and dest and orig != dest):
                        continue
                    fn_key = f"{carrier} {fnum}"
                    by_orig[orig][dest][fn_key] = {
                        "fn": fn_key,
                        "airline": carrier,
                        "dep": row.get("usualDepLocal"),
                        "arr": row.get("usualArrLocal"),
                        "onTimePct": row.get("onTimePct"),
                    }

    if out_adsb_dir.exists():
        for adsb_path in sorted(out_adsb_dir.glob("*.json")):
            try:
                doc = json.loads(adsb_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            icao = str(doc.get("airline") or adsb_path.stem).upper()
            for cs, rows in (doc.get("routes") or {}).items():
                digits = cs[3:].lstrip("0")
                if not digits:
                    continue
                for row in rows:
                    orig, dest = row.get("from"), row.get("to")
                    if not (orig and dest and orig != dest):
                        continue
                    matched_fn = None
                    if icao in REGIONAL_PARTNERS:
                        for p_iata in REGIONAL_PARTNERS[icao]:
                            cand_fn = f"{p_iata} {digits}"
                            if cand_fn in by_orig[orig][dest]:
                                matched_fn = cand_fn
                                break
                    if not matched_fn:
                        iata = ICAO_TO_IATA.get(icao) or (REGIONAL_PARTNERS[icao][0] if icao in REGIONAL_PARTNERS else icao)
                        matched_fn = f"{iata} {digits}"
                    slot = by_orig[orig][dest].setdefault(
                        matched_fn,
                        {"fn": matched_fn, "airline": matched_fn.split()[0]},
                    )
                    slot["cs"] = cs
                    slot["seen"] = max(int(slot.get("seen") or 0), int(row.get("seen") or 1))
                    if row.get("lastSeen"):
                        slot["lastSeen"] = row["lastSeen"]
                    if row.get("ac") and not slot.get("ac"):
                        slot["ac"] = row["ac"]

    updated_at = dt.datetime.now(dt.timezone.utc).isoformat()
    written = 0
    for orig, dest_map in by_orig.items():
        destinations_out = {}
        for dest, fn_map in dest_map.items():
            items = sorted(
                fn_map.values(),
                key=lambda r: (str(r.get("dep") or "99:99"), -(int(r.get("seen") or 0))),
            )
            destinations_out[dest] = [
                {k: v for k, v in item.items() if v is not None}
                for item in items[:16]
            ]
        if destinations_out:
            (out_by_origin_dir / f"{orig}.json").write_text(
                json.dumps(
                    {"origin": orig, "updatedAt": updated_at, "destinations": destinations_out},
                    separators=(",", ":"),
                ),
                encoding="utf-8",
            )
            written += 1
    return written


def main() -> int:
    parser = argparse.ArgumentParser(description="Build daily Window Seat flight route tables")
    parser.add_argument("--airports", type=Path, default=Path("public/data/airports-runways.json"))
    parser.add_argument("--state-dir", type=Path, default=Path(".route-cache"))
    parser.add_argument("--out-dir", type=Path, default=Path("dist/data/flight-routes"))
    parser.add_argument("--days", type=int, default=1, help="Number of recent days to backfill if missing")
    parser.add_argument("--include-dot", action="store_true", help="Also refresh US DOT usual times")
    args = parser.parse_args()

    args.state_dir.mkdir(parents=True, exist_ok=True)
    state_file = args.state_dir / "state.json"
    if state_file.exists():
        state = json.loads(state_file.read_text(encoding="utf-8"))
    else:
        state = {"days": {}, "openLegs": {}}

    airports = AirportIndex(args.airports)
    today_utc = dt.datetime.now(dt.timezone.utc).date()
    # Try requested recent days, plus 2 extra fallback days in case yesterday's archive isn't published yet
    target_days = [today_utc - dt.timedelta(days=offset) for offset in range(args.days + 2, 0, -1)]
    ingested_new = 0

    for day in target_days:
        if ingested_new >= max(1, args.days) and len(state["days"]) >= args.days:
            break
        day_str = day.isoformat()
        if day_str in state["days"]:
            continue
        print(f"[adsb.lol] Streaming {day_str}...", flush=True)
        try:
            legs, next_open = ingest_adsblol_day(day, airports, state.get("openLegs", {}))
            day_routes: Dict[str, List[str]] = defaultdict(list)
            for leg in legs:
                cs, orig, dest = leg[0], leg[1], leg[2]
                ac = leg[3] if len(leg) > 3 and leg[3] else None
                day_routes[cs].append(f"{orig}-{dest}|{ac}" if ac else f"{orig}-{dest}")
            state["days"][day_str] = dict(day_routes)
            state["openLegs"] = next_open
            ingested_new += 1
            print(f"[adsb.lol] {day_str}: extracted {len(legs)} completed flights", flush=True)
        except urllib.error.HTTPError as exc:
            print(f"[adsb.lol] {day_str} unavailable (HTTP {exc.code}); stepping back cleanly", file=sys.stderr)
        except Exception as exc:
            print(f"[adsb.lol] {day_str} failed ({exc}); preserving prior cache", file=sys.stderr)

    # Prune beyond 30-day rolling window
    cutoff = (today_utc - dt.timedelta(days=RETENTION_DAYS)).isoformat()
    state["days"] = {d: v for d, v in state["days"].items() if d >= cutoff}
    state_file.write_text(json.dumps(state, separators=(",", ":")), encoding="utf-8")

    airlines_written = export_adsblol_files(state, args.out_dir / "adsblol")
    print(f"[adsb.lol] Exported {airlines_written} airline route files", flush=True)

    dot_month: Optional[str] = None
    if args.include_dot:
        dot_month = ingest_us_dot_latest(args.out_dir / "dot", today_utc)
        if dot_month:
            print(f"[us-dot] Exported usual schedules for {dot_month}", flush=True)
        else:
            print("[us-dot] Unable to fetch BTS monthly zip; keeping any cached files", file=sys.stderr)

    by_origin_written = export_by_origin_files(
        args.out_dir / "adsblol",
        args.out_dir / "dot",
        args.out_dir / "by-origin",
    )
    print(f"[by-origin] Exported {by_origin_written} origin airport flight indexes", flush=True)

    # Emit compact health status manifest for debugging / transparency
    args.out_dir.mkdir(parents=True, exist_ok=True)
    status_payload = {
        "updatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "adsblolDays": sorted(state["days"].keys()),
        "adsblolAirlines": airlines_written,
        "byOriginAirports": by_origin_written,
        "usDotMonth": dot_month,
    }
    (args.out_dir / "status.json").write_text(
        json.dumps(status_payload, indent=2), encoding="utf-8"
    )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
