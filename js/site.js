/* Add your Amazon Associates tracking ID after the program accepts this site.
   Example: const ASSOCIATE_TAG = "beautyminutes-20";
   Leave it empty until then. Links still open Amazon; they just are not tracked. */
const ASSOCIATE_TAG = "";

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
