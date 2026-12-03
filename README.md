Simple website to test automation theories for generating content on web servers.

## Publish a weekly guide

Beauty Minutes is a static site. A weekly guide is generated from a product list, committed, and uploaded to HostGator when `main` changes.

Copy [`data/example-weekly-guide.json`](data/example-weekly-guide.json) to a new file, for example `data/2026-12-10-cold-weather-skin.json`. Set `"example"` to `false` and replace every field. The example file is sample data. The publisher refuses to turn it into a page.

Guide fields:

| Field | What to write |
| --- | --- |
| `title` | Guide title |
| `date` | `YYYY-MM-DD` |
| `category` | `skin`, `color`, or `hair` |
| `summary` | One original sentence. It appears under the title and on the guides index |
| `intro` | Original guide text. Separate paragraphs with a blank line |
| `slug` | Optional. Derived from the title when omitted |
| `kicker`, `minutes` | Optional labels. Defaults are `Weekly guide` and `Weekly` |
| `products` | The week’s product list |

Each product needs:

| Field | What to write |
| --- | --- |
| `name` | Product name |
| `link` | `https://www.amazon.com/` product URL (`/dp/` or `/gp/product/`) |
| `image` | SiteStripe embed code, or an image URL from SiteStripe or the Product Advertising API |
| `description` | Your own sentences about the product |

`imageEmbed` and `imageUrl` work in place of `image` when you want the two forms named separately.

Amazon Associates rules are built into [`guides/_template.html`](guides/_template.html):

- Every generated guide shows “As an Amazon Associate I earn from qualifying purchases.” above the products.
- Images stay on Amazon’s servers. The script accepts a SiteStripe embed or an Amazon image host (`media-amazon.com`, `ssl-images-amazon.com`, `images-amazon.com`, `amazon-adsystem.com`). It does not download image files, and a local path is rejected.
- Descriptions are stored as the text you wrote. HTML and URLs in a description are rejected.
- The Associates account is not set up yet. Product links use the placeholder tag `YOURTAG-20` from `ASSOCIATE_TAG_PLACEHOLDER` in [`js/site.js`](js/site.js). That placeholder does not earn a commission. When Amazon approves the site, set `ASSOCIATE_TAG` in `js/site.js` to the real tag and leave the placeholder line as `YOURTAG-20`. Search links and weekly guide links then use the real tag in the browser.

Generate the page from the repo root:

```bash
node scripts/publish-guide.js --dry-run data/example-weekly-guide.json
node scripts/publish-guide.js data/2026-12-10-cold-weather-skin.json
```

A real run writes `guides/<slug>.html`, inserts a row at the top of `guides.html`, and adds the URL to `sitemap.xml`. Commit those files and push to `main`. The home page stays hand-edited. New weekly guides show up first on the guides index.

Check the publisher with:

```bash
node --test scripts/publish-guide.test.js
```

## Deploy to HostGator

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) uploads the site over explicit FTPS when `main` changes. It can also be run by hand from the Actions tab.

Repository secrets:

| Secret | Value |
| --- | --- |
| `FTP_SERVER` | HostGator FTP hostname |
| `FTP_USERNAME` | FTP username |
| `FTP_PASSWORD` | FTP password |

The workflow connects with protocol `ftps` on port `21` and uploads into `./`, the FTP account’s home directory. That folder is the site document root.

The upload runs when `FTP_SERVER`, `FTP_USERNAME`, and `FTP_PASSWORD` are all set. When any of them is missing, the workflow records a notice and finishes successfully, and nothing is sent to HostGator.

The upload leaves out repo-only paths:

- `.git` and `.github`
- `README.md`
- `guides/_template.html`
- `scripts/`
- `data/`

HostGator’s FTP certificate often names the server rather than the site domain. FTP-Deploy-Action’s default `security` value is `loose`, which allows that connection. Set `security: strict` on the deploy step when the certificate matches `FTP_SERVER`.

To check the login without uploading, run [Test FTP connection](.github/workflows/ftp-connection.yml) from the Actions tab (`workflow_dispatch`) on this branch. The job connects to `FTP_SERVER` on port 21 and lists the home directory. It tries explicit FTPS with certificate verification, retries explicit FTPS without verification when the certificate is the problem, and tries plain FTP once only when FTPS never completes a login. A password the server rejects over TLS is not sent again in clear text. This repository is public, and a run started by the Cursor app does not receive the Actions secrets, so the login check has to be started from the Actions tab by someone with write access.

The workflow does not empty the server before uploading. Files this action has uploaded before are updated on later deploys. The FTP sync state file (`.ftp-deploy-sync-state.json`) stays on the server and is gitignored locally.
