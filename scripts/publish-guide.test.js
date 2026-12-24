"use strict";

const assert = require("assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { DISCLOSURE, RESERVED_SLUG, SITE_ORIGIN, publishGuide } = require("./publish-guide");

const repo = path.resolve(__dirname, "..");
const script = path.join(repo, "scripts", "publish-guide.js");
const examplePath = path.join(repo, "data", "example-weekly-guide.json");

function copySite(dir) {
  fs.mkdirSync(path.join(dir, "guides"), { recursive: true });
  fs.mkdirSync(path.join(dir, "js"), { recursive: true });
  fs.copyFileSync(path.join(repo, "guides", "_template.html"), path.join(dir, "guides", "_template.html"));
  fs.copyFileSync(path.join(repo, "guides.html"), path.join(dir, "guides.html"));
  fs.copyFileSync(path.join(repo, "sitemap.xml"), path.join(dir, "sitemap.xml"));
  fs.copyFileSync(path.join(repo, "js", "site.js"), path.join(dir, "js", "site.js"));
}

function realGuide(overrides = {}) {
  return {
    example: false,
    title: "Cold morning skin in five minutes",
    slug: "cold-morning-skin",
    date: "2026-12-10",
    category: "skin",
    minutes: "Weekly",
    kicker: "Weekly guide",
    summary: "A short list for the week the heat kicks on and faces feel tight.",
    intro: "This is original guide copy about a week of dry indoor air. It tells someone what to do before it names a product.\n\nThe second paragraph stays in our words and does not repeat a product listing.",
    products: [
      {
        name: "Plain cream for dry indoor air",
        link: "https://www.amazon.com/dp/B00REALONE?tag=someone-20&linkCode=ll1",
        image: "https://m.media-amazon.com/images/I/61example.jpg",
        description: "Original note about a cream that sinks in before sunscreen, written for this guide and not copied from the listing.",
      },
      {
        name: "Sunscreen you will finish",
        link: "https://www.amazon.com/gp/product/B00REALTWO",
        imageEmbed:
          '<a href="https://www.amazon.com/gp/product/B00REALTWO?tag=someone-20"><img src="https://ws-na.amazon-adsystem.com/widgets/q?_encoding=UTF8&ASIN=B00REALTWO&Format=_SL250_&ID=AsinImage&MarketPlace=US&ServiceVersion=20070822&WS=1&tag=someone-20" alt=""></a>',
        description: "Original note about picking the sunscreen texture that actually gets used on a weekday morning.",
      },
    ],
    ...overrides,
  };
}

function writeGuide(dir, data, name = "guide.json") {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

test("the publisher does not download images", () => {
  const source = fs.readFileSync(script, "utf8");
  assert.doesNotMatch(source, /require\(["']https?["']\)/);
  assert.doesNotMatch(source, /require\(["']net["']\)/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
});

test("example data is marked and is not a live guide", () => {
  const data = JSON.parse(fs.readFileSync(examplePath, "utf8"));
  assert.equal(data.example, true);
  assert.equal(data.slug, RESERVED_SLUG);
  assert.equal(fs.existsSync(path.join(repo, "guides", `${RESERVED_SLUG}.html`)), false);
  const guides = fs.readFileSync(path.join(repo, "guides.html"), "utf8");
  const sitemap = fs.readFileSync(path.join(repo, "sitemap.xml"), "utf8");
  assert.doesNotMatch(guides, new RegExp(RESERVED_SLUG));
  assert.doesNotMatch(sitemap, new RegExp(RESERVED_SLUG));
  assert.match(fs.readFileSync(path.join(repo, "guides", "_template.html"), "utf8"), new RegExp(DISCLOSURE));
});

test("dry-run consumes the example file and writes nothing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-example-"));
  copySite(dir);
  const result = publishGuide({ root: dir, dataPath: examplePath, dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(result.example, true);
  assert.equal(result.placeholder, true);
  assert.equal(result.tag, "YOURTAG-20");
  assert.match(result.html, new RegExp(DISCLOSURE));
  assert.match(result.html, /m\.media-amazon\.com/);
  assert.match(result.html, /amazon-adsystem\.com/);
  assert.match(result.html, /tag=YOURTAG-20/);
  assert.doesNotMatch(result.html, /someone-20/);
  const productImages = [...result.html.matchAll(/class="product-image"[\s\S]*?<img\b[^>]*\bsrc="([^"]*)"/gi)].map((match) => match[1]);
  assert.ok(productImages.length >= 1);
  for (const src of productImages) assert.match(src, /^https:\/\/([^/]+\.)?(media-amazon\.com|amazon-adsystem\.com)\//);
  assert.match(result.html, /images\/logo\.png/);
  assert.equal(fs.existsSync(path.join(dir, "guides", `${RESERVED_SLUG}.html`)), false);
  assert.equal(fs.existsSync(path.join(repo, "guides", `${RESERVED_SLUG}.html`)), false);
});

test("publishing the example file is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-refuse-"));
  copySite(dir);
  const before = fs.readFileSync(path.join(dir, "guides.html"), "utf8");
  assert.throws(
    () => publishGuide({ root: dir, dataPath: examplePath, dryRun: false }),
    /example/
  );
  assert.equal(fs.readFileSync(path.join(dir, "guides.html"), "utf8"), before);
  assert.equal(fs.existsSync(path.join(dir, "guides", `${RESERVED_SLUG}.html`)), false);

  const cli = spawnSync(process.execPath, [script, examplePath, "--root", dir], { encoding: "utf8" });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /example/);
  assert.equal(fs.existsSync(path.join(repo, "guides", `${RESERVED_SLUG}.html`)), false);
});

test("a guide is created newest-first with a placeholder tag and Amazon images", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-publish-"));
  copySite(dir);
  const first = publishGuide({ root: dir, dataPath: writeGuide(dir, realGuide()), dryRun: false });
  const secondData = realGuide({
    title: "A lip color that stays through coffee",
    slug: "coffee-week-lip",
    category: "color",
    summary: "One lip product for the week, with the dryness tradeoff written out.",
  });
  publishGuide({ root: dir, dataPath: writeGuide(dir, secondData, "second.json"), dryRun: false });

  const page = fs.readFileSync(path.join(dir, "guides", "cold-morning-skin.html"), "utf8");
  const index = fs.readFileSync(path.join(dir, "guides.html"), "utf8");
  const sitemap = fs.readFileSync(path.join(dir, "sitemap.xml"), "utf8");
  assert.match(page, new RegExp(DISCLOSURE));
  assert.match(page, /tag=YOURTAG-20/);
  assert.match(page, /linkCode=ll1/);
  assert.doesNotMatch(page, /someone-20/);
  assert.match(page, /https:\/\/m\.media-amazon\.com\/images\/I\/61example\.jpg/);
  assert.match(page, /data-amazon-embed/);
  assert.equal(first.placeholder, true);

  const newer = index.indexOf('href="guides/coffee-week-lip.html"');
  const older = index.indexOf('href="guides/cold-morning-skin.html"');
  const library = index.indexOf('href="guides/five-minute-morning.html"');
  assert.ok(newer > 0 && newer < older && older < library);

  assert.equal(first.loc, `${SITE_ORIGIN}/guides/cold-morning-skin.html`);
  const newLoc = sitemap.indexOf(`${SITE_ORIGIN}/guides/coffee-week-lip.html`);
  const oldLoc = sitemap.indexOf(`${SITE_ORIGIN}/guides/cold-morning-skin.html`);
  const about = sitemap.indexOf(`${SITE_ORIGIN}/about.html`);
  assert.ok(newLoc > 0 && newLoc < oldLoc && oldLoc < about);
  assert.doesNotMatch(sitemap, /beautyminutes\.digitalcherries\.com/);
  assert.match(sitemap, /https:\/\/beautyminutes\.com\//);

  const files = fs.readdirSync(path.join(dir, "guides"));
  assert.deepEqual(
    files.filter((name) => /\.(png|jpe?g|gif|webp|avif)$/i.test(name)),
    []
  );
});

test("local files, foreign hosts, and scripts are rejected", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-reject-"));
  copySite(dir);
  const cases = [
    realGuide({
      slug: "local-image",
      products: [
        {
          ...realGuide().products[0],
          image: "images/cream.jpg",
        },
      ],
    }),
    realGuide({
      slug: "foreign-image",
      products: [
        {
          ...realGuide().products[0],
          image: "https://images.example.com/cream.jpg",
        },
      ],
    }),
    realGuide({
      slug: "script-embed",
      products: [
        {
          ...realGuide().products[0],
          image: '<script src="https://ws-na.amazon-adsystem.com/widgets/q"></script>',
        },
      ],
    }),
    realGuide({
      slug: "bad-link",
      products: [
        {
          ...realGuide().products[0],
          link: "https://example.com/dp/B00REALONE",
        },
      ],
    }),
  ];
  for (const data of cases) {
    const file = writeGuide(dir, data, `${data.slug}.json`);
    assert.throws(() => publishGuide({ root: dir, dataPath: file, dryRun: true }));
    assert.equal(fs.existsSync(path.join(dir, "guides", `${data.slug}.html`)), false);
  }
});

test("an empty product image uses a placeholder and keeps the given link", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-placeholder-"));
  copySite(dir);
  const data = realGuide({
    slug: "placeholder-week",
    products: [
      {
        name: "A bottle with no photo yet",
        link: "https://www.amazon.com/dp/B00REALONE",
        image: "",
        description: "Original note about a product whose photo is not available until an Associates image can be embedded.",
      },
    ],
  });
  const result = publishGuide({ root: dir, dataPath: writeGuide(dir, data, "empty-image.json"), dryRun: true });
  assert.match(result.html, /product-placeholder/);
  assert.match(result.html, /Photo coming soon/);
  assert.match(result.html, /https:\/\/www\.amazon\.com\/dp\/B00REALONE/);
  assert.doesNotMatch(result.html, /m\.media-amazon\.com/);
});

test("the reserved example slug cannot be published as a real guide", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-reserved-"));
  copySite(dir);
  const file = writeGuide(dir, realGuide({ example: false, slug: RESERVED_SLUG }));
  assert.throws(() => publishGuide({ root: dir, dataPath: file, dryRun: false }), /example slug/);
  assert.equal(fs.existsSync(path.join(dir, "guides", `${RESERVED_SLUG}.html`)), false);
});

test("the manual FTP check lists the directory and does not upload", () => {
  const workflow = fs.readFileSync(path.join(repo, ".github", "workflows", "ftp-connection.yml"), "utf8");
  const probe = fs.readFileSync(path.join(repo, "scripts", "ftp-probe.py"), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /pull_request:/);
  assert.doesNotMatch(workflow, /FTP-Deploy-Action/);
  assert.match(workflow, /python3 scripts\/ftp-probe\.py/);
  assert.match(probe, /PORT = 21/);
  assert.match(probe, /ftps-strict/);
  assert.doesNotMatch(probe, /ftps-loose|_create_unverified_context/);
  assert.doesNotMatch(probe, /storbinary|storlines|mkd\(|voidcmd\(\s*["']STOR|mput|mirror/);
});

test("sitemap, robots, and generated pages use the live domain", () => {
  assert.equal(SITE_ORIGIN, "https://beautyminutes.com");
  assert.doesNotMatch(fs.readFileSync(script, "utf8"), /beautyminutes\.digitalcherries\.com/);

  const sitemap = fs.readFileSync(path.join(repo, "sitemap.xml"), "utf8");
  const robots = fs.readFileSync(path.join(repo, "robots.txt"), "utf8");
  const originPattern = SITE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(sitemap, new RegExp(`${originPattern}/guides/winter-static-hat-hair\\.html`));
  assert.doesNotMatch(sitemap, /beautyminutes\.digitalcherries\.com/);
  assert.match(robots, new RegExp(`^Sitemap: ${originPattern}/sitemap\\.xml$`, "m"));
  assert.doesNotMatch(robots, /beautyminutes\.digitalcherries\.com/);

  const pages = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) pages.push(full);
    }
  }
  walk(repo);
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const html = fs.readFileSync(page, "utf8");
    assert.doesNotMatch(html, /beautyminutes\.digitalcherries\.com/, path.relative(repo, page));
  }
});

test("deploy workflow uploads with explicit FTPS and skips missing secrets", () => {
  const workflow = fs.readFileSync(path.join(repo, ".github", "workflows", "deploy.yml"), "utf8");
  assert.match(workflow, /branches:\s*\n\s*-\s*main/);
  assert.doesNotMatch(workflow, /pull_request:/);
  assert.match(workflow, /SamKirkland\/FTP-Deploy-Action@v4\.4\.0/);
  assert.match(workflow, /protocol:\s*ftps/);
  assert.match(workflow, /security:\s*strict/);
  assert.match(workflow, /port:\s*21/);
  assert.match(workflow, /server-dir:\s*\.\//);
  assert.match(workflow, /secrets\.FTP_SERVER/);
  assert.match(workflow, /secrets\.FTP_USERNAME/);
  assert.match(workflow, /secrets\.FTP_PASSWORD/);
  assert.match(workflow, /ready=false/);
  assert.match(workflow, /steps\.ftp\.outputs\.ready == 'true'/);
  for (const pattern of ["**/.git*", "**/.github/**", "**/README.md", "**/scripts/**", "**/data/**", "**/guides/_template.html"]) {
    assert.ok(workflow.includes(pattern), `missing exclude ${pattern}`);
  }
});

test("deploy uploads .htaccess, which serves the custom 404 and hides the sync state", () => {
  const htaccess = fs.readFileSync(path.join(repo, ".htaccess"), "utf8");
  assert.match(htaccess, /^ErrorDocument 404 \/404\.html$/m);
  assert.match(htaccess, /<FilesMatch "\^\\\.\(git\|ftp-deploy\)">/);
  assert.match(htaccess, /Require all denied/);
  assert.match(htaccess, /RewriteRule \(\^\|\/\)\\\.\(git\|ftp-deploy\) - \[F,L\]/);

  const notFound = fs.readFileSync(path.join(repo, "404.html"), "utf8");
  assert.match(notFound, /href="\/css\/site\.css"/);
  assert.match(notFound, /src="\/js\/site\.js"/);
  assert.doesNotMatch(notFound, /(?:href|src)="(?!\/|#|https?:)[^"]+"/);

  const workflow = fs.readFileSync(path.join(repo, ".github", "workflows", "deploy.yml"), "utf8");
  const exclude = workflow.split(/exclude:\s*\|/)[1].split(/\n {0,8}[^\s]/)[0];
  const patterns = exclude.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  for (const forbidden of [".htaccess", "**/.htaccess", ".*", "**/.*", "**/.ht*", ".ftp-deploy-sync-state.json", "**/.ftp-deploy*"]) {
    assert.ok(!patterns.includes(forbidden), `exclude would drop ${forbidden}`);
  }
  assert.ok(patterns.includes("**/.git*"));
  assert.doesNotMatch(fs.readFileSync(path.join(repo, ".gitignore"), "utf8"), /^\.htaccess$/m);
  assert.match(fs.readFileSync(path.join(repo, ".gitignore"), "utf8"), /^\.ftp-deploy-sync-state\.json$/m);
});
