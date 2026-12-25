const COLLAPSE_SETTING = { name: "collapse", findToggle: findCollapseToggle, isOn: isCollapsed };
const VIEWED_SETTING = { name: "viewed", findToggle: findViewedToggle, isOn: isViewed };
const ACTIONS = {
  collapse: { setting: COLLAPSE_SETTING, shouldBeOn: true },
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

function toggleMatchingFiles(regex, { setting, shouldBeOn }) {
  const pagePath = location.pathname;
  const handledPaths = new Set();

  activeObservers[setting.name]?.disconnect();
  if (findRenderedFiles().length === 0) return false;

  // GitHub only renders the files near the viewport, so the rest are toggled as they appear.
  const observer = new MutationObserver(toggleNewFiles);
  activeObservers[setting.name] = observer;
  observer.observe(document.body, { childList: true, subtree: true });
  toggleNewFiles();
  return true;

  function toggleNewFiles() {
    if (location.pathname !== pagePath) {
      observer.disconnect();
      return;
    }
    for (const { path, toggle } of findRenderedFiles()) {
      if (handledPaths.has(path)) continue;
      handledPaths.add(path);
      if (regex.test(path) && setting.isOn(toggle) !== shouldBeOn) toggle.click();
    }
  }

  function findRenderedFiles() {
    return [...document.querySelectorAll(FILE_HEADERS)]
      .map((header) => ({ path: readPath(header), toggle: setting.findToggle(header) }))
      .filter(({ path, toggle }) => path && toggle);
  }
}
