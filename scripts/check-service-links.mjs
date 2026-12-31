#!/usr/bin/env node
/**
 * Checks every link of the service grids: the vendor documentation (`url`) and the page in
 * Floci's docs (`docs`), including the section a `docs` entry names. Prints each link that
 * does not answer 200 and exits 1 if there is one.
 *
 *   npm run check:links            # all clouds
 *   npm run check:links -- gcp     # one cloud: aws, azure, gcp or oci
 *
 * Needs Node 22.18 or later, which runs the TypeScript data files directly.
 */
import { register } from 'node:module';

// The data files import each other without the .ts extension, as Vite allows.
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try {
      return await next(specifier, context);
    } catch (e) {
      if (specifier.startsWith('.') && !/\\.[a-z]+$/.test(specifier)) {
        return next(specifier + '.ts', context);
      }
      throw e;
    }
  }
`));

const { AWS_SERVICES, AZURE_SERVICES, GCP_SERVICES, OCI_SERVICES } = await import('../src/data/cloud-services.ts');
const { serviceDocsHref } = await import('../src/data/services.ts');

const SITE = 'https://floci.io';
const LISTS = { aws: AWS_SERVICES, azure: AZURE_SERVICES, gcp: GCP_SERVICES, oci: OCI_SERVICES };
const only = process.argv[2];
if (only && !(only in LISTS)) {
  console.error(`Unknown cloud '${only}'. Use one of: ${Object.keys(LISTS).join(', ')}.`);
  process.exit(2);
}

const checks = [];
for (const [cloud, list] of Object.entries(LISTS)) {
  if (only && cloud !== only) continue;
  for (const s of list) {
    checks.push({ cloud, name: s.name, kind: 'vendor', url: s.url });
    if (s.docs) {
      checks.push({ cloud, name: s.name, kind: 'docs', url: SITE + serviceDocsHref(cloud, s.docs) });
    }
  }
}

const pages = new Map();
function fetchPage(url) {
  if (!pages.has(url)) {
    pages.set(url, fetch(url, { headers: { 'user-agent': 'floci-website-link-check' }, redirect: 'follow' })
      .then(async (r) => ({ status: r.status, body: r.ok ? await r.text() : '' }))
      .catch((e) => ({ status: `error: ${e.cause?.code ?? e.message}`, body: '' })));
  }
  return pages.get(url);
}

async function check(c) {
  const [page, section] = c.url.split('#');
  const { status, body } = await fetchPage(page);
  if (status !== 200) return `${status}`;
  if (section && !body.includes(`id="${section}"`)) return `200, but no section #${section}`;
  return null;
}

const failures = [];
const queue = [...checks];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let c = queue.shift(); c; c = queue.shift()) {
    const problem = await check(c);
    if (problem) failures.push({ ...c, problem });
  }
}));

for (const f of failures) {
  console.log(`${f.cloud}\t${f.name}\t${f.kind}\t${f.url}\t${f.problem}`);
}
console.log(`${checks.length - failures.length} of ${checks.length} links answer 200.`);
process.exit(failures.length ? 1 : 0);
