const CODE_LINES =
  '.blob-code-inner, .diff-text-inner, [data-diff-cell="text"] [data-diff-text-inner]';
const MATCH_HIGHLIGHT = "github-chrome-extension-match";
const CURRENT_HIGHLIGHT = "github-chrome-extension-current-match";
const CHECK_INTERVAL_MS = 50;
const MAX_CHECKS = 100;
const SETTLED_CHECKS = 5;
const STICKY_HEADER_HEIGHT_PX = 120;

let search = null;
let latestRequest = null;
let isHighlightScheduled = false;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action !== "search") return;
  searchDiff(message).then(sendResponse, (error) => sendResponse({ error: error.message }));
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "read-selection") sendResponse(readSelectedText());
});

chrome.runtime.onConnect.addListener((popup) => {
  popup.onDisconnect.addListener(clearSearch);
});

// Skips selections that span lines, because the diff is searched line by line.
function readSelectedText() {
  if (!readDiffPage()) return "";
  const text = getSelection().toString().trim();
  return text.includes("\n") ? "" : text;
}

async function searchDiff({ step, ...query }) {
  if (query.pattern === "") {
    clearSearch();
    return null;
  }
  const queryKey = JSON.stringify(query);
  if (search?.queryKey === queryKey && search.pagePath === location.pathname) {
    search.index = (search.index + step + search.matches.length) % search.matches.length;
  } else {
    const startTop = findSearchStart();
    const request = Symbol();
    latestRequest = request;
    const startedSearch = await startSearch(query);
    if (latestRequest !== request) return null;
    search = { ...startedSearch, queryKey };
    search.index = findVisibleIndex(search, startTop) ?? findNextFileIndex(search);
    // Otherwise the selection would cover the highlight, and replace the next search when the popup reopens.
    if (findSelectedLine()) getSelection().empty();
  }
  const current = search;
  highlightMatches();
  if (current.matches.length === 0) return { count: 0 };

  const match = current.matches[current.index];
  const isStale = () => search !== current || current.matches[current.index] !== match;
  await revealMatch(match, isStale);
  if (!isStale()) highlightMatches();
  return { count: current.matches.length, position: current.index + 1 };
}

function clearSearch() {
  search = null;
  latestRequest = null;
  CSS.highlights.delete(MATCH_HIGHLIGHT);
  CSS.highlights.delete(CURRENT_HIGHLIGHT);
  removeSearchMarks();
}

// Like Ctrl+F, starts from the selected text, and typing on refines the search from the current match
// instead of moving down the page.
function findSearchStart() {
  const currentMatch = search?.matches[search.index];
  const startLine = currentMatch ? findCodeLine(currentMatch) : findSelectedLine();
  return startLine?.getBoundingClientRect().top ?? 0;
}

function findSelectedLine() {
  const { isCollapsed, anchorNode } = getSelection();
  return isCollapsed ? null : anchorNode.parentElement?.closest(CODE_LINES);
}

function findVisibleIndex({ matches, matchedAnchors }, startTop) {
  const lines = [...document.querySelectorAll(CODE_LINES)].filter(
    (line) => matchedAnchors.has(readLineAnchor(line)) && line.checkVisibility(),
  );
  const line = lines.find((line) => line.getBoundingClientRect().top >= startTop) ?? lines[0];
  if (!line) return null;
  const anchor = readLineAnchor(line);
  return matches.findIndex(({ anchors }) => anchors.includes(anchor));
}

async function startSearch({ pattern, isCaseSensitive, fileFilter }) {
  const page = readDiffPage();
  if (!page) throw new Error("Open a pull request's changes to search them.");
  const pagePath = location.pathname;
  const regex = new RegExp(pattern, isCaseSensitive ? "g" : "gi");
  const files = await parseDiffLines(await loadDiff(page));
  const searchedFiles = fileFilter ? filterFiles(files, fileFilter) : files;
  recordShownLines();
  const matches = searchedFiles.map(addExpandedLines).flatMap(({ diffId, lines }) =>
    lines.flatMap(({ anchors, text }) =>
      findRanges(regex, text).map((_range, occurrence) => ({ diffId, anchors, occurrence })),
    ),
  );
  return {
    pagePath,
    regex,
    matches,
    fileOrder: files.map(({ diffId }) => diffId),
    searchedDiffIds: new Set(searchedFiles.map(({ diffId }) => diffId)),
    matchedAnchors: new Set(matches.flatMap(({ anchors }) => anchors)),
    index: null,
  };
}

function filterFiles(files, { pattern, isCaseSensitive, isExcluding }) {
  const regex = new RegExp(pattern, isCaseSensitive ? "" : "i");
  return files.filter(({ path }) => regex.test(path) !== isExcluding);
}

function readDiffPage() {
  const match =
    location.pathname.match(COMMITS_PAGE) ??
    location.pathname.match(/^\/([^/]+\/[^/]+)\/pull\/(\d+)\/(files|changes)\/?$/);
  if (!match) return null;
  const [, repo, pullNumber, view, range] = match;
  return { repo, pullNumber, view, range };
}

function parseDiffLines(diff) {
  return Promise.all(
    splitDiffFiles(diff).map(async ({ path, hunks }) => {
      const diffId = await hashDiffId(path);
      return { path, diffId, lines: hunks.flatMap((hunk) => parseHunk(diffId, hunk)) };
    }),
  );
}

function parseHunk(diffId, hunk) {
  const [range, ...rows] = hunk.split("\n");
  let [, oldLine, newLine] = range.match(/^-(\d+)(?:,\d+)? \+(\d+)/).map(Number);
  const lines = [];
  for (const row of rows) {
    const text = row.slice(1).replace(/\r$/, "");
    const anchors = [];
    if (row[0] === " " || row[0] === "+") anchors.push(`${diffId}R${newLine++}`);
    if (row[0] === " " || row[0] === "-") anchors.push(`${diffId}L${oldLine++}`);
    if (anchors.length > 0) lines.push({ anchors, text });
  }
  return lines;
}

function findRanges(regex, text) {
  return [...text.matchAll(regex)]
    .filter(([match]) => match.length > 0)
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

function findNextFileIndex({ matches, fileOrder }) {
  const visibleHeader = [...document.querySelectorAll(FILE_HEADERS)].find(
    (header) => header.getBoundingClientRect().bottom > 0,
  );
  const visibleFile = visibleHeader ? fileOrder.indexOf(readDiffId(visibleHeader)) : 0;
  const nextIndex = matches.findIndex(({ diffId }) => fileOrder.indexOf(diffId) >= visibleFile);
  return Math.max(nextIndex, 0);
}

async function revealMatch(match, isStale) {
  const findOrRenderHeader = buildHeaderFinder(match.diffId);
  const header = await waitFor(findOrRenderHeader, isStale);
  if (isStale()) return;
  if (!header) throw new Error("Found a match, but couldn't find its file on the page.");

  let hasRequestedDiff = false;
  const line = await waitFor(() => {
    const currentHeader = findOrRenderHeader();
    if (!currentHeader) return null;
    setCollapsed(currentHeader, false);
    const loadButton = hasRequestedDiff ? null : findLoadDiffButton(currentHeader);
    hasRequestedDiff ||= Boolean(loadButton);
    loadButton?.click();
    return findCodeLine(match);
  }, isStale);
  if (isStale()) return;
  if (!line) {
    findHeader(match.diffId)?.scrollIntoView({ block: "start", behavior: "instant" });
    throw new Error("Found a match in this file, but couldn't find its line on the page to highlight it.");
  }

  await scrollUntilSettled(() => findOrRenderHeader() && findCodeLine(match), isStale);
}

// Files that render during the jump push the line away, and GitHub smoothly scrolls to the top after
// a file tree click, so keep centering the line until it stays put.
async function scrollUntilSettled(findLine, isStale) {
  let settledChecks = 0;
  let settledTop = null;
  await waitFor(() => {
    const line = findLine();
    if (!line) {
      settledChecks = 0;
      return false;
    }
    const { top } = line.getBoundingClientRect();
    if (isInView(line) && top === (settledTop ?? top)) {
      settledChecks += 1;
    } else {
      settledChecks = 0;
      line.scrollIntoView({ block: "center", behavior: "instant" });
    }
    settledTop = line.getBoundingClientRect().top;
    return settledChecks === SETTLED_CHECKS;
  }, isStale);
}

function isInView(line) {
  const { top, bottom } = line.getBoundingClientRect();
  return top >= STICKY_HEADER_HEIGHT_PX && bottom <= window.innerHeight;
}

// GitHub only renders the files near the viewport, and can drop one that was there a moment ago.
function buildHeaderFinder(diffId) {
  let hasRequestedFile = false;
  return () => {
    const header = findHeader(diffId);
    if (!header && !hasRequestedFile) requestFile(diffId);
    hasRequestedFile = !header;
    return header;
  };
}

function requestFile(diffId) {
  const treeLink = document.querySelector(`[role="tree"] a[href$="#${diffId}"]`);
  if (treeLink) treeLink.click();
  else location.hash = diffId;
}

// Counts checks instead of time, so a page that's too busy to respond doesn't use up the wait.
async function waitFor(find, isStale) {
  for (let checks = 0; checks < MAX_CHECKS && !isStale(); checks += 1) {
    const found = find();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, CHECK_INTERVAL_MS));
  }
  return null;
}

function findLoadDiffButton(header) {
  let file = header;
  while (file.parentElement?.querySelectorAll(FILE_HEADERS).length === 1) file = file.parentElement;
  return [...file.querySelectorAll("button:enabled")].find((button) =>
    /^\s*load diff\s*$/i.test(button.textContent),
  );
}

function findCodeLine({ anchors }) {
  return [...document.querySelectorAll(CODE_LINES)].find((line) =>
    anchors.includes(readLineAnchor(line)),
  );
}

function readLineAnchor(line) {
  const cell = line.closest("td");
  if (cell?.dataset.lineAnchor) return cell.dataset.lineAnchor;
  const numberCell = cell?.previousElementSibling;
  return numberCell?.id || numberCell?.previousElementSibling?.id;
}

function syncSearch() {
  if (!search || isHighlightScheduled) return;
  if (search.pagePath !== location.pathname) {
    clearSearch();
    return;
  }
  isHighlightScheduled = true;
  requestAnimationFrame(() => {
    isHighlightScheduled = false;
    highlightMatches();
  });
}

function highlightMatches() {
  if (!search) return;
  const currentMatch = search.matches[search.index];
  const matchRanges = [];
  const currentRanges = [];
  const marks = [];
  for (const line of findSearchedLines(search)) {
    const anchor = readLineAnchor(line);
    findRanges(search.regex, line.textContent).forEach((range, occurrence) => {
      const isCurrent =
        currentMatch?.anchors.includes(anchor) && currentMatch.occurrence === occurrence;
      (isCurrent ? currentRanges : matchRanges).push(createTextRange(line, range));
      if (line.checkVisibility()) {
        marks.push({ pageTop: line.getBoundingClientRect().top + scrollY, isCurrent });
      }
    });
  }
  CSS.highlights.set(MATCH_HIGHLIGHT, new Highlight(...matchRanges));
  CSS.highlights.set(CURRENT_HIGHLIGHT, new Highlight(...currentRanges));
  drawSearchMarks(marks);
}

// Includes lines that aren't counted as matches: the "@@" ones, which have no line number, and the ones
// that appeared after the search.
function findSearchedLines({ searchedDiffIds }) {
  return [...document.getElementsByTagName("table")].flatMap((table) => {
    // A suggested change in a review comment has its own table inside the file's.
    const lines = [...table.querySelectorAll(CODE_LINES)].filter(
      (line) => line.closest("table") === table,
    );
    const [diffId] = lines.map(readLineAnchor).find(Boolean)?.split(/[LR]/) ?? [];
    return searchedDiffIds.has(diffId) ? lines : [];
  });
}

function createTextRange(line, { start, end }) {
  const range = document.createRange();
  const textNodes = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let offset = 0;
  while (textNodes.nextNode()) {
    const { currentNode } = textNodes;
    const nodeEnd = offset + currentNode.length;
    if (start >= offset && start < nodeEnd) range.setStart(currentNode, start - offset);
    if (end > offset && end <= nodeEnd) {
      range.setEnd(currentNode, end - offset);
      break;
    }
    offset = nodeEnd;
  }
  return range;
}
