// Builds the static site into dist/. Every page in src/pages is wrapped in src/layout.html,
// and src/static is copied as is. No dependencies, so it runs anywhere Node does.
//
//   node build.mjs            build, with placeholders for missing config values
//   node build.mjs --strict   fail instead (used by `npm run deploy`)

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import config from './site.config.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const pagesDir = join(root, 'src', 'pages');
const out = join(root, 'dist');
const site = config.url.replace(/\/+$/, '');

const missing = ['owner', 'contactEmail'].filter((key) => !config[key]);
if (missing.length > 0) {
  const message = `site.config.mjs is missing ${missing.join(' and ')}.`;
  if (process.argv.includes('--strict')) {
    console.error(`${message} Fill it in before deploying.`);
    process.exit(1);
  }
  console.warn(`${message} The pages show placeholders.`);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const owner = escapeHtml(config.owner || '[Your name]');
const email = config.contactEmail
  ? `<a href="mailto:${escapeHtml(config.contactEmail)}">${escapeHtml(config.contactEmail)}</a>`
  : '<a href="mailto:">[contact email]</a>';
const getApp = config.appStoreUrl
  ? `<a class="button button-primary" href="${escapeHtml(config.appStoreUrl)}">Get Episodic for iPhone</a>`
  : '<span class="soon">Coming soon to iPhone and iPad</span>';

/** Page files start with a comment of `key: value` lines: title, description, and optionally robots and sitemap. */
function parsePage(source, file) {
  const match = /^<!--\n([\s\S]*?)\n-->\n/.exec(source.replace(/\r\n/g, '\n'));
  if (!match) throw new Error(`${file} needs a <!-- title: … --> header`);
  const meta = Object.fromEntries(
    match[1].split('\n').map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  if (!meta.title || !meta.description) throw new Error(`${file} needs a title and a description`);
  return { meta, content: source.replace(/\r\n/g, '\n').slice(match[0].length) };
}

function listPages(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listPages(join(dir, entry.name)) : entry.name.endsWith('.html') ? [join(dir, entry.name)] : [],
  );
}

/** pages/index.html is served at /, pages/privacy.html at /privacy, pages/auth/callback.html at /auth/callback. */
function routeOf(file) {
  const path = relative(pagesDir, file).split(sep).join('/').replace(/\.html$/, '');
  return path === 'index' ? '/' : `/${path}`;
}

function fill(template, values, file) {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key) => {
    if (!(key in values)) throw new Error(`${file}: unknown placeholder ${whole}`);
    return values[key];
  });
}

const layout = readFileSync(join(root, 'src', 'layout.html'), 'utf8').replace(/\r\n/g, '\n');
// Empty dist/ rather than deleting it: on Windows, `wrangler dev` keeps the folder itself open.
mkdirSync(out, { recursive: true });
for (const entry of readdirSync(out)) rmSync(join(out, entry), { recursive: true, force: true });
cpSync(join(root, 'src', 'static'), out, { recursive: true });

const sitemap = [];
for (const file of listPages(pagesDir)) {
  const { meta, content } = parsePage(readFileSync(file, 'utf8'), file);
  const route = routeOf(file);
  const canonical = `${site}${route === '/' ? '/' : route}`;
  const body = fill(content, { owner, email, getApp }, file);
  let html = fill(
    layout,
    {
      title: escapeHtml(meta.title),
      description: escapeHtml(meta.description),
      canonical,
      robots: meta.robots ? `<meta name="robots" content="${escapeHtml(meta.robots)}">\n` : '',
      content: body,
      owner,
      year: String(new Date().getFullYear()),
    },
    'src/layout.html',
  );
  // Mark the current page in the header and footer navigation.
  if (route !== '/') html = html.replaceAll(`href="${route}"`, `href="${route}" aria-current="page"`);

  const target = join(out, relative(pagesDir, file));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html);
  if (meta.sitemap !== 'no') sitemap.push(canonical);
}

writeFileSync(
  join(out, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemap
    .sort()
    .map((url) => `  <url><loc>${url}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
);
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nDisallow: /auth/\nDisallow: /oauth/\n\nSitemap: ${site}/sitemap.xml\n`);

console.log(`Built ${sitemap.length} indexed pages into ${relative(process.cwd(), out) || '.'}`);
