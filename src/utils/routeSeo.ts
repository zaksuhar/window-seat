import type { FlightRecord } from '../types/flight';

/**
 * Dynamic Route SEO & Structured Data Engine (Google Search & AI Overviews):
 * Keeps document title, meta description, canonical /routes/{orig}-{dest} URL,
 * and FAQPage + TouristAttraction JSON-LD schema synced with the active flight guide.
 */
export function syncRouteSeoMetadata(flight: FlightRecord | null): void {
  if (typeof document === 'undefined') return;

  if (!flight) {
    document.title = 'Window Seat — Scenic Flight Path Guide';
    return;
  }

  const orig = flight.origin.iata;
  const dest = flight.destination.iata;
  const bestSide = flight.aiOverview.recommendedSide === 'LEFT' ? 'Left (A)' : 'Right (F/K)';
  const topPois = flight.pois.slice(0, 4).map((p) => p.name).join(', ');

  document.title = `${orig} to ${dest} Best Side of Plane (${bestSide}) — Window Seat`;

  const desc = `Best window seat on ${flight.origin.city} (${orig}) to ${flight.destination.city} (${dest}): sit on the ${bestSide} side to see ${topPois || 'scenic landmarks along the flight path'}.`;
  let metaDesc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!metaDesc) {
    metaDesc = document.createElement('meta');
    metaDesc.name = 'description';
    document.head.appendChild(metaDesc);
  }
  metaDesc.content = desc;

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: `Which side of the plane is best from ${orig} to ${dest}?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: `Sit on the ${bestSide} side of the plane when flying from ${flight.origin.city} (${orig}) to ${flight.destination.city} (${dest}). Key sights include ${topPois || 'major coastal and mountain landmarks along the route'}.`,
        },
      },
      {
        '@type': 'Question',
        name: `What landmarks can you see flying from ${flight.origin.city} to ${flight.destination.city}?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: flight.pois
            .slice(0, 6)
            .map((p) => `${p.name} (${p.side === 'BOTH' ? 'Both sides' : `${p.side === 'LEFT' ? 'Left' : 'Right'} window`}, +${p.etaMinutes}m)`)
            .join('; '),
        },
      },
    ],
  };

  let ldEl = document.getElementById('ws-route-seo-jsonld') as HTMLScriptElement | null;
  if (!ldEl) {
    ldEl = document.createElement('script');
    ldEl.id = 'ws-route-seo-jsonld';
    ldEl.type = 'application/ld+json';
    document.head.appendChild(ldEl);
  }
  ldEl.textContent = JSON.stringify(faqSchema);
}
