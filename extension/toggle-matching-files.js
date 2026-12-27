const COLLAPSE_SETTING = { name: "collapse", findToggle: findCollapseToggle, isOn: isCollapsed };
const VIEWED_SETTING = { name: "viewed", findToggle: findViewedToggle, isOn: isViewed };
const ACTIONS = {
  collapse: { setting: COLLAPSE_SETTING, shouldBeOn: true },
  "collapse-viewed": { setting: COLLAPSE_SETTING, shouldBeOn: true, isViewedOnly: true },
  expand: { setting: COLLAPSE_SETTING, shouldBeOn: false },
  "mark-viewed": { setting: VIEWED_SETTING, shouldBeOn: true },
  "unmark-viewed": { setting: VIEWED_SETTING, shouldBeOn: false },
};
const activeObservers = {};

chrome.runtime.onMessage.addListener(({ pattern, isCaseSensitive, action }, _sender, sendResponse) => {
  if (!ACTIONS[action]) return;
  const regex = new RegExp(pattern, isCaseSensitive ? "" : "i");
  sendResponse(toggleMatchingFiles(regex, ACTIONS[action]));
});

function toggleMatchingFiles(regex, { setting, shouldBeOn, isViewedOnly }) {
  const pagePath = location.pathname;
  const handledPaths = new Set();

  activeObservers[setting.name]?.disconnect();
  if (findRenderedFiles().length === 0) return false;

  // GitHub only renders the files near the viewport, so the rest are toggled as they appear.
  const observer = new MutationObserver(toggleNewFiles);
  activeObservers[setting.name] = observer;
  observer.observe(document.body, { childList: true, subtree: true });
  toggleNewFiles();
  if (setting === VIEWED_SETTING) markUnrenderedFiles().catch(console.warn);
  return true;

  function toggleNewFiles() {
    if (location.pathname !== pagePath) {
      observer.disconnect();
      return;
    }
    for (const { path, toggle, viewedToggle } of findRenderedFiles()) {
      if (handledPaths.has(path)) continue;
      handledPaths.add(path);
      if (isViewedOnly && !isViewed(viewedToggle)) continue;
      if (regex.test(path) && setting.isOn(toggle) !== shouldBeOn) toggle.click();
    }
  }

  // Viewed marks don't need a rendered file, unlike collapsing.
  async function markUnrenderedFiles() {
    if (commit) markUnrenderedCommitFiles();
    if (!pullRequest) return;

    const page = pullRequest;
    await page.correcting;
    const wholePage = buildWholePage(page, await page.latestLoading);
    const isSuperseded = activeObservers[setting.name] !== observer || pullRequest !== page;
    if (isSuperseded || page.paths.size === 0) return;

    // From here on, syncPullRequest toggles these files as they appear.
    observer.disconnect();
    for (const [diffId, path] of page.paths) {
      if (handledPaths.has(path) || !regex.test(path)) continue;
      markUnrenderedFile(wholePage, diffId, shouldBeOn).catch(showUpdateNotice);
    }
    syncPage();
  }

  function markUnrenderedCommitFiles() {
    for (const diffId of commit.changes.keys()) {
      const path = commit.latest.files.get(diffId)?.path;
      if (!path || handledPaths.has(path) || !regex.test(path)) continue;
      if (commit.viewedIds.has(diffId) !== shouldBeOn) toggleCommitViewed(diffId);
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
      .filter(({ viewedToggle }) => viewedToggle || !isViewedOnly);
  }
}
