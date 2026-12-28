/**
 * Single shared airline registry used across flight number resolution, route planning,
 * callsign lookup, and display metadata.
 */

export interface AirlineMetadata {
  iata: string;
  icao: string;
  name: string;
  color: string;
  /** US regional operating carriers that commonly fly 4-digit flights under this marketing carrier */
  regionalPartners?: readonly string[];
}

export const AIRLINE_REGISTRY: Record<string, AirlineMetadata> = {
  AA: { iata: 'AA', icao: 'AAL', name: 'American Airlines', color: '#0078D2', regionalPartners: ['ENY', 'JIA', 'PDT', 'RPA', 'SKW'] },
  AC: { iata: 'AC', icao: 'ACA', name: 'Air Canada', color: '#D8292F' },
  AF: { iata: 'AF', icao: 'AFR', name: 'Air France', color: '#002157' },
  AI: { iata: 'AI', icao: 'AIC', name: 'Air India', color: '#E31837' },
  AM: { iata: 'AM', icao: 'AMX', name: 'Aeromexico', color: '#0B2343' },
  AR: { iata: 'AR', icao: 'ARG', name: 'Aerolíneas Argentinas', color: '#0082CA' },
  AS: { iata: 'AS', icao: 'ASA', name: 'Alaska Airlines', color: '#0065A4', regionalPartners: ['QXE', 'SKW'] },
  AV: { iata: 'AV', icao: 'AVA', name: 'Avianca', color: '#DA291C' },
  AY: { iata: 'AY', icao: 'FIN', name: 'Finnair', color: '#0B1560' },
  AZ: { iata: 'AZ', icao: 'ITY', name: 'ITA Airways', color: '#003B73' },
  B6: { iata: 'B6', icao: 'JBU', name: 'JetBlue', color: '#003876' },
  BA: { iata: 'BA', icao: 'BAW', name: 'British Airways', color: '#075AAA' },
  BR: { iata: 'BR', icao: 'EVA', name: 'EVA Air', color: '#007A33' },
  CA: { iata: 'CA', icao: 'CCA', name: 'Air China', color: '#C8102E' },
  CI: { iata: 'CI', icao: 'CAL', name: 'China Airlines', color: '#D52B1E' },
  CM: { iata: 'CM', icao: 'CMP', name: 'Copa Airlines', color: '#005DAA' },
  CX: { iata: 'CX', icao: 'CPA', name: 'Cathay Pacific', color: '#006564' },
  CZ: { iata: 'CZ', icao: 'CSN', name: 'China Southern', color: '#0082C8' },
  DE: { iata: 'DE', icao: 'CFG', name: 'Condor', color: '#F59E0B' },
  DL: { iata: 'DL', icao: 'DAL', name: 'Delta Air Lines', color: '#C8102E', regionalPartners: ['EDV', 'RPA', 'SKW'] },
  DY: { iata: 'DY', icao: 'NOZ', name: 'Norwegian', color: '#D81939' },
  EI: { iata: 'EI', icao: 'EIN', name: 'Aer Lingus', color: '#006272' },
  EK: { iata: 'EK', icao: 'UAE', name: 'Emirates', color: '#D71921' },
  ET: { iata: 'ET', icao: 'ETH', name: 'Ethiopian Airlines', color: '#007A3D' },
  EW: { iata: 'EW', icao: 'EWG', name: 'Eurowings', color: '#A61C4F' },
  EY: { iata: 'EY', icao: 'ETD', name: 'Etihad Airways', color: '#B4882E' },
  F9: { iata: 'F9', icao: 'FFT', name: 'Frontier Airlines', color: '#15803D' },
  FI: { iata: 'FI', icao: 'ICE', name: 'Icelandair', color: '#002B5C' },
  FJ: { iata: 'FJ', icao: 'FJI', name: 'Fiji Airways', color: '#1E293B' },
  FR: { iata: 'FR', icao: 'RYR', name: 'Ryanair', color: '#073590' },
  G4: { iata: 'G4', icao: 'AAY', name: 'Allegiant Air', color: '#005596' },
  GA: { iata: 'GA', icao: 'GIA', name: 'Garuda Indonesia', color: '#005E9C' },
  GF: { iata: 'GF', icao: 'GFA', name: 'Gulf Air', color: '#8C6E3B' },
  HA: { iata: 'HA', icao: 'HAL', name: 'Hawaiian Airlines', color: '#6B2D7B' },
  IB: { iata: 'IB', icao: 'IBE', name: 'Iberia', color: '#D7192D' },
  JL: { iata: 'JL', icao: 'JAL', name: 'Japan Airlines', color: '#C8102E' },
  JQ: { iata: 'JQ', icao: 'JST', name: 'Jetstar', color: '#FF5115' },
  KE: { iata: 'KE', icao: 'KAL', name: 'Korean Air', color: '#0064B0' },
  KL: { iata: 'KL', icao: 'KLM', name: 'KLM', color: '#00A1DE' },
  LA: { iata: 'LA', icao: 'LAN', name: 'LATAM Airlines', color: '#1B0088' },
  LH: { iata: 'LH', icao: 'DLH', name: 'Lufthansa', color: '#05164D' },
  LO: { iata: 'LO', icao: 'LOT', name: 'LOT Polish Airlines', color: '#13306B' },
  LX: { iata: 'LX', icao: 'SWR', name: 'SWISS', color: '#E2001A' },
  LY: { iata: 'LY', icao: 'ELY', name: 'EL AL', color: '#0038A8' },
  MH: { iata: 'MH', icao: 'MAS', name: 'Malaysia Airlines', color: '#002E6D' },
  MS: { iata: 'MS', icao: 'MSR', name: 'EgyptAir', color: '#003087' },
  MU: { iata: 'MU', icao: 'CES', name: 'China Eastern', color: '#C8102E' },
  MX: { iata: 'MX', icao: 'MXY', name: 'Breeze Airways', color: '#0076D6' },
  NH: { iata: 'NH', icao: 'ANA', name: 'ANA', color: '#00467F' },
  NK: { iata: 'NK', icao: 'NKS', name: 'Spirit Airlines', color: '#FACC15' },
  NZ: { iata: 'NZ', icao: 'ANZ', name: 'Air New Zealand', color: '#0F172A' },
  OS: { iata: 'OS', icao: 'AUA', name: 'Austrian Airlines', color: '#D81E05' },
  OZ: { iata: 'OZ', icao: 'AAR', name: 'Asiana Airlines', color: '#005BAC' },
  PD: { iata: 'PD', icao: 'POE', name: 'Porter Airlines', color: '#002855' },
  PR: { iata: 'PR', icao: 'PAL', name: 'Philippine Airlines', color: '#0038A8' },
  QF: { iata: 'QF', icao: 'QFA', name: 'Qantas', color: '#E40000' },
  QR: { iata: 'QR', icao: 'QTR', name: 'Qatar Airways', color: '#5C0632' },
  RJ: { iata: 'RJ', icao: 'RJA', name: 'Royal Jordanian', color: '#9E1B32' },
  SA: { iata: 'SA', icao: 'SAA', name: 'South African Airways', color: '#002F6C' },
  SK: { iata: 'SK', icao: 'SAS', name: 'SAS', color: '#000099' },
  SN: { iata: 'SN', icao: 'BEL', name: 'Brussels Airlines', color: '#002C77' },
  SQ: { iata: 'SQ', icao: 'SIA', name: 'Singapore Airlines', color: '#F4A900' },
  SU: { iata: 'SU', icao: 'AFL', name: 'Aeroflot', color: '#004B87' },
  SV: { iata: 'SV', icao: 'SVA', name: 'Saudia', color: '#006C35' },
  SY: { iata: 'SY', icao: 'SCX', name: 'Sun Country Airlines', color: '#F59E0B' },
  TG: { iata: 'TG', icao: 'THA', name: 'Thai Airways', color: '#5C1B6E' },
  TK: { iata: 'TK', icao: 'THY', name: 'Turkish Airlines', color: '#C8102E' },
  TP: { iata: 'TP', icao: 'TAP', name: 'TAP Air Portugal', color: '#00843D' },
  TS: { iata: 'TS', icao: 'TSC', name: 'Air Transat', color: '#0055A4' },
  U2: { iata: 'U2', icao: 'EZY', name: 'easyJet', color: '#FF6600' },
  UA: { iata: 'UA', icao: 'UAL', name: 'United Airlines', color: '#005DAA', regionalPartners: ['SKW', 'RPA', 'GJS', 'ASH', 'UCA'] },
  UX: { iata: 'UX', icao: 'AEA', name: 'Air Europa', color: '#0072CE' },
  VA: { iata: 'VA', icao: 'VOZ', name: 'Virgin Australia', color: '#E10A0A' },
  VN: { iata: 'VN', icao: 'HVN', name: 'Vietnam Airlines', color: '#005E7C' },
  VS: { iata: 'VS', icao: 'VIR', name: 'Virgin Atlantic', color: '#E10A0A' },
  VY: { iata: 'VY', icao: 'VLG', name: 'Vueling', color: '#FFCC00' },
  W6: { iata: 'W6', icao: 'WZZ', name: 'Wizz Air', color: '#C6007E' },
  WF: { iata: 'WF', icao: 'WIF', name: 'Widerøe', color: '#007A33' },
  WN: { iata: 'WN', icao: 'SWA', name: 'Southwest Airlines', color: '#304CB2' },
  WS: { iata: 'WS', icao: 'WJA', name: 'WestJet', color: '#009B9E' },
  XP: { iata: 'XP', icao: 'VXP', name: 'Avelo Airlines', color: '#5B21B6' },
};

export const AIRLINE_IATA_TO_ICAO: Record<string, string> = Object.fromEntries(
  Object.values(AIRLINE_REGISTRY).map((a) => [a.iata, a.icao])
);

const ICAO_TO_AIRLINE: Record<string, AirlineMetadata> = Object.fromEntries(
  Object.values(AIRLINE_REGISTRY).map((a) => [a.icao, a])
);

export const US_REGIONAL_PARTNERS: Record<string, readonly string[]> = {
  DL: ['EDV', 'RPA', 'SKW'],
  AA: ['ENY', 'JIA', 'PDT', 'RPA', 'SKW'],
  UA: ['SKW', 'RPA', 'GJS', 'ASH', 'UCA'],
  AS: ['QXE', 'SKW'],
};

export interface ParsedFlightCode {
  iata: string;
  icao: string;
  number: string;
  display: string;
  primaryCallsign: string;
  regionalCallsigns: string[];
  airlineName: string;
  brandColor: string;
}

export function getAirlineByCode(code: string): AirlineMetadata | undefined {
  const clean = code.trim().toUpperCase();
  return AIRLINE_REGISTRY[clean] ?? ICAO_TO_AIRLINE[clean];
}

const REGIONAL_OPERATOR_METADATA: Record<string, AirlineMetadata> = {
  RPA: { iata: 'DL', icao: 'RPA', name: 'Republic Airways', color: '#C8102E' },
  EDV: { iata: 'DL', icao: 'EDV', name: 'Endeavor Air', color: '#C8102E' },
  SKW: { iata: 'UA', icao: 'SKW', name: 'SkyWest Airlines', color: '#005DAA' },
  ENY: { iata: 'AA', icao: 'ENY', name: 'Envoy Air', color: '#0078D2' },
  JIA: { iata: 'AA', icao: 'JIA', name: 'PSA Airlines', color: '#0078D2' },
  PDT: { iata: 'AA', icao: 'PDT', name: 'Piedmont Airlines', color: '#0078D2' },
  GJS: { iata: 'UA', icao: 'GJS', name: 'GoJet Airlines', color: '#005DAA' },
  ASH: { iata: 'UA', icao: 'ASH', name: 'Mesa Airlines', color: '#005DAA' },
  UCA: { iata: 'UA', icao: 'UCA', name: 'CommuteAir', color: '#005DAA' },
  QXE: { iata: 'AS', icao: 'QXE', name: 'Horizon Air', color: '#0065A4' },
};

export function getAirlineByIcao(icao: string): AirlineMetadata | undefined {
  const clean = (icao || '').trim().toUpperCase();
  return ICAO_TO_AIRLINE[clean] ?? REGIONAL_OPERATOR_METADATA[clean];
}

/**
 * Parses a ticket flight number (e.g. "AS 1067", "DL5780", "ASA1067") into normalized
 * IATA/ICAO callsigns plus eligible US regional partner callsigns for 4-digit US flights.
 */
export function parseFlightCode(raw: string): ParsedFlightCode | null {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9\s]/g, '');
  if (!clean) return null;

  // 2-character IATA carrier (AA, B6, U2, 9E) + 1..4 digit flight number
  const iataMatch = clean.match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])\s*0*(\d{1,4})$/);
  if (iataMatch) {
    const iata = iataMatch[1];
    const num = iataMatch[2];
    const meta = AIRLINE_REGISTRY[iata];
    const icao = meta?.icao ?? iata;
    const partners = num.length === 4 ? US_REGIONAL_PARTNERS[iata] ?? [] : [];
    return {
      iata,
      icao,
      number: num,
      display: `${iata} ${num}`,
      primaryCallsign: `${icao}${num}`,
      regionalCallsigns: partners.map((p) => `${p}${num}`),
      airlineName: meta?.name ?? `${iata} Airlines`,
      brandColor: meta?.color ?? '#0A84FF',
    };
  }

  // 3-letter ICAO callsign (ASA1067, DAL650, RPA5780, EDV5780, SKW5780)
  const icaoMatch = clean.match(/^([A-Z]{3})\s*0*(\d{1,4})$/);
  if (icaoMatch) {
    const icao = icaoMatch[1];
    const num = icaoMatch[2];
    const mainlineMeta = ICAO_TO_AIRLINE[icao];
    const regionalMeta = REGIONAL_OPERATOR_METADATA[icao];
    const meta = mainlineMeta ?? regionalMeta;
    const iata = meta?.iata ?? icao;
    const partners =
      mainlineMeta && num.length >= 3 ? US_REGIONAL_PARTNERS[mainlineMeta.iata] ?? [] : [];
    return {
      iata,
      icao,
      number: num,
      display: mainlineMeta ? `${mainlineMeta.iata} ${num}` : `${icao} ${num}`,
      primaryCallsign: `${icao}${num}`,
      regionalCallsigns: partners.map((p) => `${p}${num}`),
      airlineName: meta?.name ?? icao,
      brandColor: meta?.color ?? '#0A84FF',
    };
  }

  return null;
}

/**
 * Returns ordered candidate ADS-B callsigns for a commercial flight number.
 */
export function buildCallsignCandidates(flightNumber: string): string[] {
  const parsed = parseFlightCode(flightNumber);
  if (!parsed) {
    const fallback = flightNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return fallback.length >= 3 ? [fallback] : [];
  }
  const out = [parsed.primaryCallsign, ...parsed.regionalCallsigns];
  const compact = `${parsed.iata}${parsed.number}`;
  if (!out.includes(compact)) out.push(compact);
  return out;
}
