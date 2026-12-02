<p align="center">
  <img src="https://raw.githubusercontent.com/sagnik150699/sagnik150699/main/assets/sagnik-bhattacharya.png" alt="Sagnik Bhattacharya" width="180" height="180">
</p>

Website: [sagnikbhattacharya.com](https://sagnikbhattacharya.com)

# CivicLens - White-Label Civic Issue Reporting Software

CivicLens is civic issue reporting software (often called 311 software) for municipalities, campuses and managed communities: a branded portal where residents report problems, and a dashboard where staff handle them.

**Live demo:** [civiclens.codingliquids.com](https://civiclens.codingliquids.com)

## Features

- **Resident reporting**: category, description, address, an exact map pin and an optional photo.
- **Location**: pin the spot by hand or from the device's location, on OpenStreetMap.
- **Staff dashboard**: every report in one queue and on a map, behind a staff sign-in.
- **Workflow**: status, priority, internal notes, corrections to the address or pin, and deletion.
- **Private photos**: report photos are shown to signed-in staff only.
- **Search for Agents**: AI agents can search the site's own text at `/agent-search?q=...`.

## Tech stack

- **App:** React 19 with the Next.js App Router API, built by [vinext](https://vinext.dev) on Vite; Tailwind CSS, shadcn/ui and Leaflet.
- **Hosting and data:** Cloudflare Workers, with D1 for the reports and R2 for the photos.

## Run it locally

Needs Node.js 22 or later.

```bash
npm install
npm run dev        # http://localhost:9002
```

The staff sign-in needs private settings that are not part of this repository.

## Tests

```bash
npm test           # unit tests
npm run test:e2e   # end-to-end tests in a real browser, against a local copy with an empty database
npm run typecheck
```

## Deploy

```bash
npm run deploy     # builds and deploys the Worker to Cloudflare
```

## License

This is proprietary software, owned by Sagnik Bhattacharya. The code is public so it can be read and evaluated, but it may not be copied, reused, modified or deployed without written permission. See [LICENSE](LICENSE).

Organizations can use CivicLens in two ways: a commercial license for a branded rollout, or an outright acquisition of the product. Both are by written agreement: [get in touch](https://sagnikbhattacharya.com/contact).

## Built by

**Sagnik Bhattacharya**: [sagnikbhattacharya.com](https://sagnikbhattacharya.com)

Courses, tutorials, consulting and contact are all on the website. Also on [LinkedIn](https://linkedin.com/in/sagnik-bhattacharya-916b9463/), [Udemy](https://www.udemy.com/user/sagnik-bhattacharya-5/) and [YouTube](https://www.youtube.com/@sagnikteaches).
