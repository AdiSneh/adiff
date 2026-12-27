const recordedRowCounts = new WeakMap();
const shownLines = new Map();
let shownLinesPath = null;

// GitHub can drop a file's lines once it's collapsed or far from the viewport, and brings back the
// expanded ones with it, so they're recorded while they're on the page.
function recordShownLines() {
  if (shownLinesPath !== location.pathname) {
    // The row counts stay, because the last page's tables can still be here and shouldn't be recorded again.
    shownLines.clear();
    shownLinesPath = location.pathname;
  }
  if (!readDiffPage()) return;
  for (const table of document.getElementsByTagName("table")) {
    if (recordedRowCounts.get(table) === table.rows.length) continue;
    recordedRowCounts.set(table, table.rows.length);
    const lines = [...table.rows].map(readShownLine).filter(Boolean);
    if (lines.length > 0) shownLines.set(lines[0].diffId, lines);
  }
}

// Split view shows an unchanged line twice in the same row.
function readShownLine(row) {
  const cells = [...row.querySelectorAll(CODE_LINES)];
  const anchors = cells.map(readLineAnchor).filter(Boolean);
  if (anchors.length === 0) return null;
  const [diffId] = anchors[0].split(/[LR]/);
  return { diffId, anchors, text: cells[0].textContent.replace(/[\r\n]+$/, "") };
}

function addExpandedLines(file) {
  const diffAnchors = new Set(file.lines.flatMap(({ anchors }) => anchors));
  const expandedLines = (shownLines.get(file.diffId) ?? []).filter(
    ({ anchors }) => !anchors.some((anchor) => diffAnchors.has(anchor)),
  );
  const lines = [];
  for (const line of file.lines) {
    while (expandedLines.length > 0 && readNewLine(expandedLines[0]) < readNewLine(line)) {
      lines.push(expandedLines.shift());
    }
    lines.push(line);
  }
  return { ...file, lines: [...lines, ...expandedLines] };
}

// A deleted line has no new line number, and NaN never compares as later than an expanded line.
function readNewLine({ anchors }) {
  return Number(anchors.find((anchor) => anchor.includes("R"))?.split("R")[1]);
}
