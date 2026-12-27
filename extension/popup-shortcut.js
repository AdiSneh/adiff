const shortcutText = document.querySelector("#shortcut");

showShortcut();

document.querySelector("#change-shortcut").addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
});

async function showShortcut() {
  const [{ shortcut }] = await chrome.commands.getAll();
  shortcutText.textContent = `Keyboard shortcut: ${shortcut || "Not set"}`;
}
