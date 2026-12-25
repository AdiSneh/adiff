const FILE_TREE_LINKS = '[role="tree"][aria-label="File Tree"] a[href*="#diff-"]';
const TREE_CHECKBOX = "file-tree-viewed";

function syncTreeCheckboxes() {
  if (!commit && !pullRequest) {
    for (const checkbox of document.querySelectorAll(`.${TREE_CHECKBOX}`)) checkbox.remove();
    return;
  }
  for (const link of document.querySelectorAll(FILE_TREE_LINKS)) {
    const row = findTreeRow(link);
    const diffId = readDiffId(row);
    if (!diffId) continue;
    const checkbox = row.querySelector(`.${TREE_CHECKBOX}`) ?? addTreeCheckbox(link);
    updateAttribute(checkbox, "aria-checked", String(readViewedState(diffId) ?? "mixed"));
  }
}

function findTreeRow(element) {
  return element.closest('[role="treeitem"]');
}

function readViewedState(diffId) {
  return hasGitHubControl(diffId)
    ? pullRequest.viewedStates.get(diffId)
    : commit?.viewedIds.has(diffId);
}

function addTreeCheckbox(link) {
  const checkbox = document.createElement("button");
  checkbox.type = "button";
  checkbox.className = TREE_CHECKBOX;
  checkbox.tabIndex = -1;
  checkbox.title = "Viewed";
  checkbox.setAttribute("role", "checkbox");
  checkbox.setAttribute("aria-label", "Viewed");
  (link.closest(".PRIVATE_TreeView-item-content") ?? link).append(checkbox);
  return checkbox;
}

function handleTreeClick(event) {
  const checkbox = event.target.closest(`.${TREE_CHECKBOX}`);
  if (!checkbox) return;
  event.preventDefault();
  event.stopPropagation();
  const row = findTreeRow(checkbox);
  const diffId = readDiffId(row);
  if (hasGitHubControl(diffId)) {
    togglePullRequestViewed(diffId, row.querySelector('a[href*="#diff-"]'));
  } else if (commit) {
    toggleCommitViewed(diffId);
  }
}
