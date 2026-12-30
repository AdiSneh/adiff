const TYPING_DELAY_MS = 200;

const searchForm = document.querySelector("#search");
const queryInput = document.querySelector("#query");
const searchStatus = searchForm.querySelector("output");
const fileFilterToggles = searchForm.querySelectorAll(".file-filter button");
let fileFilter;
let typingTimer;
let latestSearch;
let pageConnection;

queryInput.value = localStorage.getItem("query") ?? "";
// Selected so that typing replaces the last search, as in the browser's own find bar.
queryInput.select();
setUpRegexToggles(searchForm, () => runSearch(0));
setFileFilter(localStorage.getItem("file-filter") ?? "");
searchSelectedText();

queryInput.addEventListener("input", searchAfterTyping);
patternInput.addEventListener("input", searchFilteredFiles);
for (const toggle of fileFilterToggles) {
  toggle.addEventListener("click", () => {
    setFileFilter(toggle.value === fileFilter ? "" : toggle.value);
    queryInput.focus();
    runSearch(0);
  });
}
queryInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  runSearch(event.shiftKey ? -1 : 1);
});
searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runSearch(Number(event.submitter.value));
});

async function searchSelectedText() {
  const savedQuery = queryInput.value;
  const text = await sendToTab({ action: "read-selection" });
  const hasTyped = queryInput.value !== savedQuery;
  // Pages without the content script answer with an error object.
  if (!text || typeof text !== "string" || hasTyped) return;
  queryInput.value = isOn(searchForm, "use-regex") ? escapeRegex(text) : text;
  queryInput.select();
  runSearch(0);
}

// RegExp.escape also escapes letters and spaces, which would be unreadable in the search field.
function escapeRegex(text) {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function setFileFilter(filter) {
  fileFilter = filter;
  localStorage.setItem("file-filter", filter);
  for (const toggle of fileFilterToggles) toggle.ariaPressed = String(toggle.value === filter);
}

function searchAfterTyping() {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => runSearch(0), TYPING_DELAY_MS);
}

function searchFilteredFiles() {
  if (fileFilter && queryInput.value) searchAfterTyping();
}

async function runSearch(step) {
  clearTimeout(typingTimer);
  const currentSearch = Symbol();
  latestSearch = currentSearch;
  localStorage.setItem("query", queryInput.value);
  if (fileFilter) localStorage.setItem("pattern", patternInput.value);
  let query;
  try {
    query = { ...readRegex(searchForm), fileFilter: readFileFilter() };
  } catch (error) {
    searchStatus.value = error.message;
    return;
  }
  searchStatus.value = "Searching…";
  await connectToPage();
  const result = await sendToTab({ ...query, action: "search", step });
  if (latestSearch === currentSearch) searchStatus.value = describeSearch(result);
}

// An empty Files pattern doesn't filter, since it would otherwise exclude every file.
function readFileFilter() {
  if (!fileFilter || !patternInput.value || !queryInput.value) return null;
  return { ...readRegex(filesForm), isExcluding: fileFilter === "exclude" };
}

// Closing the popup drops this connection, which tells the page to clear its highlights.
async function connectToPage() {
  if (pageConnection) return;
  const tab = await findActiveTab();
  pageConnection = chrome.tabs.connect(tab.id);
  pageConnection.onDisconnect.addListener(() => {
    // Reading lastError stops Chrome from logging an error on pages without the content script.
    void chrome.runtime.lastError;
    pageConnection = null;
  });
}

function describeSearch(result) {
  if (!result) return "";
  if (result.error) return result.error;
  return result.count === 0 ? "No matches" : `${result.position} of ${result.count}`;
}
