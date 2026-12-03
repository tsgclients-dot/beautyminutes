/* Amazon Associates tracking.
   ASSOCIATE_TAG is the live ID. Leave it "" until Amazon accepts the site.
   ASSOCIATE_TAG_PLACEHOLDER is stamped onto weekly guide links until then.
   YOURTAG-20 is not a real tracking ID and does not earn a commission.
   When the application is approved, set ASSOCIATE_TAG to your tag
   (for example "beautyminutes-20"). Leave the placeholder line as YOURTAG-20
   so pages already published can swap it in the browser.
   scripts/publish-guide.js reads these two lines. Keep the double quotes. */
const ASSOCIATE_TAG = "";
const ASSOCIATE_TAG_PLACEHOLDER = "YOURTAG-20";

const rotator = document.querySelector("[data-rotator]");
if (rotator && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const slides = [...rotator.querySelectorAll("img")];
  let index = 0;
  window.setInterval(() => {
    slides[index].classList.remove("is-current");
    index = (index + 1) % slides.length;
    slides[index].classList.add("is-current");
  }, 7000);
}

const navToggle = document.querySelector(".nav-toggle");
const nav = document.querySelector(".site-nav");

if (navToggle && nav) {
  navToggle.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    navToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
}

document.querySelectorAll("[data-amazon-query]").forEach((link) => {
  const url = new URL("https://www.amazon.com/s");
  url.searchParams.set("k", link.getAttribute("data-amazon-query"));
  if (ASSOCIATE_TAG) url.searchParams.set("tag", ASSOCIATE_TAG);
  link.href = url.toString();
  link.target = "_blank";
  link.rel = "nofollow sponsored noopener noreferrer";
});

document.querySelectorAll("[data-amazon-href]").forEach((link) => {
  let url;
  try {
    url = new URL(link.getAttribute("data-amazon-href"));
  } catch (error) {
    return;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "www.amazon.com" && host !== "amazon.com" && host !== "smile.amazon.com") return;
  const tag = ASSOCIATE_TAG || ASSOCIATE_TAG_PLACEHOLDER;
  if (tag) url.searchParams.set("tag", tag);
  link.href = url.toString();
  link.target = "_blank";
  link.rel = "nofollow sponsored noopener noreferrer";
});

if (ASSOCIATE_TAG && ASSOCIATE_TAG_PLACEHOLDER && ASSOCIATE_TAG !== ASSOCIATE_TAG_PLACEHOLDER) {
  document.querySelectorAll("[data-amazon-embed]").forEach((node) => {
    node.innerHTML = node.innerHTML.split(ASSOCIATE_TAG_PLACEHOLDER).join(ASSOCIATE_TAG);
  });
}

document.querySelectorAll("[data-prototype-flag]").forEach((node) => {
  node.hidden = Boolean(ASSOCIATE_TAG);
});

document.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    const filter = button.getAttribute("data-filter");
    document.querySelectorAll("[data-filter]").forEach((item) => {
      item.setAttribute("aria-pressed", item === button ? "true" : "false");
    });
    document.querySelectorAll("[data-category]").forEach((row) => {
      const category = row.getAttribute("data-category");
      row.hidden = filter !== "all" && category !== filter;
    });
  });
});
