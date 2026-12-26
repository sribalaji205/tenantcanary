// Shared by every page: the theme button, figures with two views, and parts that appear while scrolling.

document.getElementById("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const now = root.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  root.dataset.theme = now === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("tp-theme", root.dataset.theme);
  } catch {}
});

/** Calls `enter` once for each node, when it comes into view. */
function onceVisible(nodes, enter, options) {
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      enter(target);
    }
  }, options);
  for (const node of nodes) observer.observe(node);
}

// A figure shows one of its views at a time. Its picture plays when it comes into view, and again after each choice.
for (const figure of document.querySelectorAll(".figure")) {
  const picture = figure.querySelector("svg");
  const play = () => {
    picture.classList.remove("anim");
    picture.getBoundingClientRect(); // makes the browser start the animation from the beginning
    picture.classList.add("anim");
  };
  const buttons = figure.querySelectorAll("[data-show]");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      for (const part of figure.querySelectorAll("[data-view]"))
        part.toggleAttribute("hidden", part.dataset.view !== button.dataset.show);
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      play();
    });
  }
  onceVisible([picture], play, { threshold: 0.35 });
}

onceVisible(
  document.querySelectorAll(".rv"),
  (node) => {
    node.classList.add("in");
    setTimeout(() => node.classList.remove("rv"), 900); // done: hover effects take over from here
  },
  { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
);
