const COMMITS_PAGE =
  /^\/([^/]+\/[^/]+)\/pull\/(\d+)\/(commits|changes|files)\/((?:(?:[0-9a-f]{7,40}|BASE)\.\.)?[0-9a-f]{7,40})\/?$/;
const VIEWED_BUTTON = "github-chrome-extension-viewed";
const REPLACED_TOGGLE = "data-github-chrome-extension-replaced";
const DIFF_ID = /^diff-[0-9a-f]{64}$/;

let commitPagePath = null;
let commit = null;

function syncCommitButtons() {
  const match = location.pathname.match(COMMITS_PAGE);
  const currentPagePath = match && location.pathname;
  if (currentPagePath !== commitPagePath) {
    loadCommit(currentPagePath, match);
    return;
  }
  if (!commit) return;
  for (const header of document.querySelectorAll(FILE_HEADERS)) syncHeader(header);
}

async function loadCommit(pagePath, match) {
  commitPagePath = pagePath;
  commit = null;
  for (const button of document.querySelectorAll(`.${VIEWED_BUTTON}`)) button.remove();
  for (const toggle of document.querySelectorAll(`[${REPLACED_TOGGLE}]`)) {
    toggle.removeAttribute(REPLACED_TOGGLE);
  }
  if (!pagePath) return;

  // Updating the extension cuts off the scripts in open tabs from its storage until the page reloads.
  if (!chrome.runtime?.id) {
    location.reload();
    return;
  }

  const [, repo, pullNumber, view, range] = match;
  const page = {
    repo,
    pullNumber,
    view,
    range,
    contentPrefix: buildContentPrefix(repo, pullNumber),
    pagePrefix: `viewed:${repo}@${range}:`,
  };
  // GitHub can take a while to produce the diff, so the buttons first appear without its changes.
  await showCommit(pagePath, { ...page, changes: new Map() });
  await showCommit(pagePath, await loadPage(page));
  await importGitHubMarks(page);
}

async function showCommit(pagePath, page) {
  await applyViewedIds(page, (viewedIds) => {
    if (commitPagePath !== pagePath) return;
    commit = {
      ...page,
      viewedIds,
      collapsedStates: new Map([...viewedIds].map((diffId) => [diffId, true])),
      restoredHeaders: new WeakSet(),
    };
    syncPage();
  });
}

// A click made while the marks load is missing from them, so they load again until none was.
async function applyViewedIds(page, apply) {
  let changesBeforeLoad;
  let viewedIds;
  do {
    changesBeforeLoad = pendingMarkChanges;
    await changesBeforeLoad;
    viewedIds = await loadViewedIds(page);
  } while (changesBeforeLoad !== pendingMarkChanges);
  apply(viewedIds);
}

async function loadViewedIds(page) {
  await movePageMarks(page);
  await splitRangeMarks(page);
  const storedKeys = await loadStoredKeys();
  const pageIds = [...storedKeys]
    .filter((key) => key.startsWith(page.pagePrefix))
    .map((key) => key.slice(page.pagePrefix.length));
  const fileIds = [...page.changes.keys()].filter((id) => isFileViewed(page, id, storedKeys));
  return new Set([...pageIds, ...fileIds]);
}

// Page marks come from clicks before the diff loads and from versions before 1.5.0, which before 1.4.1 used paths.
async function movePageMarks(page) {
  const pageKeys = [...(await loadStoredKeys())].filter((key) => key.startsWith(page.pagePrefix));
  for (const pageKey of pageKeys) {
    const suffix = pageKey.slice(page.pagePrefix.length);
    const diffId = DIFF_ID.test(suffix) ? suffix : await hashDiffId(suffix);
    const changeKeys = buildChangeKeys(page, diffId);
    const keys = changeKeys.length > 0 ? changeKeys : [page.pagePrefix + diffId];
    if (keys.includes(pageKey)) continue;
    await chrome.storage.local.set(buildMarks(keys));
    await chrome.storage.local.remove(pageKey);
  }
}

// Before 1.12.0, a mark on a range was saved as one change. A commit's own change can look like one
// too, when earlier commits changed the file and then reverted it.
async function splitRangeMarks({ contentPrefix, latest }) {
  if (!latest) return;
  const keys = [...(await loadStoredKeys())].filter((key) => key.startsWith(contentPrefix));
  for (const key of keys) {
    const [diffId, change] = key.slice(contentPrefix.length).split("@");
    if (latest.changes.get(diffId)?.includes(change)) continue;
    const changes = splitChange(change, listCommitChanges(latest.commits, diffId));
    if (changes.length < 2) continue;
    await chrome.storage.local.set(
      buildMarks(changes.map((commitChange) => `${contentPrefix}${diffId}@${commitChange}`)),
    );
    await chrome.storage.local.remove(key);
  }
}

function syncHeader(header) {
  const diffId = readDiffId(header);
  if (!diffId) return;
  const button = header.querySelector(`.${VIEWED_BUTTON}`) ?? addViewedButton(header);
  // GitHub's own button marks the whole file, even on a page that shows only some of its changes.
  const gitHubToggle = findGitHubViewedToggle(header);
  if (gitHubToggle) updateAttribute(gitHubToggle, REPLACED_TOGGLE, "");

  const isMarked = commit.viewedIds.has(diffId);
  updateAttribute(button, "aria-pressed", String(isMarked));
  updateAttribute(button, "aria-label", isMarked ? "Viewed" : "Not Viewed");

  if (commit.restoredHeaders.has(header)) return;
  commit.restoredHeaders.add(header);
  if (commit.collapsedStates.has(diffId)) setCollapsed(header, commit.collapsedStates.get(diffId));
}

function addViewedButton(header) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = VIEWED_BUTTON;
  button.textContent = "Viewed";
  button.title = "Carries over to pages that show nothing new in this file";
  const optionsMenu = header.querySelector(".octicon-kebab-horizontal")?.closest("button, details");
  if (optionsMenu) optionsMenu.before(button);
  else header.append(button);
  return button;
}

function handleHeaderClick({ target }) {
  const header = commit && target.closest(FILE_HEADERS);
  if (!header) return;
  if (target.closest(`.${VIEWED_BUTTON}`)) toggleCommitViewed(readDiffId(header));
  else if (findCollapseToggle(header)?.contains(target)) trackCollapsed(header);
}

function toggleCommitViewed(diffId) {
  const isNowViewed = !commit.viewedIds.has(diffId);
  if (isNowViewed) commit.viewedIds.add(diffId);
  else commit.viewedIds.delete(diffId);
  changeViewed(commit, diffId, isNowViewed).catch(showUpdateNotice);
  commit.collapsedStates.set(diffId, isNowViewed);
  const header = findHeader(diffId);
  if (header) setCollapsed(header, isNowViewed);
  syncPage();
}

function trackCollapsed(header) {
  const isCollapsing = !isCollapsed(findCollapseToggle(header));
  commit.collapsedStates.set(readDiffId(header), isCollapsing);
}

function setCollapsed(header, shouldCollapse) {
  const toggle = findCollapseToggle(header);
  if (toggle && isCollapsed(toggle) !== shouldCollapse) toggle.click();
}

async function applyStoredChanges(changes) {
  if (!commit) return;
  const page = commit;
  const isRelevant = (key) => key.startsWith(page.contentPrefix) || key.startsWith(page.pagePrefix);
  if (!Object.keys(changes).some(isRelevant)) return;

  await applyViewedIds(page, (viewedIds) => showViewedIds(page, viewedIds));
}

function showViewedIds(page, viewedIds) {
  if (commit !== page) return;
  for (const diffId of new Set([...viewedIds, ...page.viewedIds])) {
    const isNowViewed = viewedIds.has(diffId);
    if (isNowViewed === page.viewedIds.has(diffId)) continue;
    page.collapsedStates.set(diffId, isNowViewed);
    page.restoredHeaders.delete(findHeader(diffId));
  }
  page.viewedIds = viewedIds;
  syncPage();
}
