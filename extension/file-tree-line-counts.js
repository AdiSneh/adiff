const LINE_COUNTS = "file-tree-line-counts";

let lineCounts = null;

function syncLineCounts() {
  if (lineCounts?.pagePath !== location.pathname) lineCounts = null;
  const page = readDiffPage();
  for (const link of document.querySelectorAll(FILE_TREE_LINKS)) {
    if (page) lineCounts ??= startLineCounts(page);
    const row = findTreeRow(link);
    const label = row.querySelector(`.${LINE_COUNTS}`);
    const { added = 0, deleted = 0 } = lineCounts?.files.get(readDiffId(row)) ?? {};
    if (added + deleted > 0) showLineCounts(label ?? addLineCounts(link), added, deleted);
    else label?.remove();
  }
}

function startLineCounts(page) {
  const loading = { pagePath: location.pathname, files: new Map() };
  loadLineCounts(page).then((files) => {
    loading.files = files;
    syncPage();
  }, console.warn);
  return loading;
}

async function loadLineCounts(page) {
  if (!page.range) return (await loadLatestFiles(page)).lineCounts;
  return countChangedLines(await loadDiff(page));
}

async function countChangedLines(diff) {
  const entries = await Promise.all(
    splitDiffFiles(diff).map(async ({ path, hunks }) => {
      const rows = hunks.flatMap((hunk) => hunk.split("\n").slice(1));
      const added = rows.filter((row) => row.startsWith("+")).length;
      const deleted = rows.filter((row) => row.startsWith("-")).length;
      return [await hashDiffId(path), { added, deleted }];
    }),
  );
  return new Map(entries);
}

function addLineCounts(link) {
  const label = document.createElement("span");
  label.className = LINE_COUNTS;
  const statusIcon = link.querySelector(".ActionList-item-visual--trailing");
  if (statusIcon) {
    statusIcon.prepend(label);
  } else {
    const content = link.closest(".PRIVATE_TreeView-item-content") ?? link;
    content.insertBefore(label, content.querySelector(`.${TREE_CHECKBOX}`));
  }
  return label;
}

// The stylesheet draws the counts from these attributes, like GitHub's: without a side that's zero.
function showLineCounts(label, added, deleted) {
  updateCount(label, "data-added", "+", added);
  updateCount(label, "data-deleted", "-", deleted);
}

function updateCount(label, name, sign, count) {
  if (count > 0) updateAttribute(label, name, sign + count.toLocaleString("en-US"));
  else label.removeAttribute(name);
}
