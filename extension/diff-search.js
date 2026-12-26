const CODE_LINES =
  '.blob-code-inner, .diff-text-inner, [data-diff-cell="text"] [data-diff-text-inner]';
const MATCH_HIGHLIGHT = "github-chrome-extension-match";
const CURRENT_HIGHLIGHT = "github-chrome-extension-current-match";
const RENDER_TIMEOUT_MS = 5000;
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

chrome.runtime.onConnect.addListener((popup) => {
  popup.onDisconnect.addListener(clearSearch);
});

async function searchDiff({ pattern, isCaseSensitive, step }) {
  if (pattern === "") {
    clearSearch();
    return null;
  }
  if (isSearching(pattern, isCaseSensitive)) {
    search.index = (search.index + step + search.matches.length) % search.matches.length;
  } else {
    const startTop = findSearchStart();
    const request = Symbol();
    latestRequest = request;
    const startedSearch = await startSearch(pattern, isCaseSensitive);
    if (latestRequest !== request) return null;
    search = startedSearch;
    search.index = findVisibleIndex(search, startTop) ?? findNextFileIndex(search);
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

function isSearching(pattern, isCaseSensitive) {
  return (
    search?.pattern === pattern &&
    search.isCaseSensitive === isCaseSensitive &&
    search.pagePath === location.pathname
  );
}

function clearSearch() {
  search = null;
  latestRequest = null;
  CSS.highlights.delete(MATCH_HIGHLIGHT);
  CSS.highlights.delete(CURRENT_HIGHLIGHT);
  removeSearchMarks();
}

// Typing on refines the search from the current match, like Ctrl+F, instead of moving down the page.
function findSearchStart() {
  const currentMatch = search?.matches[search.index];
  const currentLine = currentMatch && findCodeLine(currentMatch);
  return currentLine?.getBoundingClientRect().top ?? 0;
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

async function startSearch(pattern, isCaseSensitive) {
  const page = readDiffPage();
  if (!page) throw new Error("Open a pull request's changes to search them.");
  const pagePath = location.pathname;
  const regex = new RegExp(pattern, isCaseSensitive ? "g" : "gi");
  const files = await parseDiffLines(await loadDiff(page));
  const matches = files.flatMap(({ diffId, lines }) =>
    lines.flatMap(({ anchors, text }) =>
      findRanges(regex, text).map((_range, occurrence) => ({ diffId, anchors, occurrence })),
    ),
  );
  return {
    pattern,
    isCaseSensitive,
    pagePath,
    regex,
    matches,
    fileOrder: files.map(({ diffId }) => diffId),
    matchedAnchors: new Set(matches.flatMap(({ anchors }) => anchors)),
    index: null,
  };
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
      return { diffId, lines: hunks.flatMap((hunk) => parseHunk(diffId, hunk)) };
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
  const header = findHeader(match.diffId) ?? (await renderHeader(match.diffId, isStale));
  if (isStale()) return;
  if (!header) throw new Error("Found a match, but couldn't find its file on the page.");

  let hasRequestedDiff = false;
  const line = await waitFor(() => {
    const currentHeader = findHeader(match.diffId);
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

  await scrollUntilSettled(match, isStale);
}

// Files that render during the jump push the line away, so keep centering it until it stays put.
async function scrollUntilSettled(match, isStale) {
  let settledChecks = 0;
  await waitFor(() => {
    const line = findCodeLine(match);
    if (line && isInView(line)) {
      settledChecks += 1;
    } else {
      settledChecks = 0;
      line?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    return settledChecks === SETTLED_CHECKS;
  }, isStale);
}

function isInView(line) {
  const { top, bottom } = line.getBoundingClientRect();
  return top >= STICKY_HEADER_HEIGHT_PX && bottom <= window.innerHeight;
}

function renderHeader(diffId, isStale) {
  const treeLink = document.querySelector(`[role="tree"] a[href$="#${diffId}"]`);
  if (treeLink) treeLink.click();
  else location.hash = diffId;
  return waitFor(() => findHeader(diffId), isStale);
}

async function waitFor(find, isStale) {
  const deadline = Date.now() + RENDER_TIMEOUT_MS;
  while (Date.now() < deadline && !isStale()) {
    const found = find();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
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
  for (const line of document.querySelectorAll(CODE_LINES)) {
    const anchor = readLineAnchor(line);
    if (!search.matchedAnchors.has(anchor)) continue;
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
