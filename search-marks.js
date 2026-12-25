const MARK_WIDTH_PX = 10;
const MARK_HEIGHT_PX = 4;

// The canvas lives outside <body>, so drawing on it never wakes the observer in content.js.
function drawSearchMarks(marks) {
  const canvas = findOrAddMarksCanvas();
  canvas.width = MARK_WIDTH_PX * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  const context = canvas.getContext("2d");
  context.scale(devicePixelRatio, devicePixelRatio);
  context.strokeStyle = "#6e5c00";

  const pageHeight = document.documentElement.scrollHeight;
  const currentMarksLast = marks.toSorted((a, b) => a.isCurrent - b.isCurrent);
  for (const { pageTop, isCurrent } of currentMarksLast) {
    const top = (pageTop / pageHeight) * (innerHeight - MARK_HEIGHT_PX);
    context.fillStyle = isCurrent ? "#ff9632" : "#ffff00";
    context.fillRect(0, top, MARK_WIDTH_PX, MARK_HEIGHT_PX);
    context.strokeRect(0.5, top + 0.5, MARK_WIDTH_PX - 1, MARK_HEIGHT_PX - 1);
  }
}

function findOrAddMarksCanvas() {
  const existingCanvas = document.querySelector(".github-chrome-extension-search-marks");
  if (existingCanvas) return existingCanvas;
  const canvas = document.createElement("canvas");
  canvas.className = "github-chrome-extension-search-marks";
  canvas.ariaHidden = "true";
  document.documentElement.append(canvas);
  return canvas;
}

function removeSearchMarks() {
  document.querySelector(".github-chrome-extension-search-marks")?.remove();
}
