function attachCommands(trigger, getCommands) {
  const modal = document.createElement("dialog");
  modal.className = "commands";
  modal.setAttribute("aria-label", "Quick actions");
  modal.innerHTML = `
    <div class="command-top">
      <input role="combobox" aria-controls="command-list" aria-expanded="true"
        aria-autocomplete="list" aria-label="Find an action" autofocus autocomplete="off"
        placeholder="Find an action…">
      <button type="button" aria-label="Esc to close quick actions">Esc</button>
    </div>
    <div id="command-list" role="listbox" aria-label="Actions"></div>
    <div class="command-help" role="status"></div>`;
  const input = modal.querySelector("input");
  const list = modal.querySelector("#command-list");
  const help = modal.querySelector(".command-help");
  const badge = trigger.querySelector("kbd");
  badge.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  trigger.setAttribute('aria-label', 'Quick actions ' + badge.textContent);
  document.body.append(modal);
  let matches = [];
  let index = 0;

  function highlight(next) {
    if (!matches.length) return;
    list.children[index].setAttribute("aria-selected", "false");
    index = (next + matches.length) % matches.length;
    const option = list.children[index];
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }

  function choose(action) {
    modal.close();
    action.run();
  }

  function filter() {
    const query = input.value.trim().toLowerCase();
    matches = getCommands().filter(({ label, hint }) => (label + " " + hint).toLowerCase().includes(query));
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    index = 0;
    matches.forEach((action, i) => {
      const option = document.createElement("div");
      const detail = document.createElement("small");
      option.id = "command-" + i;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      detail.textContent = action.hint;
      option.append(action.label, detail);
      option.onpointermove = () => {
        if (index !== i) highlight(i);
      };
      option.onclick = () => choose(action);
      list.append(option);
    });
    highlight(0);
    help.textContent = matches.length ? "↑ ↓  Navigate     ↵  Select" : "No actions found. Try another word.";
  }

  function open() {
    if (document.querySelector("dialog[open]")) return;

    input.value = "";
    modal.showModal();
    filter();
    input.focus();
  }
  function shortcut(event) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.altKey) return;
    event.preventDefault();
    if (!event.repeat) modal.open ? modal.close() : open();
  }

  modal.querySelector("button").onclick = () => modal.close();
  modal.onclick = (event) => {
    if (event.target === modal) modal.close();
  };
  input.oninput = filter;
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && matches[index]) {
      event.preventDefault();
      choose(matches[index]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      highlight(index + (event.key === "ArrowDown" ? 1 : -1));
    }
  };
  trigger.addEventListener("click", open);
  document.addEventListener("keydown", shortcut);
  return () => {
    document.removeEventListener("keydown", shortcut);
    trigger.removeEventListener("click", open);
    modal.remove();
  };
}
