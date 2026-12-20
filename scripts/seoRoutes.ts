import fs from 'fs';
import path from 'path';

export interface SeoRouteGuide {
  origin: string;
  dest: string;
  originCity: string;
  destCity: string;
  bestSide: 'LEFT' | 'RIGHT';
  sleepSide: 'LEFT' | 'RIGHT';
  headline: string;
  summary: string;
  landmarks: string[];
  faqAnswer: string;
}

export const SEO_ROUTE_GUIDES: SeoRouteGuide[] = [
  {
    origin: 'JFK',
    dest: 'LHR',
    originCity: 'New York',
    destCity: 'London',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Greenland Fjords & Northern Lights',
    summary:
      'Eastbound flights from New York JFK to London Heathrow arc northeast across Newfoundland, Southern Greenland, and Scotland. Left-side windows (Seat A) face north toward Greenland glaciers, active aurora corridors, and stay shaded from southern sun glare.',
    landmarks: ['Manhattan Skyline on Takeoff', 'Newfoundland Coast', 'Southern Greenland Icecap & Fjords', 'Scottish Highlands & Thames Approach'],
    faqAnswer: 'For JFK to LHR, sit on the Left side (Seat A) for views of Greenland, Newfoundland, and the Northern Lights on clear nights—plus cooler shade on daytime crossings.',
  },
  {
    origin: 'LHR',
    dest: 'JFK',
    originCity: 'London',
    destCity: 'New York',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat K/F) for Greenland & Manhattan Skyline',
    summary:
      'Westbound flights from London Heathrow to New York JFK track south of Greenland before descending along Long Island. Right-side windows face north away from afternoon sun glare and frame Manhattan on standard runway approaches.',
    landmarks: ['Windsor Castle & Thames Departure', 'Southern Greenland Glaciers', 'Cape Cod & Long Island Sound', 'Manhattan Skyline & Statue of Liberty'],
    faqAnswer: 'For LHR to JFK, sit on the Right side (Seat F/K) for the best shade away from afternoon sun, Greenland views, and the Manhattan skyline on approach into JFK.',
  },
  {
    origin: 'KOA',
    dest: 'HNL',
    originCity: 'Kailua-Kona',
    destCity: 'Honolulu',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Kohala Lava Fields, Haleakalā & Diamond Head',
    summary:
      'Island hops from Kona to Honolulu sweep past Kona black lava fields, Maui’s 10,023-ft Haleakalā volcano, Lānaʻi cliffs, and Waikīkī Beach. Right-side windows capture nearly every major volcanic peak and Diamond Head Crater.',
    landmarks: ['Kohala Coast & Black Lava Fields', 'Haleakalā & South Maui Shoreline', 'Lānaʻi Red Cliffs & Auau Channel', 'Diamond Head Crater & Waikīkī Coast'],
    faqAnswer: 'For KOA to HNL, sit on the Right side (Seat F) for unobstructed views of Kohala Coast, Haleakalā, Molokaʻi sea cliffs, and Diamond Head Crater before landing.',
  },
  {
    origin: 'HNL',
    dest: 'KOA',
    originCity: 'Honolulu',
    destCity: 'Kailua-Kona',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Diamond Head, Maui & Mauna Kea',
    summary:
      'Departing Honolulu eastbound toward Kailua-Kona puts Waikīkī, Molokaʻi, Maui’s volcanic ridges, and Hawaiʻi Island’s Mauna Kea directly outside Left-side windows.',
    landmarks: ['Waikīkī & Diamond Head Climb', 'Molokaʻi & West Maui Mountains', 'Haleakalā Summit', 'Kohala Coast & Mauna Kea'],
    faqAnswer: 'For HNL to KOA, sit on the Left side (Seat A) to see Waikīkī, Maui, and Mauna Kea towering above the Kohala coast.',
  },
  {
    origin: 'OGG',
    dest: 'ITO',
    originCity: 'Kahului (Maui)',
    destCity: 'Hilo',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Haleakalā Summit & Hāmākua Coast Waterfalls',
    summary:
      'One of Hawaii’s most dramatic short hops: climbing out of Kahului reveals Haleakalā’s volcanic cinder cones before descending past lush Hāmākua Coast sea cliffs and rainforest waterfalls into Hilo.',
    landmarks: ['Haleakalā Summit & East Maui', 'Hāna Rainforest Coast', 'Waipiʻo Valley & Hāmākua Waterfalls', 'Mauna Kea & Hilo Bay'],
    faqAnswer: 'For OGG to ITO, sit on the Right side (Seat F) for close-up views of Haleakalā, Mauna Kea, and the Hāmākua Coast waterfalls.',
  },
  {
    origin: 'HNL',
    dest: 'JFK',
    originCity: 'Honolulu',
    destCity: 'New York',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Golden Gate, Rockies & Chicago Sunrise',
    summary:
      'Transpacific red-eyes from Honolulu to New York cross Northern California, the Sierra Nevada, and the Great Lakes before descending over New York. Left-side seats offer cooler shade and dramatic northern horizon views.',
    landmarks: ['Waikīkī Dusk Departure', 'Golden Gate & San Francisco Bay', 'Sierra Nevada & Rocky Mountains', 'Chicago Loop & Lake Michigan Sunrise'],
    faqAnswer: 'For HNL to JFK, sit on the Left side (Seat A) for San Francisco Bay lights, Lake Michigan sunrise, and minimal daytime sun glare.',
  },
  {
    origin: 'LGA',
    dest: 'MKE',
    originCity: 'New York (LaGuardia)',
    destCity: 'Milwaukee',
    bestSide: 'LEFT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Left (Seat A) for Manhattan Skyline, Niagara & Lake Michigan',
    summary:
      'Climbing out of LaGuardia gives stunning Midtown Manhattan views before tracking across the Finger Lakes, Great Lakes shoreline, and Lake Michigan approach into Milwaukee.',
    landmarks: ['Midtown Manhattan & Central Park', 'Finger Lakes', 'Lake Erie & Detroit River', 'Lake Michigan Shoreline'],
    faqAnswer: 'For LGA to MKE, sit on the Left side (Seat A) for the best Manhattan skyline views after takeoff and Lake Michigan on approach.',
  },
  {
    origin: 'SFO',
    dest: 'NRT',
    originCity: 'San Francisco',
    destCity: 'Tokyo (Narita)',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat K/F) for Golden Gate, Aleutian Volcanoes & Mount Fuji',
    summary:
      'Great-circle flights from San Francisco to Tokyo arc north near Alaska’s Aleutian Islands before descending along Japan’s Honshu coast. Right-side seats face north away from sun glare and offer Mt. Fuji views on clear approaches.',
    landmarks: ['Golden Gate Bridge', 'Aleutian Volcanic Arc', 'Kamchatka & Kuril Islands', 'Mount Fuji & Tokyo Bay'],
    faqAnswer: 'For SFO to NRT, sit on the Right side (Seat F/K) for the Aleutian Islands, cooler shade, and possible Mount Fuji views approaching Tokyo.',
  },
  {
    origin: 'SEA',
    dest: 'ANC',
    originCity: 'Seattle',
    destCity: 'Anchorage',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Mount Rainier, Inside Passage & Glaciers',
    summary:
      'Arguably North America’s most scenic flight: Right-side windows trace the Cascade peaks, British Columbia’s coastal fjords, the massive Malaspina Glacier, and the Chugach Mountains into Anchorage.',
    landmarks: ['Mount Rainier & Cascade Range', 'BC Inside Passage Fjords', 'Mount St. Elias & Malaspina Glacier', 'Chugach Mountains & Cook Inlet'],
    faqAnswer: 'For SEA to ANC, sit on the Right side (Seat F) for nonstop coastal mountains, glaciers, and the Inside Passage.',
  },
  {
    origin: 'JFK',
    dest: 'ZRH',
    originCity: 'New York',
    destCity: 'Zurich',
    bestSide: 'RIGHT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Right (Seat K/F) for Swiss Alps Approaches (Left for Aurora)',
    summary:
      'Overnight flights to Zurich cross the North Atlantic and descend across France into Switzerland, where Right-side windows look south toward the snow-capped Bernese Alps on clear mornings.',
    landmarks: ['New York Harbor Departure', 'North Atlantic Dawn', 'Paris Basin', 'Swiss Alps & Lake Zurich'],
    faqAnswer: 'For JFK to ZRH, sit on the Right side (Seat F/K) for morning views of the Swiss Alps, or Left (Seat A) for Northern Lights over the Atlantic.',
  },
  {
    origin: 'JFK',
    dest: 'LAX',
    originCity: 'New York',
    destCity: 'Los Angeles',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Cooler Shade, Rockies & Hollywood Hills',
    summary:
      'Westbound transcon flights face southern sun on the left all afternoon. Right-side windows stay shaded and frame the Colorado Rockies, Grand Canyon region, and San Gabriel Mountains into LAX.',
    landmarks: ['Manhattan & Hudson River', 'Colorado Rockies', 'Grand Canyon & Mojave Desert', 'Downtown LA & Hollywood Sign'],
    faqAnswer: 'For JFK to LAX, sit on the Right side (Seat F) to avoid afternoon sun glare and see the Rockies and Downtown LA on approach.',
  },
  {
    origin: 'LAX',
    dest: 'JFK',
    originCity: 'Los Angeles',
    destCity: 'New York',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Shaded Views, Rockies & Manhattan',
    summary:
      'Eastbound flights from LAX to JFK stay cooler and darker on the Left side while passing north of the Grand Canyon, across the Rockies, and down the Hudson Valley into New York.',
    landmarks: ['Santa Monica Bay', 'Sierra Nevada & Rockies', 'Great Lakes', 'Manhattan Skyline & Brooklyn'],
    faqAnswer: 'For LAX to JFK, sit on the Left side (Seat A) for shade away from southern sun and sweeping Manhattan views on arrival.',
  },
  {
    origin: 'SFO',
    dest: 'HNL',
    originCity: 'San Francisco',
    destCity: 'Honolulu',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Golden Gate, Molokaʻi & Diamond Head',
    summary:
      'Departing SFO toward Honolulu gives dramatic Golden Gate views before crossing the Pacific and approaching Oʻahu past Molokaʻi’s sea cliffs and Waikīkī Beach.',
    landmarks: ['Golden Gate & Marin Headlands', 'Pacific Cloud Deck', 'Molokaʻi Sea Cliffs', 'Diamond Head & Waikīkī'],
    faqAnswer: 'For SFO to HNL, sit on the Right side (Seat F) for cooler shade and iconic Diamond Head & Waikīkī views on approach.',
  },
  {
    origin: 'DEN',
    dest: 'KOA',
    originCity: 'Denver',
    destCity: 'Kailua-Kona',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat F) for Rocky Mountains, Sierra Nevada & Mauna Kea',
    summary:
      'Climbing west out of Denver crosses the snow-capped Rockies and Sierra Nevada before a long Pacific glide into Kailua-Kona with Mauna Kea rising on the left/right approach.',
    landmarks: ['Colorado Rocky Mountains', 'Lake Tahoe & Sierra Nevada', 'California Coastline', 'Kohala Coast & Mauna Kea'],
    faqAnswer: 'For DEN to KOA, sit on the Right side (Seat F) to stay out of direct southern sun and enjoy Rockies and Lake Tahoe views.',
  },
  {
    origin: 'LAX',
    dest: 'SYD',
    originCity: 'Los Angeles',
    destCity: 'Sydney',
    bestSide: 'LEFT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Left (Seat A) for Sydney Opera House & Harbour Bridge',
    summary:
      'Ultra-long-haul overnight flights across the South Pacific arrive in Sydney at dawn—Left-side windows often capture the golden sunrise and iconic Sydney Harbour Bridge & Opera House on southern approaches.',
    landmarks: ['California Coast Dusk', 'Fiji & South Pacific Atolls', 'Sydney Northern Beaches', 'Sydney Harbour Bridge & Opera House'],
    faqAnswer: 'For LAX to SYD, sit on the Left side (Seat A) for sunrise and the best chance at Sydney Opera House & Harbour views on approach.',
  },
  {
    origin: 'JFK',
    dest: 'CDG',
    originCity: 'New York',
    destCity: 'Paris',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Northern Lights & Normandy Coast',
    summary:
      'Overnight flights from New York to Paris track across Atlantic Canada and Ireland before descending over Normandy into Charles de Gaulle.',
    landmarks: ['Long Island Sound', 'Nova Scotia & Newfoundland', 'Irish Coast & English Channel', 'Normandy & Paris Basin'],
    faqAnswer: 'For JFK to CDG, sit on the Left side (Seat A) for aurora potential over the North Atlantic and cooler morning shade.',
  },
  {
    origin: 'EWR',
    dest: 'KEF',
    originCity: 'Newark',
    destCity: 'Reykjavík (Keflavík)',
    bestSide: 'LEFT',
    sleepSide: 'LEFT',
    headline: 'Sit on the Left (Seat A) for Aurora Borealis & Greenland Icecap',
    summary:
      'One of the world’s premier Northern Lights flights: Left-side windows look directly poleward into the Arctic auroral oval and frame Iceland’s volcanic Reykjanes Peninsula at dawn.',
    landmarks: ['New York Skyline', 'Labrador Sea Aurora Oval', 'Southern Greenland', 'Reykjanes Peninsula & Blue Lagoon'],
    faqAnswer: 'For EWR to KEF, sit on the Left side (Seat A) for the highest chance of seeing the Northern Lights and Greenland.',
  },
  {
    origin: 'LAX',
    dest: 'NRT',
    originCity: 'Los Angeles',
    destCity: 'Tokyo (Narita)',
    bestSide: 'RIGHT',
    sleepSide: 'RIGHT',
    headline: 'Sit on the Right (Seat K/F) for Cooler Shade, Alaska & Mount Fuji',
    summary:
      'Tracking north along the Pacific Rim keeps Right-side windows shaded from southern glare while revealing the Pacific Northwest, Aleutians, and Japan’s coastline.',
    landmarks: ['California Coast', 'Aleutian Islands', 'Honshu Coastline', 'Mount Fuji (Clear Approaches)'],
    faqAnswer: 'For LAX to NRT, sit on the Right side (Seat F/K) for shade away from afternoon sun and northern Pacific island views.',
  },
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateSeoRoutePages(distDir: string, basePath: string): void {
  const siteOrigin = 'https://zaksuhar.github.io';
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const siteRootUrl = `${siteOrigin}${normalizedBase}`;
  const routesDir = path.join(distDir, 'routes');
  fs.mkdirSync(routesDir, { recursive: true });

  const sitemapUrls: string[] = [siteRootUrl, `${siteRootUrl}routes/`];

  for (const r of SEO_ROUTE_GUIDES) {
    const slug = `${r.origin.toLowerCase()}-${r.dest.toLowerCase()}`;
    const routeDir = path.join(routesDir, slug);
    fs.mkdirSync(routeDir, { recursive: true });

    const pageUrl = `${siteRootUrl}routes/${slug}/`;
    const launchUrl = `${normalizedBase}?from=${r.origin}&to=${r.dest}`;
    sitemapUrls.push(pageUrl);

    const faqJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: `Which side of the plane is best for ${r.originCity} (${r.origin}) to ${r.destCity} (${r.dest})?`,
          acceptedAnswer: {
            '@type': 'Answer',
            text: r.faqAnswer,
          },
        },
        {
          '@type': 'Question',
          name: `Which side should I sit on to sleep on ${r.origin} to ${r.dest}?`,
          acceptedAnswer: {
            '@type': 'Answer',
            text: `For minimal sun glare and a cooler cabin on ${r.origin} to ${r.dest}, choose the ${r.sleepSide === 'LEFT' ? 'Left side (Seat A)' : 'Right side (Seat F/K)'}.`,
          },
        },
      ],
    };

    const html = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Best Side of the Plane: ${escapeHtml(r.originCity)} (${r.origin}) to ${escapeHtml(r.destCity)} (${r.dest}) — Window Seat</title>
  <meta name="description" content="${escapeHtml(r.faqAnswer)}" />
  <link rel="canonical" href="${pageUrl}" />
  <meta property="og:title" content="Best Side of the Plane: ${r.origin} → ${r.dest} | Window Seat" />
  <meta property="og:description" content="${escapeHtml(r.faqAnswer)}" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${pageUrl}" />
  <link rel="icon" type="image/svg+xml" href="${normalizedBase}icon.svg" />
  <script type="application/ld+json">${JSON.stringify(faqJsonLd)}</script>
  <style>
    body{margin:0;background:#06070A;color:#F5F7FA;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;line-height:1.6}
    .wrap{max-width:760px;margin:0 auto;padding:32px 20px 64px}
    .nav{display:flex;justify-content:space-between;align-items:center;padding-bottom:24px;border-bottom:1px solid rgba(255,255,255,.08)}
    .brand{color:#fff;text-decoration:none;font-weight:700;font-size:16px;display:flex;align-items:center;gap:10px}
    .cta{display:inline-flex;align-items:center;gap:8px;background:#fff;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px}
    .card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:22px;padding:22px;margin:18px 0}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0}
    .kicker{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,255,255,.5)}
    .big{font-size:22px;font-weight:800;margin-top:4px}
    .green{color:#30D158}
    ul{padding-left:20px;color:rgba(255,255,255,.8)}
    li{margin:6px 0}
    a.link{color:#38BDF8;text-decoration:none}
    @media(max-width:540px){.grid{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <div class="wrap">
    <nav class="nav">
      <a class="brand" href="${normalizedBase}">Window Seat</a>
      <a class="link" href="${normalizedBase}routes/">All Route Guides</a>
    </nav>
    <p class="kicker" style="margin-top:24px">${r.origin} → ${r.dest} · Window Seat Guide</p>
    <h1 style="font-size:32px;line-height:1.18;margin:8px 0 12px">${escapeHtml(r.originCity)} to ${escapeHtml(r.destCity)}: Best Side of the Plane</h1>
    <p style="color:rgba(255,255,255,.72);font-size:16px">${escapeHtml(r.summary)}</p>

    <div class="grid">
      <div class="card" style="margin:0">
        <div class="kicker">Best Side for Views</div>
        <div class="big green">${r.bestSide === 'LEFT' ? 'Left Window (Seat A)' : 'Right Window (Seat F/K)'}</div>
      </div>
      <div class="card" style="margin:0">
        <div class="kicker">Best Side to Sleep</div>
        <div class="big">${r.sleepSide === 'LEFT' ? 'Left Window (Shaded)' : 'Right Window (Shaded)'}</div>
      </div>
    </div>

    <div style="margin:24px 0">
      <a class="cta" href="${launchUrl}">Open Interactive 3D Flight Map (${r.origin} → ${r.dest}) →</a>
    </div>

    <div class="card">
      <div class="kicker">Key Landmarks Along This Flight Path</div>
      <ul>${r.landmarks.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    </div>

    <div class="card">
      <div class="kicker">Quick Answer</div>
      <h2 style="font-size:18px;margin:6px 0">${escapeHtml(r.headline)}</h2>
      <p style="color:rgba(255,255,255,.75);margin:0">${escapeHtml(r.faqAnswer)}</p>
    </div>
  </div>
</body>
</html>`;

    fs.writeFileSync(path.join(routeDir, 'index.html'), html, 'utf-8');
  }

  // Generate /routes/index.html directory page
  const indexHtml = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Scenic Flight Path Guides — Window Seat</title>
  <meta name="description" content="Explore Left vs. Right window seat guides, sun glare maps, and 3D flight paths for the world's most scenic routes." />
  <link rel="canonical" href="${siteRootUrl}routes/" />
  <link rel="icon" type="image/svg+xml" href="${normalizedBase}icon.svg" />
  <style>
    body{margin:0;background:#06070A;color:#F5F7FA;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;line-height:1.5}
    .wrap{max-width:860px;margin:0 auto;padding:32px 20px 64px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin-top:20px}
    .tile{display:block;text-decoration:none;color:#fff;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:18px;padding:16px}
    .tile:hover{background:rgba(255,255,255,.08)}
    .code{font-size:12px;font-weight:700;color:#38BDF8;letter-spacing:.04em}
    .title{font-size:16px;font-weight:700;margin:4px 0}
    .sub{font-size:12px;color:rgba(255,255,255,.55)}
  </style>
</head>
<body>
  <div class="wrap">
    <a href="${normalizedBase}" style="color:#38BDF8;text-decoration:none;font-size:13px;font-weight:600">← Back to Interactive 3D Map</a>
    <h1 style="font-size:30px;margin:12px 0 6px">Scenic Flight Path &amp; Window Seat Guides</h1>
    <p style="color:rgba(255,255,255,.65);margin:0">Pick any route below for Left vs. Right window ratings, sun glare, and live 3D flight preview.</p>
    <div class="grid">
      ${SEO_ROUTE_GUIDES.map(
        (r) => `<a class="tile" href="${normalizedBase}routes/${r.origin.toLowerCase()}-${r.dest.toLowerCase()}/">
          <div class="code">${r.origin} → ${r.dest} · Best: ${r.bestSide}</div>
          <div class="title">${escapeHtml(r.originCity)} to ${escapeHtml(r.destCity)}</div>
          <div class="sub">${escapeHtml(r.landmarks[0])}</div>
        </a>`
      ).join('')}
    </div>
  </div>
</body>
</html>`;
  fs.writeFileSync(path.join(routesDir, 'index.html'), indexHtml, 'utf-8');

  // Generate sitemap.xml and robots.txt
  const today = new Date().toISOString().slice(0, 10);
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map(
    (u) => `  <url>
    <loc>${u}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
  </url>`
  )
  .join('\n')}
</urlset>`;
  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf-8');

  const robotsTxt = `User-agent: *
Allow: /
Sitemap: ${siteRootUrl}sitemap.xml
`;
  fs.writeFileSync(path.join(distDir, 'robots.txt'), robotsTxt, 'utf-8');
}
