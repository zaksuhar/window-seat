/**
 * Original, generic aircraft-family cabin layouts and ICAO aircraft-type registry.
 * Used to match real observed ICAO aircraft codes (from adsb.lol history or live ADS-B)
 * to clean aircraft names and generic cabin layouts — never copied from seat-map sites
 * and never claiming unverified exact row alignment.
 */

export type CabinFamilyId =
  | 'regional-2-2'
  | 'narrowbody-2-3'
  | 'narrowbody-3-3'
  | 'widebody-2-3-2'
  | 'widebody-2-4-2'
  | 'widebody-3-3-3'
  | 'widebody-3-4-3';

export interface CabinFamilySpec {
  id: CabinFamilyId;
  shortLabel: string;
  configLabel: string;
  exampleAircraft: string;
  totalRows: number;
  firstClassEnd: number;
  wingStart: number;
  wingEnd: number;
  sections: string[][];
  firstSections: string[][];
  leftWindow: string;
  rightWindow: string;
  aheadWingNote: string;
  overWingNote: string;
  behindWingNote: string;
}

export const CABIN_FAMILIES: CabinFamilySpec[] = [
  {
    id: 'narrowbody-3-3',
    shortLabel: '3-3 Jet',
    configLabel: '3-3 Narrowbody',
    exampleAircraft: '737 · A320 · A321 · 757',
    totalRows: 32,
    firstClassEnd: 4,
    wingStart: 12,
    wingEnd: 20,
    sections: [
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
    ],
    firstSections: [
      ['A', 'C'],
      ['D', 'F'],
    ],
    leftWindow: 'A',
    rightWindow: 'F',
    aheadWingNote: 'Ahead of the wing: quieter cabin and clearest downward terrain views.',
    overWingNote: 'Over the wing: wing and engine cover part of the downward view; moderate engine hum.',
    behindWingNote: 'Behind the wing: clear views past the trailing edge with slightly more engine noise.',
  },
  {
    id: 'narrowbody-2-3',
    shortLabel: '2-3 Jet',
    configLabel: '2-3 Narrowbody',
    exampleAircraft: 'A220 · Boeing 717',
    totalRows: 28,
    firstClassEnd: 3,
    wingStart: 11,
    wingEnd: 18,
    sections: [
      ['A', 'B'],
      ['C', 'D', 'E'],
    ],
    firstSections: [
      ['A', 'B'],
      ['C', 'D'],
    ],
    leftWindow: 'A',
    rightWindow: 'E',
    aheadWingNote: 'Ahead of the wing: quietest section on rear-engine/A220 jets with wide views.',
    overWingNote: 'Over the wing: partial downward obstruction over the wingbox.',
    behindWingNote: 'Behind the wing: clear view past the wing; noticeably louder near rear engines on 717.',
  },
  {
    id: 'regional-2-2',
    shortLabel: '2-2 Regional',
    configLabel: '2-2 Regional',
    exampleAircraft: 'E175 · E190 · CRJ · Dash 8',
    totalRows: 20,
    firstClassEnd: 3,
    wingStart: 8,
    wingEnd: 13,
    sections: [
      ['A', 'B'],
      ['C', 'D'],
    ],
    firstSections: [
      ['A'],
      ['C', 'D'],
    ],
    leftWindow: 'A',
    rightWindow: 'D',
    aheadWingNote: 'Forward cabin: quietest rows with unobstructed low-altitude views.',
    overWingNote: 'Mid-cabin wing zone: wing (or turboprop nacelle on Dash 8) frames the lower view.',
    behindWingNote: 'Aft cabin: clear downward views, louder on rear-mounted CRJ jets.',
  },
  {
    id: 'widebody-2-4-2',
    shortLabel: '2-4-2 Wide',
    configLabel: '2-4-2 Widebody',
    exampleAircraft: 'Airbus A330 · A340',
    totalRows: 42,
    firstClassEnd: 8,
    wingStart: 16,
    wingEnd: 27,
    sections: [
      ['A', 'B'],
      ['C', 'D', 'E', 'G'],
      ['H', 'J'],
    ],
    firstSections: [['A'], ['B', 'C'], ['D']],
    leftWindow: 'A',
    rightWindow: 'J',
    aheadWingNote: 'Forward cabin: quietest ride with wide twin-aisle window pairs.',
    overWingNote: 'Over the wing: long widebody wing blocks steep downward views.',
    behindWingNote: 'Behind the wing: open horizon and terrain views; slightly noisier aft of engines.',
  },
  {
    id: 'widebody-2-3-2',
    shortLabel: '2-3-2 Wide',
    configLabel: '2-3-2 Widebody',
    exampleAircraft: 'Boeing 767',
    totalRows: 40,
    firstClassEnd: 8,
    wingStart: 15,
    wingEnd: 26,
    sections: [
      ['A', 'B'],
      ['C', 'D', 'E'],
      ['F', 'G'],
    ],
    firstSections: [['A'], ['B', 'C'], ['D']],
    leftWindow: 'A',
    rightWindow: 'G',
    aheadWingNote: 'Forward cabin: quietest rows with two-seat window pairs.',
    overWingNote: 'Over the wing: wing spans most of the mid-cabin downward view.',
    behindWingNote: 'Behind the wing: clear downward views past the trailing edge.',
  },
  {
    id: 'widebody-3-3-3',
    shortLabel: '3-3-3 Wide',
    configLabel: '3-3-3 Widebody',
    exampleAircraft: 'Boeing 787 · Airbus A350',
    totalRows: 42,
    firstClassEnd: 8,
    wingStart: 16,
    wingEnd: 26,
    sections: [
      ['A', 'B', 'C'],
      ['D', 'E', 'G'],
      ['H', 'J', 'K'],
    ],
    firstSections: [['A'], ['D', 'G'], ['K']],
    leftWindow: 'A',
    rightWindow: 'K',
    aheadWingNote: 'Forward cabin: quieter and ahead of the swept composite wing.',
    overWingNote: 'Over the wing: large swept wing covers downward views (787 uses electronic dimmers).',
    behindWingNote: 'Behind the wing: unobstructed ground views with gentle widebody hum.',
  },
  {
    id: 'widebody-3-4-3',
    shortLabel: '3-4-3 Wide',
    configLabel: '3-4-3 Widebody',
    exampleAircraft: 'Boeing 777 · A380 · 747',
    totalRows: 45,
    firstClassEnd: 8,
    wingStart: 18,
    wingEnd: 29,
    sections: [
      ['A', 'B', 'C'],
      ['D', 'E', 'F', 'G'],
      ['H', 'J', 'K'],
    ],
    firstSections: [['A'], ['D', 'G'], ['K']],
    leftWindow: 'A',
    rightWindow: 'K',
    aheadWingNote: 'Forward cabin: quietest zone ahead of the massive wing root.',
    overWingNote: 'Over the wing: broad wing blocks steep downward views.',
    behindWingNote: 'Behind the wing: clearest wide-angle ground views past the trailing edge.',
  },
];

export const CABIN_FAMILY_BY_ID: Record<CabinFamilyId, CabinFamilySpec> = Object.fromEntries(
  CABIN_FAMILIES.map((f) => [f.id, f])
) as Record<CabinFamilyId, CabinFamilySpec>;

export interface IcaoAircraftInfo {
  icao: string;
  name: string;
  familyId: CabinFamilyId;
}

/**
 * Real ICAO aircraft type designators (as reported by adsb.lol / ADS-B / FAA) mapped to
 * human-readable aircraft names and their generic cabin family.
 */
export const ICAO_AIRCRAFT_REGISTRY: Record<string, IcaoAircraftInfo> = {
  // Boeing 737 family
  B737: { icao: 'B737', name: 'Boeing 737-700', familyId: 'narrowbody-3-3' },
  B738: { icao: 'B738', name: 'Boeing 737-800', familyId: 'narrowbody-3-3' },
  B739: { icao: 'B739', name: 'Boeing 737-900ER', familyId: 'narrowbody-3-3' },
  B37M: { icao: 'B37M', name: 'Boeing 737 MAX 7', familyId: 'narrowbody-3-3' },
  B38M: { icao: 'B38M', name: 'Boeing 737 MAX 8', familyId: 'narrowbody-3-3' },
  B39M: { icao: 'B39M', name: 'Boeing 737 MAX 9', familyId: 'narrowbody-3-3' },
  B3XM: { icao: 'B3XM', name: 'Boeing 737 MAX 10', familyId: 'narrowbody-3-3' },
  // Boeing 717 / 757
  B712: { icao: 'B712', name: 'Boeing 717-200', familyId: 'narrowbody-2-3' },
  B752: { icao: 'B752', name: 'Boeing 757-200', familyId: 'narrowbody-3-3' },
  B753: { icao: 'B753', name: 'Boeing 757-300', familyId: 'narrowbody-3-3' },
  // Boeing Widebodies
  B762: { icao: 'B762', name: 'Boeing 767-200', familyId: 'widebody-2-3-2' },
  B763: { icao: 'B763', name: 'Boeing 767-300ER', familyId: 'widebody-2-3-2' },
  B764: { icao: 'B764', name: 'Boeing 767-400ER', familyId: 'widebody-2-3-2' },
  B772: { icao: 'B772', name: 'Boeing 777-200ER', familyId: 'widebody-3-4-3' },
  B77L: { icao: 'B77L', name: 'Boeing 777-200LR', familyId: 'widebody-3-4-3' },
  B77W: { icao: 'B77W', name: 'Boeing 777-300ER', familyId: 'widebody-3-4-3' },
  B788: { icao: 'B788', name: 'Boeing 787-8 Dreamliner', familyId: 'widebody-3-3-3' },
  B789: { icao: 'B789', name: 'Boeing 787-9 Dreamliner', familyId: 'widebody-3-3-3' },
  B78X: { icao: 'B78X', name: 'Boeing 787-10 Dreamliner', familyId: 'widebody-3-3-3' },
  B744: { icao: 'B744', name: 'Boeing 747-400', familyId: 'widebody-3-4-3' },
  B748: { icao: 'B748', name: 'Boeing 747-8', familyId: 'widebody-3-4-3' },
  // Airbus Narrowbodies
  A318: { icao: 'A318', name: 'Airbus A318', familyId: 'narrowbody-3-3' },
  A319: { icao: 'A319', name: 'Airbus A319', familyId: 'narrowbody-3-3' },
  A19N: { icao: 'A19N', name: 'Airbus A319neo', familyId: 'narrowbody-3-3' },
  A320: { icao: 'A320', name: 'Airbus A320', familyId: 'narrowbody-3-3' },
  A20N: { icao: 'A20N', name: 'Airbus A320neo', familyId: 'narrowbody-3-3' },
  A321: { icao: 'A321', name: 'Airbus A321', familyId: 'narrowbody-3-3' },
  A21N: { icao: 'A21N', name: 'Airbus A321neo', familyId: 'narrowbody-3-3' },
  BCS1: { icao: 'BCS1', name: 'Airbus A220-100', familyId: 'narrowbody-2-3' },
  BCS3: { icao: 'BCS3', name: 'Airbus A220-300', familyId: 'narrowbody-2-3' },
  A221: { icao: 'A221', name: 'Airbus A220-100', familyId: 'narrowbody-2-3' },
  A223: { icao: 'A223', name: 'Airbus A220-300', familyId: 'narrowbody-2-3' },
  // Airbus Widebodies
  A332: { icao: 'A332', name: 'Airbus A330-200', familyId: 'widebody-2-4-2' },
  A333: { icao: 'A333', name: 'Airbus A330-300', familyId: 'widebody-2-4-2' },
  A338: { icao: 'A338', name: 'Airbus A330-800neo', familyId: 'widebody-2-4-2' },
  A339: { icao: 'A339', name: 'Airbus A330-900neo', familyId: 'widebody-2-4-2' },
  A343: { icao: 'A343', name: 'Airbus A340-300', familyId: 'widebody-2-4-2' },
  A346: { icao: 'A346', name: 'Airbus A340-600', familyId: 'widebody-2-4-2' },
  A359: { icao: 'A359', name: 'Airbus A350-900', familyId: 'widebody-3-3-3' },
  A35K: { icao: 'A35K', name: 'Airbus A350-1000', familyId: 'widebody-3-3-3' },
  A388: { icao: 'A388', name: 'Airbus A380-800', familyId: 'widebody-3-4-3' },
  // Regional Jets & Turboprops
  E170: { icao: 'E170', name: 'Embraer E170', familyId: 'regional-2-2' },
  E75S: { icao: 'E75S', name: 'Embraer E175', familyId: 'regional-2-2' },
  E75L: { icao: 'E75L', name: 'Embraer E175', familyId: 'regional-2-2' },
  E190: { icao: 'E190', name: 'Embraer E190', familyId: 'regional-2-2' },
  E195: { icao: 'E195', name: 'Embraer E195', familyId: 'regional-2-2' },
  E290: { icao: 'E290', name: 'Embraer E190-E2', familyId: 'regional-2-2' },
  E295: { icao: 'E295', name: 'Embraer E195-E2', familyId: 'regional-2-2' },
  CRJ2: { icao: 'CRJ2', name: 'Bombardier CRJ-200', familyId: 'regional-2-2' },
  CRJ7: { icao: 'CRJ7', name: 'Bombardier CRJ-700', familyId: 'regional-2-2' },
  CRJ9: { icao: 'CRJ9', name: 'Bombardier CRJ-900', familyId: 'regional-2-2' },
  CRJX: { icao: 'CRJX', name: 'Bombardier CRJ-1000', familyId: 'regional-2-2' },
  DH8D: { icao: 'DH8D', name: 'De Havilland Dash 8-400', familyId: 'regional-2-2' },
  AT72: { icao: 'AT72', name: 'ATR 72', familyId: 'regional-2-2' },
  AT76: { icao: 'AT76', name: 'ATR 72-600', familyId: 'regional-2-2' },
};

export function resolveAircraftFromIcao(icaoCode?: string | null): IcaoAircraftInfo | null {
  if (!icaoCode) return null;
  const clean = icaoCode.trim().toUpperCase();
  return ICAO_AIRCRAFT_REGISTRY[clean] ?? null;
}

export function inferCabinFamilyId(
  aircraftCode?: string,
  aircraftType?: string
): CabinFamilyId | null {
  const fromIcao = resolveAircraftFromIcao(aircraftCode);
  if (fromIcao) return fromIcao.familyId;

  const combined = `${aircraftCode || ''} ${aircraftType || ''}`.toUpperCase().trim();
  if (!combined) return null;

  if (/767|B76/.test(combined)) return 'widebody-2-3-2';
  if (/A33|330|A34|340/.test(combined)) return 'widebody-2-4-2';
  if (/777|B77|A38|380|747|B74/.test(combined)) return 'widebody-3-4-3';
  if (/787|B78|350|A35/.test(combined)) return 'widebody-3-3-3';
  if (/A22|220|BCS[13]|717|B71/.test(combined)) return 'narrowbody-2-3';
  if (/CRJ|E17|E75|E19|E29|ERJ|DASH|DH8|ATR|AT7/.test(combined)) return 'regional-2-2';
  if (/737|B73|B3[789X]M|A31[89]|A32[01]|A2[01]N|757|B75/.test(combined)) return 'narrowbody-3-3';
  return null;
}

export interface ClassifiedSeatMeta {
  side: 'LEFT' | 'RIGHT';
  position:
    | 'left-window'
    | 'left-middle'
    | 'left-aisle'
    | 'center-left-aisle'
    | 'center-middle'
    | 'center-right-aisle'
    | 'right-aisle'
    | 'right-middle'
    | 'right-window';
  label: string;
  isWindow: boolean;
}

/**
 * Classifies any seat letter into all 9 exact aircraft cabin positions:
 * Left Window, Left Middle, Left Aisle, Middle Left, Middle Middle, Middle Right,
 * Right Aisle, Right Middle, Right Window.
 * Handles airline letter variations (e.g. A330 center C-D-E-G vs C-D-F-G).
 */
export function classifySeatInSections(
  letter: string,
  sections: string[][]
): ClassifiedSeatMeta {
  const L = letter.trim().toUpperCase();
  const isWidebody = sections.length === 3;

  if (!isWidebody) {
    const leftSec = sections[0] ?? ['A', 'B', 'C'];
    const rightSec = sections[1] ?? ['D', 'E', 'F'];
    const lIdx = leftSec.indexOf(L);
    if (lIdx !== -1) {
      if (lIdx === 0) return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
      if (lIdx === leftSec.length - 1) return { side: 'LEFT', position: 'left-aisle', label: 'Left Aisle', isWindow: false };
      return { side: 'LEFT', position: 'left-middle', label: 'Left Middle', isWindow: false };
    }
    const rIdx = rightSec.indexOf(L);
    if (rIdx !== -1) {
      if (rIdx === rightSec.length - 1) return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
      if (rIdx === 0) return { side: 'RIGHT', position: 'right-aisle', label: 'Right Aisle', isWindow: false };
      return { side: 'RIGHT', position: 'right-middle', label: 'Right Middle', isWindow: false };
    }
    return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
  }

  const [leftSec, centerSec, rightSec] = sections;
  const lIdx = leftSec.indexOf(L);
  if (lIdx !== -1) {
    if (lIdx === 0) return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
    if (lIdx === leftSec.length - 1) return { side: 'LEFT', position: 'left-aisle', label: 'Left Aisle', isWindow: false };
    return { side: 'LEFT', position: 'left-middle', label: 'Left Middle', isWindow: false };
  }

  // Support both C-D-E-G (Delta A330) and C-D-F-G (Airbus standard) cleanly
  let cIdx = centerSec.indexOf(L);
  if (cIdx === -1 && L === 'F' && centerSec.includes('E') && centerSec.includes('G')) {
    cIdx = centerSec.indexOf('E');
  } else if (cIdx === -1 && L === 'E' && centerSec.includes('F') && centerSec.includes('G')) {
    cIdx = centerSec.indexOf('F');
  }
  if (cIdx !== -1) {
    if (cIdx === 0) {
      return { side: 'LEFT', position: 'center-left-aisle', label: 'Middle Left (Aisle)', isWindow: false };
    }
    if (cIdx === centerSec.length - 1) {
      return { side: 'RIGHT', position: 'center-right-aisle', label: 'Middle Right (Aisle)', isWindow: false };
    }
    if (centerSec.length === 4) {
      return cIdx === 1
        ? { side: 'LEFT', position: 'center-middle', label: 'Middle Left', isWindow: false }
        : { side: 'RIGHT', position: 'center-middle', label: 'Middle Right', isWindow: false };
    }
    return { side: 'LEFT', position: 'center-middle', label: 'Middle Middle', isWindow: false };
  }

  const rIdx = rightSec.indexOf(L);
  if (rIdx !== -1) {
    if (rIdx === rightSec.length - 1) return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
    if (rIdx === 0) return { side: 'RIGHT', position: 'right-aisle', label: 'Right Aisle', isWindow: false };
    return { side: 'RIGHT', position: 'right-middle', label: 'Right Middle', isWindow: false };
  }

  return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
}

export function classifySeatForAircraft(
  row: number,
  letter: string,
  aircraftCode?: string,
  aircraftType?: string
): ClassifiedSeatMeta {
  const famId = inferCabinFamilyId(aircraftCode, aircraftType) ?? 'narrowbody-3-3';
  const spec = CABIN_FAMILY_BY_ID[famId];
  const sections = row <= spec.firstClassEnd ? spec.firstSections : spec.sections;
  return classifySeatInSections(letter, sections);
}
