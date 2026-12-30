const COLLAPSE_SETTING = { findToggle: findCollapseToggle, isOn: isCollapsed };
const VIEWED_SETTING = { findToggle: findViewedToggle, isOn: isViewed };
const ACTIONS = {
  collapse: { setting: COLLAPSE_SETTING, shouldBeOn: true },
  "collapse-viewed": { setting: COLLAPSE_SETTING, shouldBeOn: true, onlyIfViewed: true },
  expand: { setting: COLLAPSE_SETTING, shouldBeOn: false },
  "expand-unviewed": { setting: COLLAPSE_SETTING, shouldBeOn: false, onlyIfViewed: false },
  "mark-viewed": { setting: VIEWED_SETTING, shouldBeOn: true },
  "unmark-viewed": { setting: VIEWED_SETTING, shouldBeOn: false },
};
let activeRuns = [];

chrome.runtime.onMessage.addListener(({ pattern, isCaseSensitive, action }, _sender, sendResponse) => {
  if (!ACTIONS[action]) return;
  const regex = new RegExp(pattern, isCaseSensitive ? "" : "i");
  toggleMatchingFiles(regex, ACTIONS[action]).then(sendResponse, (error) =>
    sendResponse({ error: error.message }),
  );
  return true;
});

// Returns how many files it applies to and changed, or null when the page has nothing to toggle.
async function toggleMatchingFiles(regex, { setting, shouldBeOn, onlyIfViewed }) {
  const pagePath = location.pathname;
  const isFilteredByViewed = onlyIfViewed !== undefined;
  const handledPaths = new Set();
  const matchedPaths = new Set();
  const changedPaths = new Set();

  // Collapse Viewed and Expand Unviewed never touch the same file, so neither cancels the other.
  const isOpposite = (run) => isFilteredByViewed && run.onlyIfViewed === !onlyIfViewed;
  const supersededRuns = activeRuns.filter((run) => run.setting === setting && !isOpposite(run));
  for (const run of supersededRuns) run.observer.disconnect();
  activeRuns = activeRuns.filter((run) => !supersededRuns.includes(run));
  if (findRenderedFiles().length === 0) return null;

  // GitHub only renders the files near the viewport, so the rest are toggled as they appear.
  // Correcting a new file's Viewed button also collapses or expands it, a microtask later.
  const observer = new MutationObserver(() => queueMicrotask(toggleNewFiles));
  const currentRun = { setting, onlyIfViewed, observer };
  activeRuns.push(currentRun);
  observer.observe(document.body, { childList: true, subtree: true });
  toggleNewFiles();
  if (setting === VIEWED_SETTING) await markUnrenderedFiles().catch(console.warn);
  return countFiles();

  function toggleNewFiles() {
    if (!activeRuns.includes(currentRun)) return;
    if (location.pathname !== pagePath) {
      observer.disconnect();
      return;
    }
    for (const { path, toggle, viewedToggle } of findRenderedFiles()) {
      if (handledPaths.has(path)) continue;
      handledPaths.add(path);
      if (isFilteredByViewed && isViewed(viewedToggle) !== onlyIfViewed) continue;
      if (!regex.test(path)) continue;
      matchedPaths.add(path);
      if (setting.isOn(toggle) === shouldBeOn) continue;
      changedPaths.add(path);
      toggle.click();
    }
  }

  // Includes files that were already as requested. A partial count grows as more files render.
  async function countFiles() {
    const paths = await loadPagePaths().catch(console.warn);
    const isViewedUnknown = isFilteredByViewed && countViewedFiles() === null;
    if (!paths?.size || isViewedUnknown) return { count: matchedPaths.size, isPartial: true };

    const matches = [...paths].filter(([, path]) => regex.test(path));
    const included = matches.filter(isIncluded);
    const isPartial = !isFilteredByViewed && included.length < matches.length;
    // Only a rendered file shows whether it was collapsed, but every file's Viewed state is known.
    const isChangeKnown =
      setting === VIEWED_SETTING || included.every(([, path]) => matchedPaths.has(path));
    const changedCount = isChangeKnown
      ? included.filter(([, path]) => changedPaths.has(path)).length
      : null;
    return { count: included.length, matchCount: matches.length, changedCount, isPartial };
  }

  function isIncluded([diffId, path]) {
    if (matchedPaths.has(path)) return true;
    if (setting === VIEWED_SETTING) return readViewedState(diffId) === shouldBeOn;
    return !isFilteredByViewed || readViewedState(diffId) === onlyIfViewed;
  }

  // Viewed marks don't need a rendered file, unlike collapsing.
  async function markUnrenderedFiles() {
    if (commit) markUnrenderedCommitFiles();
    if (!pullRequest) return;

    const page = pullRequest;
    await page.correcting;
    const wholePage = buildWholePage(page, await page.latestLoading);
    const isSuperseded = !activeRuns.includes(currentRun) || pullRequest !== page;
    if (isSuperseded || page.paths.size === 0) return;

    // From here on, syncPullRequest toggles these files as they appear.
    observer.disconnect();
    for (const [diffId, path] of page.paths) {
      if (handledPaths.has(path) || !regex.test(path)) continue;
      if (page.viewedStates.get(diffId) === shouldBeOn) continue;
      changedPaths.add(path);
      markUnrenderedFile(wholePage, diffId, shouldBeOn).catch(showUpdateNotice);
    }
    syncPage();
  }

  function markUnrenderedCommitFiles() {
    for (const diffId of commit.changes.keys()) {
      const path = commit.latest.files.get(diffId)?.path;
      if (!path || handledPaths.has(path) || !regex.test(path)) continue;
      if (commit.viewedIds.has(diffId) === shouldBeOn) continue;
      changedPaths.add(path);
      toggleCommitViewed(diffId);
    }
  }

  function findRenderedFiles() {
    return [...document.querySelectorAll(FILE_HEADERS)]
      .map((header) => ({
        path: readPath(header),
        toggle: setting.findToggle(header),
        viewedToggle: findViewedToggle(header),
      }))
      .filter(({ path, toggle }) => path && toggle)
      .filter(({ viewedToggle }) => viewedToggle || !isFilteredByViewed);
  }
}

// Every file on the page by its diff ID, including those GitHub hasn't rendered.
async function loadPagePaths() {
  if (pullRequest?.paths.size > 0) return pullRequest.paths;
  const page = readDiffPage();
  if (!page) return null;
  const files = splitDiffFiles(await loadDiff(page));
  return new Map(await Promise.all(files.map(async ({ path }) => [await hashDiffId(path), path])));
}
