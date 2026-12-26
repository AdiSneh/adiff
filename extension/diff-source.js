const loadedDiffs = new Map();

function loadDiff(page) {
  const key = buildDiffUrls(page).join();
  if (!loadedDiffs.has(key)) loadedDiffs.set(key, fetchDiff(page));
  return loadedDiffs.get(key);
}

function fetchDiff(page) {
  return fetchFirstDiff(buildDiffUrls(page));
}

function fetchPatches(page) {
  return fetchFirstDiff(buildDiffUrls(page).map((url) => url.replace(/\.diff$/, ".patch")));
}

function buildDiffUrls(page) {
  return buildDiffPaths(page).map((path) => `/${page.repo}/${path}.diff`);
}

function buildDiffPaths({ pullNumber, view, range }) {
  const [start, end] = range?.split("..") ?? [];
  if (!range) return buildPullRequestPaths(`refs/pull/${pullNumber}/head`);
  // BASE..<sha> and files/<sha> show the whole pull request up to that commit.
  if (start === "BASE") return buildPullRequestPaths(end);
  if (view === "files" && !end) return buildPullRequestPaths(start);
  return [end ? `compare/${range}` : `commit/${range}`];
}

// Without a base, GitHub compares with the default branch, which also works once the base is deleted.
function buildPullRequestPaths(head) {
  const baseLink = document.querySelector('a[data-component="BranchName"], .base-ref a');
  const base = baseLink?.pathname.match(/^\/[^/]+\/[^/]+\/tree\/(.+)$/)?.[1];
  return base ? [`compare/${base}...${head}`, `compare/${head}`] : [`compare/${head}`];
}

async function fetchFirstDiff(urls) {
  let status;
  for (const url of urls) {
    const response = await fetch(url);
    if (response.ok) return response.text();
    status = response.status;
  }
  throw new Error(`GitHub returned ${status} for this page's diff`);
}

function splitDiffFiles(diff) {
  return diff
    .split(/^diff --git /m)
    .slice(1)
    .map((file) => {
      const [header, ...hunks] = file.split("\n@@ ");
      return { header, hunks, path: parseNewPath(header) };
    });
}

function parseNewPath(header) {
  const renamedPath = header.match(/^(?:rename|copy) to (.+)$/m)?.[1];
  if (renamedPath) return renamedPath;
  // Without a rename the first line is "a/<path> b/<path>", so its second half names the file.
  const [paths] = header.split("\n", 1);
  return paths.slice((paths.length + 1) / 2 + "b/".length);
}
