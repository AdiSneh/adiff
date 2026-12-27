function setUpRegexToggles(form, onChange) {
  for (const toggle of form.querySelectorAll(".query [aria-pressed]")) {
    toggle.ariaPressed = localStorage.getItem(toggle.id) ?? toggle.ariaPressed;
    toggle.addEventListener("click", () => {
      toggle.ariaPressed = String(toggle.ariaPressed !== "true");
      localStorage.setItem(toggle.id, toggle.ariaPressed);
      form.querySelector("input").focus();
      onChange?.();
    });
  }
}

function readRegex(form) {
  const text = form.querySelector("input").value;
  const pattern = isOn(form, "use-regex") ? text : RegExp.escape(text);
  // Validated before it's wrapped, because wrapping makes an unbalanced "a)(b" valid.
  new RegExp(pattern);
  return {
    pattern: text && isOn(form, "whole-word") ? `(?<!\\w)(?:${pattern})(?!\\w)` : pattern,
    isCaseSensitive: isOn(form, "match-case"),
  };
}

function isOn(form, toggleName) {
  return form.querySelector(`.${toggleName}`).ariaPressed === "true";
}
