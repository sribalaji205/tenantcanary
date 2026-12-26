// The picture at the top of the home page: the six steps of a check, against the leaking app and then the fixed one.

const $ = (id) => document.getElementById(id);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

const setText = (id, value) => {
  if ($(id).textContent !== value) $(id).textContent = value;
};
const hide = (id, hidden) => $(id).toggleAttribute("hidden", hidden);
const setTone = (id, tone = "") => {
  for (const t of ["ok", "bad"]) $(id).classList.toggle(t, t === tone);
};
/** Shows a token in the colour and shape of the tenant whose data it is, or hides it. */
function setToken(id, tenant) {
  hide(id, !tenant);
  for (const shape of $(id).children) shape.toggleAttribute("hidden", !shape.classList.contains(tenant));
}
function moveAlong(id, path, ride) {
  setToken(id, ride?.tenant);
  if (!ride) return;
  const { x, y } = $(path).getPointAtLength($(path).getTotalLength() * ride.at);
  $(id).setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
}

function draw(s) {
  setText("hv-step", `step ${s.step + 1}/6`);
  setText("hv-app", s.app);
  hide("hv-pill", !s.code);
  if (s.code) setText("hv-code", s.code);
  setTone("hv-api", s.api);
  setText("hv-e1-lbl", s.queue ?? "job");
  moveAlong("hv-job", "hv-p1", s.job);
  moveAlong("hv-next", "hv-p1", s.next);
  setText("hv-asked", s.asked ?? "POST /reports");
  setTone("hv-e1", s.worker);
  setTone("hv-worker", s.worker);
  setText("hv-reads", s.doing ?? (s.reads ? `reads ${s.reads}'s rows` : "waiting for a job"));
  setToken("hv-worker-tok", s.reads);
  moveAlong("hv-row", "hv-p2", s.row);
  setTone("hv-e2", s.worker);
  setTone("hv-file", s.file);
  setText("hv-owner", s.owner ?? "acme's report");
  setText("hv-holds", s.note ?? (s.holds ? "file stored" : "not written yet"));
  setToken("hv-file-tok", s.holds);
  hide("hv-g-doc", Boolean(s.file));
  hide("hv-g-bad", s.file !== "bad");
  hide("hv-g-ok", s.file !== "ok");
  hide("hv-scan", s.scan === undefined);
  if (s.scan !== undefined) $("hv-beam").setAttribute("transform", `translate(${(16 + 294 * s.scan).toFixed(1)} 0)`);
  hide("hv-flag-bad", !(s.file === "bad"));
  hide("hv-flag-ok", !(s.file === "ok" && s.step > 2));
  const reached = 24 + 74.4 * (s.done ? 5 : s.step);
  $("hv-used").setAttribute("x2", reached.toFixed(1));
  [...$("hv-stops").children].forEach((stop, i) => {
    const found = s.file === "bad" && i === 5;
    stop.classList.toggle("bad", found);
    stop.classList.toggle("ok", s.done === "ok");
    stop.classList.toggle("done", !found && s.done !== "ok" && i <= s.step);
  });
}

/** How far `p` is between two moments, as a ride along an edge. Nothing before the first or after the last. */
const ride = (tenant, p, from, to) => (p > from && p < to ? { tenant, at: (p - from) / (to - from) } : undefined);
const own = (tenant) => (p) => ({
  owner: `${tenant}'s report`,
  code: p > 0.1 && "202",
  job: ride(tenant, p, 0.12, 0.38),
  reads: p > 0.38 && tenant,
  row: ride(tenant, p, 0.5, 0.76),
  holds: p > 0.76 && tenant,
  note: p > 0.76 ? `has ${tenant}'s canary` : undefined,
  file: p > 0.76 ? "ok" : "",
});
const refused = { code: "404", api: "ok", asked: "answer to attack" };
const leaked = {
  ...refused,
  owner: "acme's new report",
  queue: "queue is empty",
  reads: "globex",
  worker: "bad",
  holds: "globex",
};
const earlier = { holds: "acme", note: "from step 1" };
const blocked = { ...refused, ...earlier, queue: "nothing queued", doing: "no job to run" };
const caught = { note: "has globex's canary", file: "bad" };
const clean = { note: "only acme's canary", file: "ok" };
const scan = (p) => ({ scan: p < 0.8 ? p / 0.8 : undefined });
const queued = (at) => ({ tenant: "acme", at });

// [ms, step, message, what the picture shows at progress p]
const LEAKING = [
  [1500, 0, "own", own("acme")],
  [1500, 1, "own", own("globex")],
  [
    1400,
    2,
    "ask",
    (p) => ({ owner: "acme's new report", job: p > 0.4 && queued(Math.min((p - 0.4) / 0.4, 1) * 0.66) }),
  ],
  [
    1900,
    2,
    "refused",
    () => ({ ...refused, owner: "acme's new report", queue: "job already queued", job: queued(0.66) }),
  ],
  [
    1600,
    3,
    "behind",
    (p) => ({
      owner: "acme's new report",
      code: p > 0.2 && "202",
      queue: p > 0.3 ? "two jobs queued" : "job already queued",
      job: queued(0.66),
      next: p > 0.3 && queued(Math.min((p - 0.3) / 0.4, 1) * 0.22),
    }),
  ],
  [
    2900,
    3,
    "again",
    (p) => ({
      owner: "acme's new report",
      code: "202",
      queue: p < 0.2 ? "two jobs queued" : p < 0.9 ? "one job queued" : "queue is empty",
      job: p < 0.2 && queued(0.66 + p * 1.7),
      next: p < 0.8 ? queued(0.22 + Math.min(p / 0.2, 1) * 0.44) : p < 0.9 && queued(0.66 + (p - 0.8) * 3.4),
      reads: p >= 0.2 && "globex",
      worker: p >= 0.2 ? "bad" : "",
      row: ride("globex", p, 0.42, 0.74),
      holds: p >= 0.74 && "globex",
    }),
  ],
  [1300, 4, "settle", () => ({ ...leaked })],
  [2100, 5, "inspect", (p) => ({ ...leaked, ...scan(p), ...(p >= 0.8 ? caught : {}) })],
  [3600, 5, "bad", () => ({ ...leaked, ...caught, done: "bad" })],
];
const FIXED = [
  [1400, 0, "fix", own("acme")],
  [1400, 1, "fix", own("globex")],
  [1100, 2, "ask", () => ({ ...earlier })],
  [1500, 2, "blocked", () => ({ ...blocked })],
  [1700, 3, "works", own("acme")],
  [1300, 4, "settle", () => ({ ...blocked })],
  [1900, 5, "clean", (p) => ({ ...blocked, ...scan(p), ...(p >= 0.8 ? clean : {}) })],
  [3200, 5, "ok", () => ({ ...blocked, ...clean, done: "ok" })],
];
const SCENES = [...LEAKING.map((s) => ["late-check", ...s]), ...FIXED.map((s) => ["fixed", ...s])];
const MESSAGES = {
  own: ["Control", "each tenant exports its own report and finds its own canary"],
  ask: ["Attack", "acme asks for a report on globex's project"],
  refused: ["Attack", "the API answers 404, but it has already queued the job"],
  blocked: ["Attack", "the API answers 404 and queues nothing"],
  behind: ["Control", "acme exports its own report again, behind the first job"],
  again: ["Control", "the worker runs both jobs, so the 404 wasn't an outage"],
  works: ["Control", "acme's own export still works, so the 404 wasn't an outage"],
  settle: ["Settle", "the check waits until no job is waiting or running"],
  inspect: ["Inspect", "every report acme can open is searched for globex's canary"],
  bad: ["FAIL", "acme can read globex's data, although the API answered 404"],
  fix: ["Fix", "the API now checks the owner first. The same check runs again"],
  clean: ["Inspect", "acme can open only its own reports"],
  ok: ["PASS", "no leak, and the controls prove that one would have been seen"],
};

const lines = Object.entries(MESSAGES).map(([key, [title, body]]) => {
  const line = document.createElement("span");
  line.dataset.message = key;
  line.append(Object.assign(document.createElement("strong"), { textContent: title }), ` · ${body}`);
  return line;
});

let scene = 0;
let elapsed = 0;
let last = 0;
let frame = 0;
let paused = false;
let inView = false;

function paint() {
  const [app, ms, step, message, picture] = SCENES[scene];
  draw({ app, step, ...picture(elapsed / ms) });
  $("hv-status").classList.toggle("bad", message === "bad");
  $("hv-status").classList.toggle("ok", message === "ok");
  for (const line of lines) line.toggleAttribute("hidden", line.dataset.message !== message);
}
function tick(now) {
  elapsed += Math.min(now - last, 100);
  last = now;
  if (elapsed >= SCENES[scene][1]) {
    scene = (scene + 1) % SCENES.length;
    elapsed = 0;
  }
  paint();
  frame = requestAnimationFrame(tick);
}
/** Runs only while the figure is on screen, the tab is visible and nobody pressed Pause. */
function update() {
  const run = inView && !document.hidden && !paused;
  if (run && !frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  } else if (!run && frame) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
}
if (reduce) {
  $("hv-pause").hidden = true; // the markup already shows the end of the failing run
} else {
  $("hv-lines").replaceChildren(...lines);
  paint();
  $("hv-pause").addEventListener("click", () => {
    paused = !paused;
    $("hv-pause").textContent = paused ? "Play" : "Pause";
    update();
  });
  document.addEventListener("visibilitychange", update);
  new IntersectionObserver(
    (entries) => {
      inView = entries[entries.length - 1].isIntersecting;
      update();
    },
    { threshold: 0.1 },
  ).observe($("hv"));
}
