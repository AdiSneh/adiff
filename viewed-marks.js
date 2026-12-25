// While an update may still be on its way to GitHub, it wins over what GitHub reports.
const RECENT_UPDATE_DURATION = 30_000;
const UPDATE_PREFIX = "changed:";
const SYNC_PREFIX = "synced:";

let pendingMarkChanges = Promise.resolve();

function buildContentPrefix(repo, pullNumber) {
  return `viewed:${repo}#${pullNumber}:`;
}

// Each change seen has its own key, and a file is viewed on every page whose changes were all seen.
function buildChangeKeys({ contentPrefix, changes }, diffId) {
  return (changes.get(diffId) ?? []).map((change) => `${contentPrefix}${diffId}@${change}`);
}

function buildUpdateKey(contentPrefix, diffId) {
  return `${UPDATE_PREFIX}${contentPrefix}${diffId}`;
}

// Exists once GitHub has the mark too, so that a missing one there means it was removed.
function buildSyncKey(contentPrefix, diffId, { change }) {
  return `${SYNC_PREFIX}${contentPrefix}${diffId}@${change}`;
}

function buildWholePage(page, latest) {
  return { ...page, latest, changes: latest.changes };
}

function isFileViewed(page, diffId, storedKeys) {
  const keys = buildChangeKeys(page, diffId);
  return keys.length > 0 && keys.every((key) => storedKeys.has(key));
}

async function loadStoredKeys() {
  return new Set(await chrome.storage.local.getKeys());
}

function queueMarkChange(change) {
  pendingMarkChanges = pendingMarkChanges.then(change).catch(console.warn);
  return pendingMarkChanges;
}

// Returns whether the file's mark on the whole pull request, the one GitHub keeps, is affected.
async function saveViewed(page, diffId, isNowViewed) {
  const keys = buildChangeKeys(page, diffId);
  const storedKeys = await loadStoredKeys();
  const wholePage = buildWholePage(page, page.latest);
  const isAffected = isNowViewed
    ? isFileViewed(wholePage, diffId, new Set([...storedKeys, ...keys]))
    : isFileViewed(wholePage, diffId, storedKeys);
  const update = isAffected ? { [buildUpdateKey(page.contentPrefix, diffId)]: Date.now() } : {};

  if (isNowViewed) {
    await chrome.storage.local.set({ ...buildMarks(keys), ...update });
  } else {
    const file = page.latest.files.get(diffId);
    const syncKeys = file ? [buildSyncKey(page.contentPrefix, diffId, file)] : [];
    chrome.storage.local.set(update);
    await chrome.storage.local.remove([...keys, ...syncKeys]);
  }
  return isAffected;
}

function buildMarks(keys) {
  return Object.fromEntries(keys.map((key) => [key, true]));
}

async function loadRecentIds({ contentPrefix, changes }) {
  const updateKeys = [...(await loadStoredKeys())].filter((key) => key.startsWith(UPDATE_PREFIX));
  const updateTimes = await chrome.storage.local.get(updateKeys);
  const isRecent = (key) => Date.now() - updateTimes[key] < RECENT_UPDATE_DURATION;
  await chrome.storage.local.remove(updateKeys.filter((key) => !isRecent(key)));
  const recentKeys = new Set(updateKeys.filter(isRecent));
  return [...changes.keys()].filter((diffId) =>
    recentKeys.has(buildUpdateKey(contentPrefix, diffId)),
  );
}
