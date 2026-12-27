const VIEWED_COUNT_LABEL = '[class*="ViewedText"]';

// GitHub only counts clicks on its own buttons, so it misses files marked any other way.
function syncViewedCount() {
  const viewedCount = countViewedFiles();
  if (viewedCount === null) return;
  for (const label of document.querySelectorAll(VIEWED_COUNT_LABEL)) {
    const visibleText = label.parentElement;
    const [count, total] = visibleText.children;
    updateText(count, String(viewedCount));

    const screenReaderText = visibleText.parentElement.querySelector(".sr-only");
    if (screenReaderText) {
      updateText(screenReaderText, screenReaderText.textContent.replace(/^\d+/, viewedCount));
    }
    const ring = visibleText.parentElement.querySelector("[stroke-dashoffset]");
    if (ring) {
      const circumference = Number(ring.getAttribute("stroke-dasharray"));
      const progress = viewedCount / Number(total.textContent);
      updateAttribute(ring, "stroke-dashoffset", String(circumference * (1 - progress)));
    }
  }
}

function countViewedFiles() {
  if (pullRequest?.paths.size > 0) {
    return [...pullRequest.paths.keys()].filter((diffId) => pullRequest.viewedStates.get(diffId))
      .length;
  }
  return commit?.isLoaded ? commit.viewedIds.size : null;
}

// React keeps a reference to the text node, so it's edited in place instead of replaced.
function updateText(element, text) {
  if (element.textContent !== text) element.firstChild.data = text;
}
