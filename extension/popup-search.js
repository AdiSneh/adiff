const TYPING_DELAY_MS = 200;

const searchForm = document.querySelector("#search");
const queryInput = document.querySelector("#query");
const searchStatus = searchForm.querySelector("output");
let typingTimer;
let latestSearch;
let pageConnection;

queryInput.value = localStorage.getItem("query") ?? "";
setUpRegexToggles(searchForm, () => runSearch(0));

queryInput.addEventListener("input", () => {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => runSearch(0), TYPING_DELAY_MS);
});
queryInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  runSearch(event.shiftKey ? -1 : 1);
});
searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runSearch(Number(event.submitter.value));
});

async function runSearch(step) {
  clearTimeout(typingTimer);
  const currentSearch = Symbol();
  latestSearch = currentSearch;
  localStorage.setItem("query", queryInput.value);
  let regex;
  try {
    regex = readRegex(searchForm);
  } catch (error) {
    searchStatus.value = error.message;
    return;
  }
  searchStatus.value = "Searching…";
  await connectToPage();
  const result = await sendToTab({ ...regex, action: "search", step });
  if (latestSearch === currentSearch) searchStatus.value = describeSearch(result);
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
