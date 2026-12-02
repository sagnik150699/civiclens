import { BASE_URL, SITE_NAME, siteConfig } from '@/lib/site';

/**
 * The site's published text in one place: the FAQ and privacy pages render it,
 * and the same text feeds the Markdown versions of the pages, llms.txt and the
 * site's own search for AI agents.
 */

export type DiscoverySection = {
  title: string;
  paragraphs: string[];
  bullets?: string[];
};

export type DiscoveryPage = {
  path: string;
  title: string;
  description: string;
  intro: string[];
  sections: DiscoverySection[];
};

export function absoluteUrl(path: string): string {
  return `${BASE_URL}${path === '/' ? '' : path}` || BASE_URL;
}

export const faqItems: { question: string; answer: string }[] = [
  {
    question: 'Who is CivicLens for?',
    answer:
      'CivicLens is built for municipalities, campuses, and managed communities that need a branded civic issue reporting portal paired with a staff-facing operations dashboard.',
  },
  {
    question: 'What does the resident reporting workflow include?',
    answer:
      'Residents can choose an issue category, add a description, place an exact map pin, include an address, and upload a photo so staff receive clearer context from the start.',
  },
  {
    question: 'How is CivicLens delivered to buyers?',
    answer:
      'Buyers can license CivicLens as a white-label deployment with their branding, domain, and rollout requirements. Deployment, hosting expectations, and implementation planning are handled as part of the commercial conversation.',
  },
  {
    question: 'Can organizations license CivicLens or buy it outright?',
    answer:
      'Yes. CivicLens is proprietary software owned by Sagnik Bhattacharya and is available only through a written commercial license or a separate outright acquisition agreement.',
  },
  {
    question: 'What happens after requesting pricing?',
    answer:
      'The next step is a conversation about organization size, deployment model, branding needs, implementation scope, and whether licensing or outright acquisition is the right fit.',
  },
];

export const homeKnowledgeSections: DiscoverySection[] = [
  {
    title: 'What CivicLens is',
    paragraphs: [
      'CivicLens is white-label civic issue reporting software, often called 311 software. It gives municipalities, campuses, and managed communities a branded reporting portal for residents and a dashboard for the staff who handle the reports.',
      siteConfig.description,
    ],
  },
  {
    title: 'Resident reporting',
    paragraphs: [
      'A resident picks a category, describes the problem, gives an address, places an exact pin on the map, and can add one photo. The report reaches staff with that context in one piece.',
    ],
    bullets: [
      'Categories: pothole, streetlight out, trash overflow, graffiti, abandoned vehicle, fallen tree, broken sidewalk, damaged sign, water leak.',
      'Location: an address, plus an optional map pin set by hand or from the device location.',
      'Evidence: one optional photo (JPEG, PNG or WebP, up to 5 MB).',
    ],
  },
  {
    title: 'Staff dashboard',
    paragraphs: [
      'Signed-in staff see every report in one queue and on a map. They set a status (Submitted, Acknowledged, In Progress, Resolved) and a priority (Low, Medium, High), write an internal note, correct the address or map pin, and delete reports that should not be kept.',
    ],
  },
  {
    title: 'Licensing and acquisition',
    paragraphs: [
      'CivicLens is proprietary software owned by Sagnik Bhattacharya. It is not open source. Organizations can use it in two ways only: a written commercial license for a branded rollout, or an outright acquisition of the product under a separate written agreement.',
      `Pricing and terms are discussed directly: ${siteConfig.contactUrl}`,
    ],
  },
  {
    title: 'The public demo',
    paragraphs: [
      'The home page carries a working demo of the resident reporting form. Reports sent through it are stored and shown to CivicLens staff in the demo dashboard. It is a demonstration: it does not reach any city, campus or emergency service.',
    ],
  },
];

export const privacyPage: DiscoveryPage = {
  path: '/privacy',
  title: 'Privacy',
  description: `What the ${SITE_NAME} demo site stores, why, and for how long.`,
  intro: [
    'This site is a product demo. It has no visitor accounts, no advertising and no analytics. The points below say what is stored when you use the demo report form.',
  ],
  sections: [
    {
      title: 'What a demo report stores',
      paragraphs: [
        'When you send the demo report form, the site stores what you entered: the category, the description, the address, the map position if you set one, the photo if you added one, and the time. Only signed-in CivicLens staff can see reports and photos.',
        'Please do not put personal details into a demo report. A report stays until staff delete it. To have one removed, use the contact page below.',
      ],
    },
    {
      title: 'Limits and the bot check',
      paragraphs: [
        'To keep the demo usable, the site counts how many reports and sign-in attempts come from one network connection. It does not store your internet address for this: it stores a scrambled value made from it (for an IPv6 address, from its network part) that cannot be turned back into the address. These counts are deleted within two days.',
        'Before a report is sent or a staff sign-in is tried, Cloudflare Turnstile checks that the request comes from a person. Cloudflare receives technical details of your browser and connection for that check.',
      ],
    },
    {
      title: 'Maps and location',
      paragraphs: [
        'The map pictures come from OpenStreetMap. If you press "Use my location", your browser asks you first, and then sends that position to OpenStreetMap to look up the address. Your position is not sent anywhere until you press the button or send the form.',
      ],
    },
    {
      title: 'Cookies',
      paragraphs: [
        'Visitors get no cookies from this site. Staff who sign in get one session cookie that keeps them signed in for up to twelve hours. The bot check may keep its own short-lived data in your browser.',
      ],
    },
    {
      title: 'Where it runs and who to contact',
      paragraphs: [
        `The site and its data are hosted on Cloudflare. It is run by ${siteConfig.creator}. Questions and removal requests: ${siteConfig.contactUrl}`,
      ],
    },
  ],
};

export const discoveryPages = { privacy: privacyPage } as const;

export type DiscoveryPageKey = keyof typeof discoveryPages;

export const primaryDiscoveryLinks: { title: string; path: string; description: string }[] = [
  {
    title: SITE_NAME,
    path: '/',
    description: 'What the product is, the resident and staff workflows, the licensing FAQ and the demo form.',
  },
  {
    title: privacyPage.title,
    path: privacyPage.path,
    description: privacyPage.description,
  },
];

function sectionMarkdown(section: DiscoverySection): string {
  const parts = [`## ${section.title}`, '', section.paragraphs.join('\n\n')];
  if (section.bullets?.length) {
    parts.push('', section.bullets.map((bullet) => `- ${bullet}`).join('\n'));
  }
  return parts.join('\n');
}

function faqMarkdown(): string {
  return ['## Licensing FAQ', '', ...faqItems.flatMap((item) => [`### ${item.question}`, '', item.answer, ''])]
    .join('\n')
    .trimEnd();
}

export function buildHomeMarkdown(): string {
  return [
    `# ${SITE_NAME}: ${siteConfig.tagline}`,
    '',
    ...homeKnowledgeSections.flatMap((section) => [sectionMarkdown(section), '']),
    faqMarkdown(),
    '',
    '## Pages',
    '',
    primaryDiscoveryLinks
      .map((link) => `- [${link.title}](${absoluteUrl(link.path)}): ${link.description}`)
      .join('\n'),
    '',
  ].join('\n');
}

export function buildDiscoveryMarkdown(pageKey: DiscoveryPageKey): string {
  const page = discoveryPages[pageKey];
  return [
    `# ${page.title}`,
    '',
    page.intro.join('\n\n'),
    '',
    ...page.sections.flatMap((section) => [sectionMarkdown(section), '']),
  ].join('\n');
}

export function buildLlmsTxt(): string {
  return [
    `# ${SITE_NAME}`,
    '',
    `> ${siteConfig.description}`,
    '',
    `${SITE_NAME} is proprietary software owned by ${siteConfig.creator}. It is offered by written commercial license or outright acquisition only. Contact: ${siteConfig.contactUrl}`,
    '',
    '## Pages',
    '',
    ...primaryDiscoveryLinks.map(
      (link) => `- [${link.title}](${absoluteUrl(link.path)}): ${link.description}`
    ),
    '',
    '## Markdown versions',
    '',
    `- [Home as Markdown](${BASE_URL}/index.md)`,
    `- [Privacy as Markdown](${BASE_URL}/privacy.md)`,
    '',
    '## Search',
    '',
    `- [Search this site](${BASE_URL}/agent-search): \`GET ${BASE_URL}/agent-search?q=<question>\` returns the best-matching passages as Markdown.`,
    '',
  ].join('\n');
}
