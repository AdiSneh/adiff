const FILE_HEADERS = '.js-file-header, [class*="diff-file-header"]';
const FILE_CONTAINERS = '.js-file, [class*="diffTargetable"]';
const VIEWED_TOGGLES =
  'input.js-reviewed-checkbox, button[aria-label="Viewed"], button[aria-label="Not Viewed"]';

function readPath(header) {
  if (header.dataset.path) return header.dataset.path;
  const heading = header.querySelector("h3");
  const renamedPath = heading?.querySelector(".sr-only")?.textContent.split(" renamed to ").at(-1);
  return (renamedPath ?? heading?.textContent)?.replaceAll("\u200e", "").trim();
}

function findCollapseToggle(header) {
  return (
    header.querySelector(".js-details-target") ??
    header.querySelector(".octicon-chevron-down, .octicon-chevron-right")?.closest("button")
  );
}

function isCollapsed(toggle) {
  const classicFile = toggle.closest(".js-details-container");
  return classicFile
    ? !classicFile.classList.contains("Details--on")
    : toggle.querySelector(".octicon-chevron-right") !== null;
}

function findViewedToggle(header) {
  return header.querySelector(`.${VIEWED_BUTTON}`) ?? findGitHubViewedToggle(header);
}

function isViewed(toggle) {
  return toggle.matches("input") ? toggle.checked : toggle.getAttribute("aria-pressed") === "true";
}

// GitHub links to a file's diff as #diff-<SHA-256 of its path>, in both the header and the file tree.
function readDiffId(element) {
  const href = element.querySelector('a[href*="#diff-"]')?.href;
  return href?.match(/#(diff-[0-9a-f]{64})$/)?.[1];
}

async function hashDiffId(path) {
  return `diff-${await hashText(path)}`;
}

async function hashText(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}

function findHeader(diffId) {
  return [...document.querySelectorAll(FILE_HEADERS)].find(
    (header) => readDiffId(header) === diffId,
  );
}

// Writing an unchanged attribute would still wake the observer in content.js and loop forever.
function updateAttribute(element, name, value) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}
