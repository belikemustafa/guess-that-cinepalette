import zlib from 'node:zlib';
import { test as base, expect } from '@playwright/test';

/**
 * Generates a valid, deterministic solid/gradient PNG buffer using Node's built-in zlib.
 * Keeps canvas color extraction and still pixel analysis 100% offline and deterministic.
 */
function createTestPngBuffer(rBase, gBase, bBase, width = 16, height = 9) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawRows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0; // filter: None
    for (let x = 0; x < width; x++) {
      row[1 + x * 3] = Math.min(250, Math.max(10, (rBase + x * 7) % 240));
      row[1 + x * 3 + 1] = Math.min(250, Math.max(10, (gBase + y * 11) % 240));
      row[1 + x * 3 + 2] = Math.min(250, Math.max(10, (bBase + (x + y) * 5) % 240));
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_CACHE = new Map();
function pngForPath(pathname) {
  if (PNG_CACHE.has(pathname)) return PNG_CACHE.get(pathname);
  let hash = 0;
  for (let i = 0; i < pathname.length; i++) hash = (hash * 31 + pathname.charCodeAt(i)) >>> 0;
  const buf = createTestPngBuffer(40 + (hash % 150), 50 + ((hash >> 4) % 150), 60 + ((hash >> 8) % 150));
  PNG_CACHE.set(pathname, buf);
  return buf;
}

export const MOCK_MOVIES = {
  27205: {
    id: 27205,
    title: 'Inception',
    release_date: '2010-07-15',
    original_language: 'en',
    vote_average: 8.4,
    vote_count: 35000,
    popularity: 92,
    runtime: 148,
    revenue: 829000000,
    budget: 160000000,
    status: 'Released',
    tagline: 'Your mind is the scene of the crime.',
    overview: 'A thief who steals corporate secrets through dream-sharing technology takes on an inception job.',
    poster_path: '/inception_poster.jpg',
    backdrop_path: '/inception_hero.jpg',
    genres: [
      { id: 878, name: 'Science Fiction' },
      { id: 28, name: 'Action' },
      { id: 53, name: 'Thriller' },
    ],
    production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
    production_companies: [{ id: 174, name: 'Warner Bros. Pictures', logo_path: '/wb_logo.png' }],
    release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }] },
    keywords: { keywords: [{ name: 'dream' }, { name: 'heist' }, { name: 'subconscious' }] },
    credits: {
      crew: [
        { id: 525, name: 'Christopher Nolan', job: 'Director', profile_path: '/nolan.jpg' },
        { id: 556, name: 'Emma Thomas', job: 'Producer', profile_path: '/thomas.jpg' },
        { id: 947, name: 'Hans Zimmer', job: 'Original Music Composer' },
        { id: 559, name: 'Wally Pfister', job: 'Director of Photography' },
      ],
      cast: [
        { id: 6193, name: 'Leonardo DiCaprio', profile_path: '/leo.jpg' },
        { id: 24045, name: 'Joseph Gordon-Levitt', profile_path: '/jgl.jpg' },
        { id: 2524, name: 'Tom Hardy', profile_path: '/hardy.jpg' },
        { id: 27578, name: 'Elliot Page', profile_path: '/page.jpg' },
        { id: 3899, name: 'Ken Watanabe', profile_path: '/ken.jpg' },
      ],
    },
    images: {
      backdrops: [
        { file_path: '/inception_hero.jpg', iso_639_1: null, vote_count: 90 },
        { file_path: '/inception_still1.jpg', iso_639_1: null, vote_count: 0 },
        { file_path: '/inception_still2.jpg', iso_639_1: null, vote_count: 2 },
        { file_path: '/inception_still3.jpg', iso_639_1: null, vote_count: 5 },
        { file_path: '/inception_still4.jpg', iso_639_1: null, vote_count: 1 },
        { file_path: '/inception_still5.jpg', iso_639_1: null, vote_count: 0 },
      ],
    },
  },
  157336: {
    id: 157336,
    title: 'Interstellar',
    release_date: '2014-11-05',
    original_language: 'en',
    vote_average: 8.5,
    vote_count: 34000,
    popularity: 95,
    runtime: 169,
    revenue: 701000000,
    budget: 165000000,
    status: 'Released',
    tagline: 'Mankind was born on Earth. It was never meant to die here.',
    overview: 'A team of explorers travel through a wormhole in space to ensure humanity survives.',
    poster_path: '/interstellar_poster.jpg',
    backdrop_path: '/interstellar_hero.jpg',
    genres: [
      { id: 878, name: 'Science Fiction' },
      { id: 18, name: 'Drama' },
      { id: 12, name: 'Adventure' },
    ],
    production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
    production_companies: [{ id: 174, name: 'Warner Bros. Pictures', logo_path: '/wb_logo.png' }],
    release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }] },
    keywords: { keywords: [{ name: 'space' }, { name: 'wormhole' }, { name: 'time' }] },
    credits: {
      crew: [
        { id: 525, name: 'Christopher Nolan', job: 'Director', profile_path: '/nolan.jpg' },
        { id: 556, name: 'Emma Thomas', job: 'Producer', profile_path: '/thomas.jpg' },
        { id: 947, name: 'Hans Zimmer', job: 'Original Music Composer' },
        { id: 74401, name: 'Hoyte van Hoytema', job: 'Director of Photography' },
      ],
      cast: [
        { id: 10297, name: 'Matthew McConaughey', profile_path: '/matt.jpg' },
        { id: 1813, name: 'Anne Hathaway', profile_path: '/anne.jpg' },
        { id: 83002, name: 'Jessica Chastain', profile_path: '/jessica.jpg' },
        { id: 3895, name: 'Michael Caine', profile_path: '/caine.jpg' },
        { id: 1892, name: 'Matt Damon', profile_path: '/damon.jpg' },
      ],
    },
    images: {
      backdrops: [
        { file_path: '/interstellar_hero.jpg', iso_639_1: null, vote_count: 85 },
        { file_path: '/interstellar_still1.jpg', iso_639_1: null, vote_count: 0 },
        { file_path: '/interstellar_still2.jpg', iso_639_1: null, vote_count: 3 },
        { file_path: '/interstellar_still3.jpg', iso_639_1: null, vote_count: 4 },
      ],
    },
  },
};

export const MOCK_TV = {
  1396: {
    id: 1396,
    name: 'Breaking Bad',
    first_air_date: '2008-01-20',
    original_language: 'en',
    origin_country: ['US'],
    vote_average: 8.9,
    vote_count: 14000,
    popularity: 88,
    number_of_episodes: 62,
    number_of_seasons: 5,
    status: 'Ended',
    tagline: 'Change the equation.',
    overview: 'A high school chemistry teacher diagnosed with cancer turns to making meth.',
    poster_path: '/bb_poster.jpg',
    backdrop_path: '/bb_hero.jpg',
    genres: [
      { id: 18, name: 'Drama' },
      { id: 80, name: 'Crime' },
    ],
    networks: [{ id: 174, name: 'AMC', logo_path: '/amc_logo.png' }],
    production_companies: [{ id: 11073, name: 'Sony Pictures Television', logo_path: '/sony_logo.png' }],
    content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] },
    keywords: { results: [{ name: 'chemistry' }, { name: 'desert' }, { name: 'cartel' }] },
    created_by: [{ id: 66633, name: 'Vince Gilligan', profile_path: '/vince.jpg' }],
    credits: {
      crew: [{ id: 66633, name: 'Vince Gilligan', job: 'Director', profile_path: '/vince.jpg' }],
      cast: [
        { id: 17419, name: 'Bryan Cranston', profile_path: '/bryan.jpg' },
        { id: 84497, name: 'Aaron Paul', profile_path: '/aaron.jpg' },
        { id: 134531, name: 'Anna Gunn', profile_path: '/anna.jpg' },
        { id: 14329, name: 'Dean Norris', profile_path: '/dean.jpg' },
        { id: 59410, name: 'Bob Odenkirk', profile_path: '/bob.jpg' },
      ],
    },
  },
  1429: {
    id: 1429,
    name: 'Attack on Titan',
    first_air_date: '2013-04-07',
    original_language: 'ja',
    origin_country: ['JP'],
    vote_average: 8.7,
    vote_count: 6400,
    popularity: 82,
    number_of_episodes: 89,
    number_of_seasons: 4,
    status: 'Ended',
    tagline: 'Fight to survive.',
    overview: 'Humanity fights for survival behind massive walls against giant humanoid Titans.',
    poster_path: '/aot_poster.jpg',
    backdrop_path: '/aot_hero.jpg',
    genres: [
      { id: 16, name: 'Animation' },
      { id: 10759, name: 'Action & Adventure' },
      { id: 10765, name: 'Sci-Fi & Fantasy' },
    ],
    networks: [{ id: 94, name: 'MBS', logo_path: '/mbs_logo.png' }],
    production_companies: [{ id: 31058, name: 'Wit Studio', logo_path: '/wit_logo.png' }],
    content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] },
    keywords: { results: [{ name: 'titan' }, { name: 'wall' }, { name: 'anime' }] },
    created_by: [{ id: 1254672, name: 'Tetsuro Araki', profile_path: '/araki.jpg' }],
    credits: {
      crew: [{ id: 1254672, name: 'Tetsuro Araki', job: 'Director', profile_path: '/araki.jpg' }],
      cast: [
        { id: 1241628, name: 'Yuki Kaji', profile_path: '/yuki.jpg' },
        { id: 1254673, name: 'Yui Ishikawa', profile_path: '/yui.jpg' },
        { id: 1254674, name: 'Marina Inoue', profile_path: '/marina.jpg' },
        { id: 1254675, name: 'Hiroshi Kamiya', profile_path: '/hiroshi.jpg' },
      ],
    },
  },
};

const POOL_DECOYS = [
  { id: 329865, title: 'Arrival', release_date: '2016-11-10', genre_ids: [878, 18], original_language: 'en', vote_count: 17000, backdrop_path: '/arrival_hero.jpg', poster_path: '/arrival_poster.jpg' },
  { id: 264660, title: 'Ex Machina', release_date: '2015-01-21', genre_ids: [878, 18], original_language: 'en', vote_count: 13000, backdrop_path: '/exmachina_hero.jpg', poster_path: '/exmachina_poster.jpg' },
  { id: 335984, title: 'Blade Runner 2049', release_date: '2017-10-04', genre_ids: [878, 18], original_language: 'en', vote_count: 14000, backdrop_path: '/br2049_hero.jpg', poster_path: '/br2049_poster.jpg' },
  { id: 438631, title: 'Dune', release_date: '2021-09-15', genre_ids: [878, 12], original_language: 'en', vote_count: 12000, backdrop_path: '/dune_hero.jpg', poster_path: '/dune_poster.jpg' },
];

function buildTmdbMockResponse(urlStr) {
  const url = new URL(urlStr);
  const path = url.pathname.replace(/^\/api\/tmdb\//, '').replace(/^\/3\//, '');

  if (path === 'discover/movie') {
    const inceptionEntry = {
      id: 27205,
      title: 'Inception',
      release_date: '2010-07-15',
      genre_ids: [878, 28, 53],
      original_language: 'en',
      vote_count: 35000,
      backdrop_path: '/inception_hero.jpg',
      poster_path: '/inception_poster.jpg',
    };
    // Deduction (Industry=All, Format=Movie) queries vote_count.gte=1000 -> deterministic Inception target
    if (url.searchParams.get('vote_count.gte') === '1000') {
      return { results: [inceptionEntry] };
    }
    // Screening pool (hollywood600) queries vote_count.gte=1200/800 -> full 5-film pool
    return {
      results: [inceptionEntry, ...POOL_DECOYS],
    };
  }

  if (path === 'discover/tv') {
    const lang = url.searchParams.get('with_original_language');
    const genres = url.searchParams.get('with_genres') || '';
    if (lang === 'ja' || genres.includes('16')) {
      return {
        results: [
          {
            id: 1429,
            name: 'Attack on Titan',
            first_air_date: '2013-04-07',
            genre_ids: [16, 10759],
            original_language: 'ja',
            origin_country: ['JP'],
            vote_count: 6400,
            backdrop_path: '/aot_hero.jpg',
            poster_path: '/aot_poster.jpg',
          },
        ],
      };
    }
    return {
      results: [
        {
          id: 1396,
          name: 'Breaking Bad',
          first_air_date: '2008-01-20',
          genre_ids: [18, 80],
          original_language: 'en',
          origin_country: ['US'],
          vote_count: 14000,
          backdrop_path: '/bb_hero.jpg',
          poster_path: '/bb_poster.jpg',
        },
      ],
    };
  }

  if (path === 'search/multi' || path === 'search/movie' || path === 'search/tv') {
    const q = (url.searchParams.get('query') || '').toLowerCase();
    const all = [
      { id: 27205, media_type: 'movie', title: 'Inception', release_date: '2010-07-15', original_language: 'en', origin_country: ['US'], genre_ids: [878, 28], poster_path: '/inception_poster.jpg', backdrop_path: '/inception_hero.jpg', popularity: 92 },
      { id: 157336, media_type: 'movie', title: 'Interstellar', release_date: '2014-11-05', original_language: 'en', origin_country: ['US'], genre_ids: [878, 18], poster_path: '/interstellar_poster.jpg', backdrop_path: '/interstellar_hero.jpg', popularity: 95 },
      { id: 1396, media_type: 'tv', name: 'Breaking Bad', first_air_date: '2008-01-20', original_language: 'en', origin_country: ['US'], genre_ids: [18, 80], poster_path: '/bb_poster.jpg', backdrop_path: '/bb_hero.jpg', popularity: 88 },
      { id: 1429, media_type: 'tv', name: 'Attack on Titan', first_air_date: '2013-04-07', original_language: 'ja', origin_country: ['JP'], genre_ids: [16, 10759], poster_path: '/aot_poster.jpg', backdrop_path: '/aot_hero.jpg', popularity: 82 },
    ];
    const filtered = all.filter((item) => {
      if (path === 'search/movie' && item.media_type !== 'movie') return false;
      if (path === 'search/tv' && item.media_type !== 'tv') return false;
      return (item.title || item.name).toLowerCase().includes(q);
    });
    return { results: filtered };
  }

  const similarMatch = path.match(/^movie\/(\d+)\/similar$/);
  if (similarMatch) {
    return { results: POOL_DECOYS };
  }

  const movieMatch = path.match(/^movie\/(\d+)$/);
  if (movieMatch) {
    const id = Number(movieMatch[1]);
    return MOCK_MOVIES[id] || {
      ...MOCK_MOVIES[27205],
      id,
      title: POOL_DECOYS.find((d) => d.id === id)?.title || 'Inception',
    };
  }

  const tvMatch = path.match(/^tv\/(\d+)$/);
  if (tvMatch) {
    const id = Number(tvMatch[1]);
    return MOCK_TV[id] || MOCK_TV[1396];
  }

  return { results: [] };
}

export const test = base.extend({
  mockedPage: async ({ page }, use) => {
    const consoleErrors = [];
    const pageErrors = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });

    // Route all external requests deterministically; fail-closed on unexpected third-party hosts
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      const parsed = new URL(reqUrl);

      if (parsed.pathname.startsWith('/api/tmdb/') || parsed.hostname === 'api.themoviedb.org') {
        const body = buildTmdbMockResponse(reqUrl);
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(body),
        });
        return;
      }

      if (parsed.hostname === 'image.tmdb.org') {
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: pngForPath(parsed.pathname),
        });
        return;
      }

      if (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') {
        await route.fulfill({
          status: 200,
          contentType: 'text/css; charset=utf-8',
          body: '',
        });
        return;
      }

      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        await route.continue();
        return;
      }

      await route.abort('blockedbyclient');
    });

    await use(page);

    expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  },
});

export { expect };
