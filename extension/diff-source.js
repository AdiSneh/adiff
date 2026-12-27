const loadedDiffs = new Map();

function loadDiff(page) {
  const key = buildDiffUrls(page, "diff").join();
  if (!loadedDiffs.has(key)) loadedDiffs.set(key, fetchDiff(page));
  return loadedDiffs.get(key);
}

function fetchDiff(page) {
  return fetchPageDiff(page, "diff");
}

function fetchPatches(page) {
  return fetchPageDiff(page, "patch");
}

async function fetchPageDiff(page, format) {
  const diff = await fetchFirstDiff(buildDiffUrls(page, format));
  const head = findPullRequestHead(page);
  if (diff || !head) return diff;
  // After a merge commit the base branch has every change, so compare with where it was before.
  const base = await fetchBaseCommit(page);
  return fetchFirstDiff([`/${page.repo}/compare/${base}...${head}.${format}`]);
}

function buildDiffUrls(page, format) {
  return buildDiffPaths(page).map((path) => `/${page.repo}/${path}.${format}`);
}

function buildDiffPaths(page) {
  const head = findPullRequestHead(page);
  if (head) return buildPullRequestPaths(head);
  const { range } = page;
  return [range.includes("..") ? `compare/${range}` : `commit/${range}`];
}

// Some pages show the whole pull request, or all of it up to a commit: BASE..<sha> and files/<sha>.
function findPullRequestHead({ pullNumber, view, range }) {
  if (!range) return `refs/pull/${pullNumber}/head`;
  const [start, end] = range.split("..");
  if (start === "BASE") return end;
  return view === "files" && !end ? start : null;
}

// Without a base, GitHub compares with the default branch, which also works once the base is deleted.
function buildPullRequestPaths(head) {
  const baseLink = document.querySelector('a[data-component="BranchName"], .base-ref a');
  const base = baseLink?.pathname.match(/^\/[^/]+\/[^/]+\/tree\/(.+)$/)?.[1];
  return base ? [`compare/${base}...${head}`, `compare/${head}`] : [`compare/${head}`];
}

async function fetchBaseCommit({ repo, pullNumber }) {
  const response = await fetch(`/${repo}/pull/${pullNumber}/commits`);
  const commit = (await response.text()).match(/"baseSha":"([0-9a-f]{40})"/)?.[1];
  if (!commit) throw new Error("Couldn't find this pull request's base commit.");
  return commit;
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
