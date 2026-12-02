export const BASE_URL = 'https://civiclens.codingliquids.com';

export const SITE_NAME = 'CivicLens';

/** Short id that ties signed and hashed values to this site. */
export const SITE_ID = 'civiclens';

/**
 * Public identifier of the bot-check widget. It is meant to be visible in the
 * page source; the matching secret lives only in the Worker's secret store,
 * never in this repo.
 *
 * The key is empty in the "e2e" test mode, where the bot check is off. That
 * cannot weaken production: there the server refuses every report and every
 * sign-in that does not carry a token it could verify itself.
 */
export const TURNSTILE_SITE_KEY = import.meta.env.MODE === 'e2e' ? '' : '0x4AAAAAAGcmftU_ym456WwH';

export const siteConfig = {
  name: SITE_NAME,
  shortName: SITE_NAME,
  creator: 'Sagnik Bhattacharya',
  creatorUrl: 'https://sagnikbhattacharya.com',
  tagline: 'White-label civic issue reporting software',
  description:
    'Proprietary white-label civic issue reporting software for municipalities, campuses, and managed communities. License a branded resident portal and staff dashboard, or acquire the platform outright with deployment and implementation guidance.',
  keywords: [
    'white-label 311 software',
    'white-label 311 software license',
    'civic reporting software',
    'civic reporting software licensing',
    'municipal reporting software',
    'resident issue reporting portal',
    'civic issue management software',
    'civic issue reporting',
    '311 alternative',
    'municipal issue tracker',
    'pothole reporting',
    'streetlight repair reporting',
    'community problem reporting',
    'smart city platform',
    'citizen engagement tool',
    'civic tech',
    'gov tech',
    'municipal software procurement',
    'municipal operations software',
    'local government software',
    'neighborhood reporting app',
    'public works management',
    'campus issue reporting software',
    'white-label civic platform',
    'CivicLens',
    'Sagnik Bhattacharya',
  ],
  url: BASE_URL,
  ogImage: `${BASE_URL}/og-card.svg`,
  contactUrl: 'https://sagnikbhattacharya.com/contact',
};

export function getAbsoluteUrl(path = '/') {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${BASE_URL}${normalizedPath}`;
}
