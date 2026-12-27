const filesForm = document.querySelector("#files");
const patternInput = document.querySelector("#pattern");
const filesStatus = filesForm.querySelector("output");

patternInput.value = localStorage.getItem("pattern") ?? "";
setUpRegexToggles(filesForm, () => searchFilteredFiles());

filesForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  filesStatus.value = await applyToFiles(event.submitter.value);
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
  if (result === undefined) {
    return "Adiff was updated. Reload it in chrome://extensions, then refresh this page.";
  }
  if (result.error) return result.error;
  return result ? "" : describeMissingToggles(action);
}

function describeMissingToggles(action) {
  return action.endsWith("-viewed")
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
