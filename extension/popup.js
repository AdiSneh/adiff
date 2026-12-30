const ACTION_RESULTS = {
  collapse: "collapsed",
  expand: "expanded",
  "mark-viewed": "marked as viewed",
  "unmark-viewed": "unmarked",
  "collapse-viewed": "collapsed",
  "expand-unviewed": "expanded",
};
const VIEWED_FILTERS = { "collapse-viewed": "viewed", "expand-unviewed": "unviewed" };

const filesForm = document.querySelector("#files");
const patternInput = document.querySelector("#pattern");
const filesStatus = filesForm.querySelector("output");
let latestAction;

patternInput.value = localStorage.getItem("pattern") ?? "";
setUpRegexToggles(filesForm, () => searchFilteredFiles());

filesForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const currentAction = Symbol();
  latestAction = currentAction;
  filesStatus.value = "Working…";
  const status = await applyToFiles(event.submitter.value);
  if (latestAction === currentAction) filesStatus.value = status;
});

async function applyToFiles(action) {
  let regex;
  try {
    regex = readRegex(filesForm);
  } catch (error) {
    return error.message;
  }
  localStorage.setItem("pattern", patternInput.value);

  const result = await sendToTab({ ...regex, action });
  // Chrome reads the popup from disk right away, but runs the old page scripts until a reload.
  // Old scripts answer with a boolean, or not at all.
  if (typeof result !== "object") {
    return "Adiff was updated. Reload it in chrome://extensions, then refresh this page.";
  }
  if (!result) return describeMissingToggles(action);
  return result.error ?? describeResult(action, result);
}

function describeResult(action, { count, matchCount, changedCount, isPartial }) {
  if (matchCount === 0) return "No files match this pattern";
  const filter = VIEWED_FILTERS[action];
  if (count === 0 && !isPartial) {
    return filter === "unviewed" ? "All matching files are viewed" : "No matching files are viewed";
  }
  const result = ACTION_RESULTS[action];
  const noun = count === 1 ? "file" : "files";
  const total = `${count} ${filter ? `${filter} ` : ""}${noun} ${result}`;
  if (isPartial) return `${total} so far, the rest will follow as you scroll`;
  // The page can't always tell how many files it changed.
  if ((changedCount ?? count) === count) return total;

  const matches = `${filter ?? "matching"} ${noun}`;
  if (changedCount > 0) return `${changedCount} of ${count} ${matches} ${result}`;
  const state = action === "mark-viewed" ? "viewed" : result;
  return count === 1
    ? `The ${matches} was already ${state}`
    : `All ${count} ${matches} were already ${state}`;
}

function describeMissingToggles(action) {
  return /-(un)?viewed$/.test(action)
    ? "No Viewed checkboxes found. Open a pull request's files while signed in."
    : "No changed files found on this page.";
}

async function findActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(message) {
  const tab = await findActiveTab();
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    const error = "Can't reach this page. Open a GitHub page, or refresh it if it's already open.";
    return { error };
  }
}
