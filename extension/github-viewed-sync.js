const SYNC_NOTICE = "github-chrome-extension-notice";
const SYNC_NOTICE_DURATION = 10_000;
const LATEST_FILES_LIFETIME = 10 * 60_000;
const LATEST_FILES_LIFETIME_IN_BACKGROUND = 60_000;

const pendingUpdates = new Map();
let latestFiles = null;

function isSignedIn() {
  return Boolean(document.querySelector('meta[name="user-login"]')?.content);
}

async function changeViewed(page, diffId, isNowViewed) {
  // Until the page's changes are known, the mark belongs to this page alone.
  const pageKey = page.pagePrefix + diffId;
  if (!page.changes.has(diffId)) {
    queueMarkChange(() =>
      isNowViewed
        ? chrome.storage.local.set({ [pageKey]: true })
        : chrome.storage.local.remove(pageKey),
    );
  }
  const loadedPage = page.isLoaded ? page : await loadPage(page);
  if (loadedPage.changes.size === 0 && isSignedIn()) {
    showUpdateNotice(new Error("this page's diff didn't load"));
  }
  if (!loadedPage.changes.has(diffId)) return;

  const isWholeFileAffected = await queueMarkChange(async () => {
    const isAffected = await saveViewed(loadedPage, diffId, isNowViewed);
    await chrome.storage.local.remove(pageKey);
    return isAffected;
  });
  if (isWholeFileAffected) queueGitHubUpdate(loadedPage, diffId, isNowViewed);
}

async function importGitHubMarks(page) {
  if (!isSignedIn()) return;
  try {
    await Promise.all(pendingUpdates.values());
    const [viewedStates, latest] = await Promise.all([
      fetchViewedStates(buildAllChangesUrl(page)),
      loadLatestFiles(page),
    ]);
    if (viewedStates.length === 0) throw new Error("GitHub's page lists no Viewed marks");
    await reconcileWithGitHub(buildWholePage(page, latest), viewedStates);
  } catch (error) {
    showSyncNotice("Couldn't load your Viewed marks from GitHub.", error);
  }
}

async function reconcileWithGitHub(wholePage, viewedStates) {
  await pendingMarkChanges;
  const { contentPrefix, latest } = wholePage;
  const recentIds = new Set(await loadRecentIds(wholePage));
  const storedKeys = await loadStoredKeys();
  const addedKeys = [];
  const removedKeys = [];
  const unsentIds = [];
  for (const [diffId, isViewedOnGitHub] of viewedStates) {
    if (!latest.files.has(diffId)) continue;
    const syncKey = buildSyncKey(contentPrefix, diffId, latest.files.get(diffId));
    const keys = [...buildChangeKeys(wholePage, diffId), syncKey];
    const isUnsent = isFileViewed(wholePage, diffId, storedKeys) !== isViewedOnGitHub;
    if (recentIds.has(diffId)) {
      if (isUnsent) unsentIds.push(diffId);
    } else if (isViewedOnGitHub) {
      addedKeys.push(...keys.filter((key) => !storedKeys.has(key)));
    } else if (storedKeys.has(syncKey)) {
      removedKeys.push(...keys);
    } else if (isUnsent) {
      unsentIds.push(diffId);
    }
  }
  await Promise.all([
    chrome.storage.local.set(buildMarks(addedKeys)),
    chrome.storage.local.remove(removedKeys),
  ]);
  for (const diffId of unsentIds) {
    if (pendingUpdates.has(contentPrefix + diffId)) continue;
    queueGitHubUpdate(wholePage, diffId, isFileViewed(wholePage, diffId, storedKeys));
  }
}

function queueGitHubUpdate(page, diffId, isNowViewed) {
  if (!isSignedIn()) return;
  const fileKey = page.contentPrefix + diffId;
  const previousUpdate = pendingUpdates.get(fileKey) ?? Promise.resolve();
  const update = previousUpdate
    .then(() => updateGitHubMark(page, diffId, isNowViewed))
    .catch(showUpdateNotice)
    .finally(() => {
      if (pendingUpdates.get(fileKey) === update) pendingUpdates.delete(fileKey);
    });
  pendingUpdates.set(fileKey, update);
}

async function updateGitHubMark(page, diffId, isNowViewed) {
  const latest = await loadLatestFiles(page);
  const file = latest.files.get(diffId);
  const wholePage = buildWholePage(page, latest);
  const isUpToDate = async () =>
    isFileViewed(wholePage, diffId, await loadStoredKeys()) === isNowViewed;
  if (!file || !(await isUpToDate())) return;

  await deliverViewedMark(page, { diffId, path: file.path, isNowViewed });
  if (isNowViewed && (await isUpToDate())) {
    await chrome.storage.local.set({ [buildSyncKey(page.contentPrefix, diffId, file)]: true });
  }
}

// Another tab may have made the same change already, which GitHub can answer with an error.
async function deliverViewedMark(page, { diffId, path, isNowViewed }) {
  try {
    await sendViewedMark(page, path, isNowViewed);
  } catch {
    const viewedStates = new Map(await fetchViewedStates(buildAllChangesUrl(page)));
    if (viewedStates.get(diffId) !== isNowViewed) await sendViewedMark(page, path, isNowViewed);
  }
}

function buildAllChangesUrl({ repo, pullNumber }) {
  return `/${repo}/pull/${pullNumber}/changes`;
}

// GitHub forgets a mark once the file changes, so the changes seen are saved here right away.
async function saveGitHubClick(page, diffId, isNowViewed) {
  const latest = await page.latestLoading;
  const file = latest.files.get(diffId);
  if (!file) return;
  await queueMarkChange(async () => {
    await saveViewed(buildWholePage(page, latest), diffId, isNowViewed);
    if (!isNowViewed) return;
    await chrome.storage.local.set({ [buildSyncKey(page.contentPrefix, diffId, file)]: true });
  });
}

// The same request as GitHub's own Viewed button, which has no public API.
async function sendViewedMark({ repo, pullNumber }, path, isNowViewed) {
  const response = await fetch(`/${repo}/pull/${pullNumber}/file_review`, {
    method: isNowViewed ? "POST" : "DELETE",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "GitHub-Is-React": "true",
      "GitHub-Verified-Fetch": "true",
      "X-Fetch-Nonce": document.querySelector('meta[name="fetch-nonce"]')?.content ?? "",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: JSON.stringify(isNowViewed ? { path, viewed: "viewed" } : { path, _method: "delete" }),
    redirect: "error",
    keepalive: true,
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
}

function loadLatestFiles({ repo, pullNumber }) {
  const pullRequestKey = `${repo}#${pullNumber}`;
  const isFresh =
    latestFiles?.pullRequestKey === pullRequestKey &&
    performance.now() - latestFiles.loadedAt < LATEST_FILES_LIFETIME;
  if (!isFresh) {
    const loading = fetchLatestFiles({ repo, pullNumber });
    latestFiles = { pullRequestKey, loadedAt: performance.now(), loading };
    loading.catch(() => (latestFiles = null));
  }
  return latestFiles.loading;
}

async function fetchLatestFiles(page) {
  const [diff, patches] = await Promise.all([
    fetchDiff(page),
    fetchPatches(page).catch((error) => {
      console.warn("GitHub Chrome Extension can't list this pull request's commits:", error);
      return "";
    }),
  ]);
  const [files, lineCounts, commits] = await Promise.all([
    parseFiles(diff),
    countChangedLines(diff),
    parseCommits(patches),
  ]);
  return { files, lineCounts, commits, changes: mapChanges(files, commits, commits) };
}

// A push is most likely noticed after coming back to the tab.
function refreshLatestFiles() {
  if (document.hidden || !latestFiles) return;
  const age = performance.now() - latestFiles.loadedAt;
  if (age > LATEST_FILES_LIFETIME_IN_BACKGROUND) latestFiles = null;
}

function showUpdateNotice(error) {
  showSyncNotice(
    `Couldn't update Viewed on GitHub (${error.message}). The change is only in this browser.`,
    error,
  );
}

function showSyncNotice(message, error) {
  console.warn(`GitHub Chrome Extension: ${message}`, error);
  document.querySelector(`.${SYNC_NOTICE}`)?.remove();
  const notice = document.createElement("div");
  notice.className = SYNC_NOTICE;
  notice.setAttribute("role", "alert");
  notice.textContent = message;
  document.documentElement.append(notice);
  setTimeout(() => notice.remove(), SYNC_NOTICE_DURATION);
}
