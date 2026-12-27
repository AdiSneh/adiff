const NO_LATEST_FILES = { files: new Map(), commits: [], changes: new Map() };

async function loadPage(page) {
  const [files, latest] = await Promise.all([
    loadFiles(page),
    loadLatestFiles(page).catch(() => NO_LATEST_FILES),
  ]);
  const changes = mapChanges(files, latest.commits, selectCommits(page, latest.commits));
  return { ...page, latest, changes, isLoaded: true };
}

async function loadFiles(page) {
  try {
    return await parseFiles(await loadDiff(page));
  } catch (error) {
    console.warn("GitHub Chrome Extension can't read this page's diff:", error);
    return new Map();
  }
}

// The commits a page shows, or none when the pull request doesn't list them, as with merge commits.
function selectCommits({ view, range }, commits) {
  const [start, end] = range.split("..");
  const findIndex = (sha) => commits.findIndex((commit) => commit.sha.startsWith(sha));
  const lastIndex = findIndex(end ?? start);
  if (lastIndex === -1) return [];
  if (start === "BASE" || (view === "files" && !end)) return commits.slice(0, lastIndex + 1);
  if (!end) return [commits[lastIndex]];
  const startIndex = findIndex(start);
  return startIndex === -1 ? [] : commits.slice(startIndex + 1, lastIndex + 1);
}

function mapChanges(files, commits, shownCommits) {
  return new Map(
    [...files].map(([diffId, { change }]) => {
      const commitChanges =
        shownCommits.length > 0
          ? listCommitChanges(shownCommits, diffId)
          : splitChange(change, listCommitChanges(commits, diffId));
      return [diffId, listChanges(change, commitChanges)];
    }),
  );
}

function listCommitChanges(commits, diffId) {
  return commits.flatMap((commit) => commit.files.get(diffId)?.change ?? []);
}

// Finds the consecutive commits' changes that together make up a wider one.
function splitChange(change, commitChanges) {
  const [start, end] = change.split("..");
  const startIndex = commitChanges.findIndex((commitChange) => commitChange.startsWith(start));
  const endIndex = commitChanges.findLastIndex((commitChange) => commitChange.endsWith(end));
  const changes = startIndex === -1 ? [] : commitChanges.slice(startIndex, endIndex + 1);
  const edits = changes.filter(isEdit);
  const isConsecutive = edits.every(
    (edit, i) => i === 0 || edit.startsWith(edits[i - 1].split("..")[1]),
  );
  return isConsecutive ? changes : [];
}

function isEdit(change) {
  return change.includes("..");
}

// Merges and renames leave gaps between commits, so the page's whole diff then counts as one more change.
function listChanges(pageChange, commitChanges) {
  if (!isEdit(pageChange)) return [...new Set([...commitChanges, pageChange])];
  const [start, end] = pageChange.split("..");
  const edits = commitChanges.filter(isEdit);
  const contents = [start, ...edits.flatMap((edit) => edit.split("..")), end];
  const hasGap = contents.some((content, i) => i % 2 === 0 && content !== contents[i + 1]);
  return [...new Set(hasGap ? [...commitChanges, pageChange] : commitChanges)];
}

async function parseCommits(patches) {
  const [, ...parts] = patches.split(/^From ([0-9a-f]{40}) Mon Sep 17 00:00:00 2001$/m);
  const shas = parts.filter((_part, i) => i % 2 === 0);
  return Promise.all(
    shas.map(async (sha, i) => ({ sha, files: await parseFiles(parts[2 * i + 1]) })),
  );
}

// An edit is "<contents before>..<contents after>", and any other change is a hash of what it did.
async function parseFiles(diff) {
  const entries = await Promise.all(
    splitDiffFiles(diff).map(async ({ header, path }) => {
      const [, start, end] = header.match(/^index ([0-9a-f]{7})[0-9a-f]*\.\.([0-9a-f]{7})/m) ?? [];
      const change = start ? `${start}..${end}` : await hashUneditedChange(header);
      return [await hashDiffId(path), { path, change }];
    }),
  );
  return new Map(entries.filter(([, { change }]) => change));
}

// A file only renamed, copied, or given another mode has no contents listed in the diff.
function hashUneditedChange(header) {
  const details = header.match(/^(?:old mode|new mode|rename from|copy from) .+$/gm);
  return details && hashText(details.join("\n"));
}
