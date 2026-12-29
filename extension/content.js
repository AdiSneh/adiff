new MutationObserver(syncPage).observe(document.body, {
  childList: true,
  subtree: true,
  attributeFilter: ["aria-pressed"],
});
document.addEventListener("click", handleHeaderClick, { capture: true });
document.addEventListener("click", trackGitHubViewedClick, { capture: true });
document.addEventListener("click", handleTreeClick, { capture: true });
document.addEventListener("change", syncPage);
document.addEventListener("click", syncSearch);
window.addEventListener("resize", syncSearch);
chrome.storage.onChanged.addListener(applyStoredChanges);
chrome.storage.onChanged.addListener(applyChangesToGitHubButtons);
document.addEventListener("visibilitychange", refreshLatestFiles);
syncPage();

function syncPage() {
  syncPullRequest();
  syncCommitButtons();
  syncTreeCheckboxes();
  syncLineCounts();
  syncViewedCount();
  recordShownLines();
  syncSearch();
}
