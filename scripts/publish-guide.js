#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const DISCLOSURE = "As an Amazon Associate I earn from qualifying purchases.";
const WEEKLY_MARKER = "<!-- weekly-guides -->";
const RESERVED_SLUG = "example-do-not-publish";
const SITE_ORIGIN = "https://beautyminutes.digitalcherries.com";
const CATEGORIES = new Set(["skin", "color", "hair"]);
const IMAGE_SUFFIXES = ["media-amazon.com", "ssl-images-amazon.com", "images-amazon.com", "amazon-adsystem.com"];
const LINK_HOSTS = new Set(["www.amazon.com", "amazon.com", "smile.amazon.com"]);

function usage() {
  return "Usage: node scripts/publish-guide.js [--dry-run] [--root DIR] data/your-guide.json";
}

function parseArgs(argv) {
  const args = { dryRun: false, root: null, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--root") {
      const value = argv[i + 1];
      if (!value) throw new Error("--root needs a directory.");
      args.root = value;
      i += 1;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option ${arg}.\n${usage()}`);
    } else if (!args.file) {
      args.file = arg;
    } else {
      throw new Error(`Only one data file is accepted.\n${usage()}`);
    }
  }
  if (!args.file) throw new Error(usage());
  return args;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hostIs(hostname, suffix) {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return host === suffix || host.endsWith(`.${suffix}`);
}

function hostnameAllowed(hostname, kind) {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  if (kind === "link") return LINK_HOSTS.has(host);
  return IMAGE_SUFFIXES.some((suffix) => hostIs(host, suffix));
}

function parseUrl(value, label) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error(`${label} is empty.`);
  if (/^(javascript|data|file|vbscript):/i.test(raw)) {
    throw new Error(`${label} uses a forbidden URL.`);
  }
  const normalized = raw.startsWith("//") ? `https:${raw}` : raw;
  let url;
  try {
    url = new URL(normalized);
  } catch (error) {
    throw new Error(`${label} must be an Amazon URL. Local image files are not accepted (${raw}).`);
  }
  if (url.protocol !== "https:") throw new Error(`${label} must use https.`);
  if (url.username || url.password) throw new Error(`${label} must not include credentials.`);
  if (url.port && url.port !== "443") throw new Error(`${label} must not include a custom port.`);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname.includes(":")) {
    throw new Error(`${label} must use an Amazon hostname.`);
  }
  return url;
}

function assertTag(tag, label) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,40}$/.test(tag)) {
    throw new Error(`${label} must look like an Associates tag, for example YOURTAG-20.`);
  }
}

function loadSiteTag(root) {
  const source = fs.readFileSync(path.join(root, "js", "site.js"), "utf8");
  const active = source.match(/^const ASSOCIATE_TAG = "([^"]*)";/m);
  const placeholder = source.match(/^const ASSOCIATE_TAG_PLACEHOLDER = "([^"]*)";/m);
  if (!active) throw new Error('js/site.js must contain a line like: const ASSOCIATE_TAG = "";');
  if (!placeholder) {
    throw new Error('js/site.js must contain a line like: const ASSOCIATE_TAG_PLACEHOLDER = "YOURTAG-20";');
  }
  assertTag(placeholder[1], "ASSOCIATE_TAG_PLACEHOLDER");
  if (active[1]) assertTag(active[1], "ASSOCIATE_TAG");
  if (active[1]) return { tag: active[1], placeholder: false, placeholderToken: placeholder[1] };
  return { tag: placeholder[1], placeholder: true, placeholderToken: placeholder[1] };
}

function needPlainText(value, label, { min, max }) {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length < min) throw new Error(`${label} is too short. Write an original sentence.`);
  if (text.length > max) throw new Error(`${label} is too long.`);
  if (/[<>]/.test(text)) throw new Error(`${label} must be plain text, not HTML.`);
  if (/https?:\/\//i.test(text) || text.includes("www.")) {
    throw new Error(`${label} must be original text and cannot include a URL.`);
  }
  if (text.includes("{{")) throw new Error(`${label} cannot include template markers.`);
  return text;
}

function needProse(value, label, { min, max }) {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const raw = value.replace(/\r\n/g, "\n").trim();
  needPlainText(raw, label, { min, max });
  return raw;
}

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("date must be YYYY-MM-DD.");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("date is not a real calendar day.");
  }
  const display = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
  return { iso: value, display };
}

function slugify(title) {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error("Could not make a slug from the title. Set slug yourself.");
  }
  return slug;
}

function normalizeSlug(input, title) {
  const slug = input ? String(input).trim().toLowerCase() : slugify(title);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error("slug must be lowercase letters, numbers, and hyphens.");
  }
  if (slug === "_template" || slug === "template") {
    throw new Error(`Refusing to publish the reserved slug "${slug}".`);
  }
  return slug;
}

function assertProductPath(url) {
  const pathname = url.pathname;
  if (pathname.includes("/dp/") || pathname.includes("/gp/product/") || pathname.includes("/gp/aw/d/")) return;
  throw new Error("Amazon link must be a product URL (/dp/ or /gp/product/), not a short link or the homepage.");
}

function withAssociateTag(raw, tag) {
  const url = parseUrl(raw, "Amazon link");
  if (!hostnameAllowed(url.hostname, "link")) {
    throw new Error(`Product link must be an https://www.amazon.com/ URL. Got ${url.hostname}.`);
  }
  assertProductPath(url);
  url.hostname = "www.amazon.com";
  url.protocol = "https:";
  const bare = new URL(url.toString());
  bare.searchParams.delete("tag");
  url.searchParams.set("tag", tag);
  return { href: url.toString(), bareUrl: bare.toString() };
}

function normalizeImageUrl(raw, tag) {
  const url = parseUrl(raw, "Image URL");
  if (!hostnameAllowed(url.hostname, "image")) {
    throw new Error(
      `Image host ${url.hostname} is not Amazon. Use a SiteStripe embed or a Product Advertising API image URL. Local image files are not accepted.`
    );
  }
  if (url.searchParams.has("tag")) url.searchParams.set("tag", tag);
  if (url.searchParams.has("tracking_id")) url.searchParams.set("tracking_id", tag);
  return url.toString();
}

function rewriteTagParams(html, tag) {
  const encoded = encodeURIComponent(tag);
  return html.replace(/([?&](?:amp;)?(?:tag|tracking_id|t)=)[^&"'#<\s]*/gi, `$1${encoded}`);
}

function sanitizeEmbed(html, tag) {
  const trimmed = String(html || "").trim();
  if (!trimmed) throw new Error("Image embed is empty.");
  if (trimmed.length > 4000) throw new Error("Image embed is too long to be a SiteStripe snippet.");
  if (/<!--|<!\[CDATA\[|<\s*script\b|javascript:|data:|vbscript:|\bon[a-z]+\s*=/i.test(trimmed)) {
    throw new Error("Image embed must be a SiteStripe snippet, with no scripts or event handlers.");
  }
  const tags = [...trimmed.matchAll(/<\/?\s*([a-zA-Z][\w:-]*)\b/g)].map((match) => match[1].toLowerCase());
  if (tags.length === 0) throw new Error("Image embed must include an Amazon image tag.");
  for (const name of tags) {
    if (!["a", "img", "iframe"].includes(name)) {
      throw new Error(`Image embed uses <${name}>, which is not allowed. Paste a SiteStripe embed instead.`);
    }
  }
  const urls = [...trimmed.matchAll(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)];
  if (urls.length === 0) throw new Error("Image embed has no src or href.");
  let hasImage = false;
  for (const match of urls) {
    const raw = match[1] || match[2];
    const kind = /^\s*href/i.test(match[0]) ? "link" : "image";
    const url = parseUrl(raw, "Image embed URL");
    if (!hostnameAllowed(url.hostname, kind)) {
      throw new Error(
        `Image embed host ${url.hostname} is not Amazon. Use SiteStripe or a Product Advertising API image URL. Local image files are not accepted.`
      );
    }
    if (kind === "image") hasImage = true;
  }
  if (!hasImage) throw new Error("Image embed needs an Amazon-hosted image src (SiteStripe or Product Advertising API).");

  let rewritten = trimmed.replace(/\bhref\s*=\s*(["'])(.*?)\1/gi, (full, quote, raw) => {
    const url = parseUrl(raw, "Image embed link");
    if (!hostnameAllowed(url.hostname, "link")) {
      throw new Error(`Image embed link host ${url.hostname} is not Amazon.`);
    }
    url.hostname = "www.amazon.com";
    url.protocol = "https:";
    url.searchParams.set("tag", tag);
    return `href=${quote}${escapeHtml(url.toString())}${quote}`;
  });
  rewritten = rewriteTagParams(rewritten, tag);
  rewritten = rewritten.replace(/<a\b([^>]*)>/gi, (full, attrs) => {
    let next = attrs;
    if (!/\btarget\s*=/i.test(next)) next += ' target="_blank"';
    if (!/\brel\s*=/i.test(next)) next += ' rel="nofollow sponsored noopener noreferrer"';
    return `<a${next}>`;
  });
  return rewritten;
}

function classifyImage(product, index) {
  const label = `products[${index}].image`;
  const imageEmbed = typeof product.imageEmbed === "string" ? product.imageEmbed.trim() : "";
  const imageUrl = typeof product.imageUrl === "string" ? product.imageUrl.trim() : "";
  const image = typeof product.image === "string" ? product.image.trim() : "";
  if ((imageEmbed || imageUrl) && image) {
    throw new Error(`${label} should be the embed or URL. Leave out imageEmbed and imageUrl when image is set.`);
  }
  if (imageEmbed && imageUrl) {
    throw new Error(`products[${index}] should include either imageEmbed or imageUrl.`);
  }
  if (image) {
    if (image.includes("<")) return { embed: image, imageUrl: "", placeholder: false };
    return { embed: "", imageUrl: image, placeholder: false };
  }
  if (imageEmbed) return { embed: imageEmbed, imageUrl: "", placeholder: false };
  if (imageUrl) return { embed: "", imageUrl, placeholder: false };
  return { embed: "", imageUrl: "", placeholder: true };
}

function introHtml(raw) {
  const parts = raw
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("intro is empty.");
  return parts.map((part) => `<p>${escapeHtml(part)}</p>`).join("\n        ");
}

function productImageHtml(product) {
  if (product.placeholder) {
    return `<div class="product-image product-placeholder" role="img" aria-label="Product photo coming soon"><span>Photo coming soon</span></div>`;
  }
  if (product.embedHtml) {
    let inner = product.embedHtml;
    if (!/<a\b/i.test(inner) && !/<iframe\b/i.test(inner)) {
      inner = `<a data-amazon-href="${escapeHtml(product.bareUrl)}" href="${escapeHtml(product.href)}" target="_blank" rel="nofollow sponsored noopener noreferrer">${inner}</a>`;
    }
    return `<div class="product-image" data-amazon-embed>${inner}</div>`;
  }
  return `<div class="product-image"><a data-amazon-href="${escapeHtml(product.bareUrl)}" href="${escapeHtml(product.href)}" target="_blank" rel="nofollow sponsored noopener noreferrer"><img src="${escapeHtml(product.imageSrc)}" alt="${escapeHtml(product.name)}"></a></div>`;
}

function productsHtml(products) {
  return products
    .map((product) => {
      return `        <article class="product">
          ${productImageHtml(product)}
          <div>
            <h3>${escapeHtml(product.name)}</h3>
            <p>${escapeHtml(product.description)}</p>
            <a class="button" data-amazon-href="${escapeHtml(product.bareUrl)}" href="${escapeHtml(product.href)}" target="_blank" rel="nofollow sponsored noopener noreferrer">See it on Amazon</a>
          </div>
        </article>`;
    })
    .join("\n");
}

function picksHtml(products) {
  return products
    .map((product) => {
      return `        <a class="pick" data-amazon-href="${escapeHtml(product.bareUrl)}" href="${escapeHtml(product.href)}" target="_blank" rel="nofollow sponsored noopener noreferrer">
          <span>Amazon</span>
          <strong>${escapeHtml(product.name)}</strong>
          <em>See it on Amazon</em>
        </a>`;
    })
    .join("\n");
}

function normalizeGuide(data, tag) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Guide data must be a JSON object.");
  }
  const title = needPlainText(data.title, "title", { min: 8, max: 120 });
  const summary = needPlainText(data.summary || data.standfirst, "summary", { min: 20, max: 180 });
  const intro = needProse(data.intro, "intro", { min: 80, max: 4000 });
  const date = parseDate(data.date);
  if (typeof data.category !== "string" || !CATEGORIES.has(data.category)) {
    throw new Error("category must be skin, color, or hair.");
  }
  const minutes = data.minutes
    ? needPlainText(data.minutes, "minutes", { min: 1, max: 12 })
    : "Weekly";
  const kicker = data.kicker
    ? needPlainText(data.kicker, "kicker", { min: 3, max: 60 })
    : "Weekly guide";
  const slug = normalizeSlug(data.slug, title);
  if (!Array.isArray(data.products) || data.products.length === 0) {
    throw new Error("products must be a list with at least one product.");
  }
  if (data.products.length > 8) {
    throw new Error("A weekly guide can include up to 8 products.");
  }

  const products = data.products.map((product, index) => {
    if (!product || typeof product !== "object") throw new Error(`products[${index}] must be an object.`);
    const name = needPlainText(product.name, `products[${index}].name`, { min: 2, max: 140 });
    const description = needPlainText(product.description, `products[${index}].description`, { min: 40, max: 600 });
    if (description.toLowerCase() === name.toLowerCase()) {
      throw new Error(`products[${index}].description must be original text, not a repeat of the product name.`);
    }
    const links = withAssociateTag(product.link, tag);
    const image = classifyImage(product, index);
    const normalized = {
      name,
      description,
      href: links.href,
      bareUrl: links.bareUrl,
      embedHtml: "",
      imageSrc: "",
      placeholder: false,
    };
    if (image.placeholder) normalized.placeholder = true;
    else if (image.embed) normalized.embedHtml = sanitizeEmbed(image.embed, tag);
    else normalized.imageSrc = normalizeImageUrl(image.imageUrl, tag);
    return normalized;
  });

  return { title, summary, intro, date, category: data.category, minutes, kicker, slug, products };
}

function renderGuide(template, guide, tagInfo) {
  if (!template.includes(DISCLOSURE)) {
    throw new Error("guides/_template.html is missing the Amazon Associates disclosure sentence.");
  }
  const tagNote = tagInfo.placeholder
    ? `<!-- Associates tracking tag: ${tagInfo.tag} (placeholder until ASSOCIATE_TAG is set in js/site.js) -->`
    : "";
  const replacements = {
    "{{TITLE}}": escapeHtml(guide.title),
    "{{META_DESCRIPTION}}": escapeHtml(guide.summary),
    "{{TAG_NOTE}}": tagNote,
    "{{KICKER}}": escapeHtml(guide.kicker),
    "{{H1}}": escapeHtml(guide.title),
    "{{STANDFIRST}}": escapeHtml(guide.summary),
    "{{DATE_DISPLAY}}": escapeHtml(guide.date.display),
    "{{INTRO}}": introHtml(guide.intro),
    "{{PRODUCTS}}": productsHtml(guide.products),
    "{{PICKS}}": picksHtml(guide.products),
  };
  let html = template;
  for (const [token, value] of Object.entries(replacements)) {
    if (!html.includes(token)) throw new Error(`guides/_template.html is missing ${token}.`);
    html = html.split(token).join(value);
  }
  const leftover = html.match(/\{\{[A-Z0-9_]+\}\}/);
  if (leftover) throw new Error(`guides/_template.html still has ${leftover[0]}.`);
  if (!html.includes(DISCLOSURE)) throw new Error("Generated guide is missing the Amazon Associates disclosure.");
  assertRenderedImages(html);
  return html;
}

function assertRenderedImages(html) {
  const blocks = [...html.matchAll(/<(?:div|a)\b[^>]*class="[^"]*product-image[^"]*"[^>]*>[\s\S]*?<\/(?:div|a)>/gi)].map((match) => match[0]);
  const embeds = [...html.matchAll(/<[^>]*data-amazon-embed[^>]*>[\s\S]*?<\/div>/gi)].map((match) => match[0]);
  const regions = [...blocks, ...embeds];
  const tags = regions.flatMap((region) => [...region.matchAll(/<(img|iframe)\b[^>]*>/gi)].map((match) => match[0]));
  const placeholders = (html.match(/product-placeholder/g) || []).length;
  if (tags.length === 0 && placeholders === 0) throw new Error("Generated guide has no product image.");
  for (const tag of tags) {
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!srcMatch) throw new Error("A product image is missing src.");
    const src = srcMatch[1] || srcMatch[2];
    const url = parseUrl(src, "Rendered image");
    if (!hostnameAllowed(url.hostname, "image")) {
      throw new Error(`Refusing to publish a non-Amazon image: ${url.hostname}.`);
    }
  }
}

function catalogRow(guide) {
  return `
      <a class="row" data-category="${guide.category}" href="guides/${guide.slug}.html">
        <span class="minutes">${escapeHtml(guide.minutes)}</span>
        <span><strong>${escapeHtml(guide.title)}</strong><em>${escapeHtml(guide.summary)}</em></span>
        <span class="go">Read</span>
      </a>`;
}

function insertWeekly(source, marker, insertion, label) {
  if (!source.includes(marker)) {
    throw new Error(`${label} is missing ${marker}.`);
  }
  const markerAt = source.indexOf(marker);
  if (source.indexOf(marker, markerAt + marker.length) !== -1) {
    throw new Error(`${label} has more than one ${marker} marker.`);
  }
  return source.replace(marker, marker + insertion);
}

function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

function publishGuide({ root, dataPath, dryRun }) {
  const absoluteRoot = path.resolve(root);
  const absoluteData = path.resolve(dataPath);
  const rawText = fs.readFileSync(absoluteData, "utf8").replace(/^\uFEFF/, "");
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`Could not parse ${absoluteData}: ${error.message}`);
  }

  const example = data.example === true;
  if (example && !dryRun) {
    throw new Error(
      `Refusing to publish ${path.basename(absoluteData)} because "example" is true.\nThis file is sample product data, not a guide. Copy it, set "example" to false, and replace the products.\nNo files were written.`
    );
  }

  const tagInfo = loadSiteTag(absoluteRoot);
  const guide = normalizeGuide(data, tagInfo.tag);
  if (!dryRun && guide.slug === RESERVED_SLUG) {
    throw new Error(
      `Refusing to publish the example slug "${RESERVED_SLUG}".\nChoose a real slug. No files were written.`
    );
  }

  const templatePath = path.join(absoluteRoot, "guides", "_template.html");
  const template = fs.readFileSync(templatePath, "utf8");
  const html = renderGuide(template, guide, tagInfo);
  const guidePath = path.join(absoluteRoot, "guides", `${guide.slug}.html`);
  const indexPath = path.join(absoluteRoot, "guides.html");
  const homePath = path.join(absoluteRoot, "index.html");
  const sitemapPath = path.join(absoluteRoot, "sitemap.xml");
  const loc = `${SITE_ORIGIN}/guides/${guide.slug}.html`;
  const index = fs.readFileSync(indexPath, "utf8");
  const sitemap = fs.readFileSync(sitemapPath, "utf8");
  const home = fs.existsSync(homePath) ? fs.readFileSync(homePath, "utf8") : "";
  const href = `guides/${guide.slug}.html`;

  if (
    fs.existsSync(guidePath) ||
    index.includes(`href="${href}"`) ||
    sitemap.includes(loc) ||
    home.includes(`href="${href}"`)
  ) {
    throw new Error(`${href} is already on the site. Pick a new slug.`);
  }

  const nextIndex = insertWeekly(index, WEEKLY_MARKER, catalogRow(guide), "guides.html");
  const nextSitemap = insertWeekly(sitemap, WEEKLY_MARKER, `\n  <url><loc>${loc}</loc></url>`, "sitemap.xml");
  let nextHome = "";
  if (home.includes(WEEKLY_MARKER)) {
    nextHome = insertWeekly(home, WEEKLY_MARKER, catalogRow(guide), "index.html").replace(
      /All (\d+) guides/,
      (_, count) => `All ${Number(count) + 1} guides`
    );
  }
  const files = [
    { file: guidePath, content: html, previous: null },
    { file: indexPath, content: nextIndex, previous: index },
    { file: sitemapPath, content: nextSitemap, previous: sitemap },
  ];
  if (nextHome) files.push({ file: homePath, content: nextHome, previous: home });

  const verb = dryRun ? "Would publish" : "Published";
  const lines = [
    dryRun ? "Dry run. No files written." : "",
    `${verb} guides/${guide.slug}.html`,
    dryRun ? "Would add it to the top of guides.html" : "Added it to the top of guides.html",
    nextHome ? (dryRun ? "Would add it to the top of the home page list" : "Added it to the top of the home page list") : "",
    dryRun ? `Would add ${loc} to sitemap.xml` : `Added ${loc} to sitemap.xml`,
    `Associate tag: ${tagInfo.tag}${tagInfo.placeholder ? " (placeholder)" : ""}`,
    example ? "Example data was only validated. It is not a guide on the site." : "",
  ].filter(Boolean);

  if (!dryRun) {
    const done = [];
    try {
      for (const item of files) {
        writeAtomic(item.file, item.content);
        done.push(item);
      }
    } catch (error) {
      for (const item of done.reverse()) {
        if (item.previous === null) fs.rmSync(item.file, { force: true });
        else writeAtomic(item.file, item.previous);
      }
      throw error;
    }
  }

  return {
    html,
    slug: guide.slug,
    loc,
    tag: tagInfo.tag,
    placeholder: tagInfo.placeholder,
    example,
    dryRun: Boolean(dryRun),
    message: lines.join("\n"),
  };
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const root = path.resolve(args.root || path.join(__dirname, ".."));
    const result = publishGuide({ root, dataPath: args.file, dryRun: args.dryRun });
    process.stdout.write(`${result.message}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = {
  DISCLOSURE,
  RESERVED_SLUG,
  SITE_ORIGIN,
  parseArgs,
  publishGuide,
};
