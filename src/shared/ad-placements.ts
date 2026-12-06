// Where an ad can run, and the size it must be.
// A placement with verified: true carries a size read from the vendor's own page.
// That entry also names the page it came from.
// A placement with verified: false carries no size at all, so a plan never quotes an unchecked number.

export interface AdPlacement {
  platform: string;
  placement: string;
  width: number | null;
  height: number | null;
  ratio: string | null;
  maxFileMb: number | null;
  verified: boolean;
  source: string | null;
}

const gdn = 'https://support.google.com/google-ads/answer/1722096';
const linkedin = 'https://www.linkedin.com/help/lms/answer/a426534';

export const adPlacements: readonly AdPlacement[] = [
  // Google Display Network, uploaded image ads: GIF, JPG or PNG, 150 KB maximum.
  {
    platform: 'Google Display Network',
    placement: 'inline rectangle',
    width: 300,
    height: 250,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'large rectangle',
    width: 336,
    height: 280,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'leaderboard',
    width: 728,
    height: 90,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'large leaderboard',
    width: 970,
    height: 90,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'billboard',
    width: 970,
    height: 250,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'half-page ad',
    width: 300,
    height: 600,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'skyscraper',
    width: 120,
    height: 600,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'wide skyscraper',
    width: 160,
    height: 600,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'mobile banner',
    width: 320,
    height: 50,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  {
    platform: 'Google Display Network',
    placement: 'large mobile banner',
    width: 320,
    height: 100,
    ratio: null,
    maxFileMb: 0.15,
    verified: true,
    source: gdn,
  },
  // LinkedIn single image ads: 5 MB maximum, 1.91:1 recommended.
  {
    platform: 'LinkedIn',
    placement: 'single image, landscape',
    width: 1200,
    height: 628,
    ratio: '1.91:1',
    maxFileMb: 5,
    verified: true,
    source: linkedin,
  },
  {
    platform: 'LinkedIn',
    placement: 'single image, square',
    width: 1200,
    height: 1200,
    ratio: '1:1',
    maxFileMb: 5,
    verified: true,
    source: linkedin,
  },
  // Listed but unmeasured: the vendor page could not be read, so no size is claimed.
  {
    platform: 'Meta',
    placement: 'feed, stories, reels',
    width: null,
    height: null,
    ratio: null,
    maxFileMb: null,
    verified: false,
    source: null,
  },
  {
    platform: 'TikTok',
    placement: 'in-feed video',
    width: null,
    height: null,
    ratio: null,
    maxFileMb: null,
    verified: false,
    source: null,
  },
  {
    platform: 'X',
    placement: 'image and video',
    width: null,
    height: null,
    ratio: null,
    maxFileMb: null,
    verified: false,
    source: null,
  },
];

export function verifiedPlacements(platform?: string): AdPlacement[] {
  return adPlacements.filter(
    (entry) => entry.verified && (!platform || entry.platform === platform),
  );
}

export function unverifiedPlatforms(): string[] {
  return [...new Set(adPlacements.filter((entry) => !entry.verified).map((e) => e.platform))];
}
