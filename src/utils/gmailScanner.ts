import { formatLocalDateISO } from './flightTime';

export interface ExtractedGmailFlight {
  id: string;
  flightNumber: string;
  airlineName: string;
  originQuery: string;
  destinationQuery: string;
  departureDate: string;
  seatCode?: string;
  bookingCode?: string;
  emailSubject: string;
  emailFrom: string;
  emailDate: string;
}

interface GmailMessagePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

interface GmailMessageResponse {
  id: string;
  snippet?: string;
  payload?: {
    mimeType?: string;
    headers?: Array<{ name?: string; value?: string }>;
    body?: { data?: string };
    parts?: GmailMessagePart[];
  };
}

function decodeBase64Url(data: string): string {
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBodyText(part?: GmailMessagePart): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  if (part.parts && part.parts.length > 0) {
    const plainChunks = part.parts
      .map((p) => (p.mimeType === 'text/plain' && p.body?.data ? decodeBase64Url(p.body.data) : ''))
      .filter(Boolean);
    if (plainChunks.length > 0) {
      return plainChunks.join('\n');
    }
    for (const sub of part.parts) {
      const nested = extractBodyText(sub);
      if (nested) return nested;
    }
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return stripHtml(decodeBase64Url(part.body.data));
  }
  if (part.body?.data) {
    return stripHtml(decodeBase64Url(part.body.data));
  }
  return '';
}

function getHeader(
  headers: Array<{ name?: string; value?: string }> | undefined,
  target: string
): string {
  if (!headers) return '';
  const match = headers.find((h) => h.name?.toLowerCase() === target.toLowerCase());
  return match?.value ?? '';
}

function extractFlightsFromEmailsLocally(
  emails: Array<{
    id: string;
    subject: string;
    from: string;
    date: string;
    snippet: string;
    body: string;
  }>
): ExtractedGmailFlight[] {
  const results: ExtractedGmailFlight[] = [];
  const seen = new Set<string>();

  for (const email of emails) {
    const combined = `${email.subject}\n${email.snippet}\n${email.body}`;
    const routeMatch =
      combined.match(/\b([A-Z]{3})\s*(?:->|→|–|-|to)\s*([A-Z]{3})\b/) ??
      combined.match(/\(([A-Z]{3})\)[\s\S]{0,40}\(([A-Z]{3})\)/);
    if (!routeMatch) continue;

    const originQuery = routeMatch[1];
    const destinationQuery = routeMatch[2];
    if (originQuery === destinationQuery) continue;

    const flightMatch = combined.match(/\b([A-Z]{2})\s?(\d{2,4})\b/);
    const flightNumber = flightMatch ? `${flightMatch[1]} ${flightMatch[2]}` : '';
    const seatMatch = combined.match(/\bSeat\s*(?:#|:)?\s*(\d{1,2}[A-K])\b/i);
    const pnrMatch = combined.match(/\b(?:Confirmation|Record Locator|PNR|Booking)\s*(?:#|:)?\s*([A-Z0-9]{6})\b/i);
    const isoDateMatch = combined.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const fallbackDate = (() => {
      const parsed = Date.parse(email.date);
      return Number.isFinite(parsed)
        ? formatLocalDateISO(new Date(parsed))
        : formatLocalDateISO();
    })();

    const key = `${flightNumber}-${originQuery}-${destinationQuery}-${isoDateMatch?.[1] || fallbackDate}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      id: `gmail-flight-${Date.now()}-${results.length}`,
      flightNumber,
      airlineName: email.from.replace(/<.*?>/g, '').trim() || 'Airline Itinerary',
      originQuery,
      destinationQuery,
      departureDate: isoDateMatch?.[1] || fallbackDate,
      seatCode: seatMatch?.[1]?.toUpperCase(),
      bookingCode: pnrMatch?.[1]?.toUpperCase(),
      emailSubject: email.subject,
      emailFrom: email.from,
      emailDate: email.date,
    });
  }

  return results;
}

export async function scanGmailForFlights(accessToken: string): Promise<{
  flights: ExtractedGmailFlight[];
  scannedMessagesCount: number;
}> {
  const query = encodeURIComponent(
    '(flight OR itinerary OR "boarding pass" OR "flight confirmation" OR "trip confirmation" OR airline OR e-ticket OR PNR)'
  );
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=15&q=${query}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (listRes.status === 401 || listRes.status === 403) {
    throw new Error('GMAIL_AUTH_EXPIRED');
  }

  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    throw new Error(`Gmail search failed (${listRes.status}): ${errText || listRes.statusText}`);
  }

  const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const messageRefs = listData.messages ?? [];
  if (messageRefs.length === 0) {
    return { flights: [], scannedMessagesCount: 0 };
  }

  const idsToFetch = messageRefs.slice(0, 12).map((m) => m.id);
  const messageDetails = await Promise.all(
    idsToFetch.map(async (id) => {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );
      if (msgRes.status === 401 || msgRes.status === 403) {
        throw new Error('GMAIL_AUTH_EXPIRED');
      }
      if (!msgRes.ok) return null;
      return (await msgRes.json()) as GmailMessageResponse;
    })
  );

  const emailPayloads = messageDetails
    .filter((m): m is GmailMessageResponse => m !== null)
    .map((m) => {
      const headers = m.payload?.headers;
      const subject = getHeader(headers, 'Subject') || '(No Subject)';
      const from = getHeader(headers, 'From');
      const date = getHeader(headers, 'Date');
      const bodyText = extractBodyText(m.payload) || m.snippet || '';
      return {
        id: m.id,
        subject,
        from,
        date,
        snippet: m.snippet ?? '',
        body: bodyText.slice(0, 2600),
      };
    });

  if (emailPayloads.length === 0) {
    return { flights: [], scannedMessagesCount: 0 };
  }

  const flights = extractFlightsFromEmailsLocally(emailPayloads);

  return {
    flights,
    scannedMessagesCount: emailPayloads.length,
  };
}
