"use strict";

const scenarios = [
  ["Default", "default", "", "How can I help with your project?"],
  ["Dashboard", "dashboard", "Add a project dashboard on the right.", "I've added a project dashboard with the latest example results. Build: passed; tests: 42/42; branch: main."],
  ["Move widget", "move-widget", "Move the dashboard to the header.", "Done. Your dashboard is now above the conversation."],
  ["Task list", "task-list", "Show my remaining tasks in the left sidebar.", "I've added your remaining tasks to the sidebar: implement Live UI (done), review pull request, verify packaged build, merge changes."],
  ["Live status", "live-status", "Show the build status at the bottom.", "I've added the current build status to the status bar: Build passed · 42 tests."],
  ["Prompt template", "prompt-template", "Add a reusable prompt for code reviews.", "I've added a Review changes template. Selecting it inserts an unsent draft."],
  ["Composer widget", "composer-widget", "Show my context above the message input.", "I've placed a context summary above your composer: pi-desktop, PR #354, implementation review."],
  ["Reset UI", "reset-ui", "Reset my Live UI.", "All agent-created UI contributions have been removed. Your normal extensions remain."],
];

const nav = document.getElementById("scenarios");
const desktop = document.getElementById("desktop");
const image = document.getElementById("desktop-image");
const draft = document.getElementById("draft");
const template = document.getElementById("template");
const previous = document.getElementById("previous");
const next = document.getElementById("next");
const counter = document.getElementById("counter");
const description = document.getElementById("scenario-description");
let active = 0;

const buttons = scenarios.map(([label], index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", () => show(index));
  nav.append(button);
  return button;
});

function show(index) {
  if (index < 0 || index >= scenarios.length) return;
  active = index;
  const [label, slug, request, reply] = scenarios[index];
  image.src = "live-ui-demo/" + slug + ".svg";
  image.alt = label + ": " + (request ? request + " " : "") + reply;
  desktop.classList.toggle("right", slug === "dashboard");
  template.hidden = slug !== "prompt-template";
  draft.value = "";
  buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
  previous.disabled = index === 0;
  next.disabled = index === scenarios.length - 1;
  counter.textContent = "Scenario " + (index + 1) + " of " + scenarios.length;
  description.textContent = request ? "You: " + request + "  Pi: " + reply : label + " — " + reply;
}

previous.addEventListener("click", () => show(active - 1));
next.addEventListener("click", () => show(active + 1));
template.addEventListener("click", () => {
  draft.value = "Review my Git changes for bugs, regressions and missing tests.";
  draft.focus();
});
show(0);

const copyStatus = document.getElementById("copy-status");
document.getElementById("copy-command").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById("install-command").textContent);
    copyStatus.textContent = "Copied!";
  } catch {
    copyStatus.textContent = "Clipboard unavailable. Select and copy the command manually.";
  }
});
