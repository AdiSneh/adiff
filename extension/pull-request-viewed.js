const ALL_CHANGES_PAGE = /^\/([^/]+\/[^/]+)\/pull\/(\d+)\/(?:files|changes)\/?$/;

let pullRequest = null;
let isCorrecting = false;

function syncPullRequest() {
  if (pullRequest?.pagePath !== location.pathname) pullRequest = null;
  const match = location.pathname.match(ALL_CHANGES_PAGE);
  if (!match) return;

  const headers = [...document.querySelectorAll(FILE_HEADERS)];
  const files = headers
    .map((header) => ({ diffId: readDiffId(header), toggle: findGitHubViewedToggle(header) }))
    .filter(({ diffId }) => diffId);
  if (headers.length > 0 && files.every(({ toggle }) => !toggle)) pullRequest = null;
  else if (headers.length > 0) pullRequest ??= loadPullRequest(match);
  if (!pullRequest) return;

  for (const { diffId, toggle } of files) {
    if (toggle) {
      pullRequest.uncontrolledIds.delete(diffId);
      pullRequest.viewedStates.set(diffId, isViewed(toggle));
      applyRequestedState(diffId, toggle);
    } else {
      pullRequest.uncontrolledIds.add(diffId);
      pullRequest.viewedStates.delete(diffId);
    }
  }
}

function findGitHubViewedToggle(header) {
  const container = header.closest(FILE_CONTAINERS) ?? header;
  return [...container.querySelectorAll(VIEWED_TOGGLES)].find(
    (toggle) => !toggle.classList.contains(VIEWED_BUTTON),
  );
}

function loadPullRequest([, repo, pullNumber]) {
  const loading = {
    repo,
    pullNumber,
    pagePath: location.pathname,
    contentPrefix: buildContentPrefix(repo, pullNumber),
    latestLoading: loadLatestFiles({ repo, pullNumber }),
    paths: new Map(),
    viewedStates: new Map(),
    requestedStates: new Map(),
    uncontrolledIds: new Set(),
  };
  const statesLoading = loadCurrentStates(location.href);
  statesLoading.then((states) => {
    for (const [diffId, isViewedOnGitHub, path] of states) {
      loading.paths.set(diffId, path);
      if (!loading.viewedStates.has(diffId)) loading.viewedStates.set(diffId, isViewedOnGitHub);
    }
    syncPage();
  }, console.warn);
  loading.correcting = correctGitHubButtons(loading, statesLoading).catch(console.warn);
  return loading;
}

// GitHub draws a page it has shown before from memory, and never updates its buttons from elsewhere.
async function correctGitHubButtons(loading, statesLoading) {
  const page = buildWholePage(loading, await loading.latestLoading);
  await requestStoredStates(page, await loadRecentIds(page));

  const states = await statesLoading;
  await reconcileWithGitHub(page, states);
  for (const [diffId, isViewedOnGitHub] of states) {
    if (!page.changes.has(diffId)) requestCorrection(page, diffId, isViewedOnGitHub);
  }
  await requestStoredStates(
    page,
    states.map(([diffId]) => diffId).filter((diffId) => page.changes.has(diffId)),
  );
}

async function applyChangesToGitHubButtons(changes) {
  if (!pullRequest) return;
  const page = buildWholePage(pullRequest, await pullRequest.latestLoading);
  const changedIds = [...page.latest.files]
    .filter(
      ([diffId, file]) =>
        buildUpdateKey(page.contentPrefix, diffId) in changes ||
        buildSyncKey(page.contentPrefix, diffId, file) in changes,
    )
    .map(([diffId]) => diffId);
  if (changedIds.length > 0) await requestStoredStates(page, changedIds);
}

async function requestStoredStates(page, diffIds) {
  await pendingMarkChanges;
  const storedKeys = await loadStoredKeys();
  for (const diffId of diffIds) {
    requestCorrection(page, diffId, isFileViewed(page, diffId, storedKeys));
  }
  syncPage();
}

function requestCorrection({ requestedStates, viewedStates }, diffId, shouldBeViewed) {
  if (requestedStates.get(diffId)?.isCorrection === false) return;
  requestedStates.set(diffId, { shouldBeViewed, isCorrection: true });
  viewedStates.set(diffId, shouldBeViewed);
}

async function loadCurrentStates(url) {
  await Promise.all(pendingUpdates.values());
  return fetchViewedStates(url);
}

function trackGitHubViewedClick({ target }) {
  const toggle = pullRequest && !isCorrecting && target.closest(VIEWED_TOGGLES);
  const file = toggle && toggle.closest(FILE_CONTAINERS);
  if (!file || toggle.classList.contains(VIEWED_BUTTON)) return;
  const diffId = readDiffId(file);
  // During a click, a checkbox already has its new state and a button still has its old one.
  const isNowViewed = toggle.matches("input") ? isViewed(toggle) : !isViewed(toggle);
  saveGitHubClick(pullRequest, diffId, isNowViewed).catch(console.warn);
}

// Files GitHub hasn't rendered have no Viewed control to read, but the page's embedded data lists them.
async function fetchViewedStates(url) {
  const response = await fetch(url, { cache: "no-store" });
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  const files = [];
  for (const script of page.querySelectorAll('script[type="application/json"]')) {
    JSON.parse(script.textContent, (_key, value) => {
      if (typeof value?.markedAsViewed === "boolean" && value.path) {
        files.push(value);
      }
      return value;
    });
  }
  return Promise.all(
    files.map(async ({ path, markedAsViewed }) => [await hashDiffId(path), markedAsViewed, path]),
  );
}

function hasGitHubControl(diffId) {
  return pullRequest !== null && !pullRequest.uncontrolledIds.has(diffId);
}

function togglePullRequestViewed(diffId, treeLink) {
  pullRequest.requestedStates.set(diffId, {
    shouldBeViewed: !pullRequest.viewedStates.get(diffId),
    isCorrection: false,
  });
  const header = findHeader(diffId);
  if (header) applyRequestedState(diffId, findGitHubViewedToggle(header));
  else treeLink.click();
}

async function markUnrenderedFile(page, diffId, isNowViewed) {
  if (page.viewedStates.get(diffId) === isNowViewed) return;
  page.requestedStates.set(diffId, { shouldBeViewed: isNowViewed, isCorrection: true });
  page.viewedStates.set(diffId, isNowViewed);

  // A file missing from the diff has no changes to save a mark for.
  if (!page.changes.has(diffId)) {
    await deliverViewedMark(page, { diffId, path: page.paths.get(diffId), isNowViewed });
    return;
  }
  await queueMarkChange(() => saveViewed(page, diffId, isNowViewed));
  queueGitHubUpdate(page, diffId, isNowViewed);
}

function applyRequestedState(diffId, toggle) {
  if (!toggle || !pullRequest.requestedStates.has(diffId)) return;
  const { shouldBeViewed, isCorrection } = pullRequest.requestedStates.get(diffId);
  pullRequest.requestedStates.delete(diffId);
  if (isViewed(toggle) === shouldBeViewed) return;
  isCorrecting = isCorrection;
  toggle.click();
  isCorrecting = false;
}
