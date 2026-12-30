// One list per visible course heading. No requests, sorting of UNC rows or saved selections.
const RMPList = (() => {
  const people = new WeakMap();
  const lists = new Map();
  let byPill = new WeakMap();
  let hovered = null;
  let nameHover = null;
  let showing = null;
  const titlePattern = /(?:^|\|)\s*([A-Z]{3,4})\W{0,3}(\d{1,3}[A-Z]{0,2})\s*(?::|$)/;
  const sectionLabel = /^(?:class )?section(?: number)?\b/i;
  const statusLabel = /^(?:(?:class|enrollment|section) )?(?:status|availability)\b/i;

  function create(tag, cls, text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function visible(node) {
    return node.getClientRects().length && !node.closest("[hidden],[aria-hidden=true]") &&
      getComputedStyle(node).visibility === "visible";
  }

  // Search can split "Course | ECON 101" across spans. The cart uses "ECON 101: Intro".
  // Read each heading once, ignoring our own controls and text inside class rows.
  function headings() {
    const titles = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!/\d/.test(text.data)) continue;
      const parent = text.parentElement;
      if (parent.closest("td,th,dd,dt,script,style,noscript,[data-rmp],[hidden],[aria-hidden=true]")) continue;
      const heading = parent.closest("h1,h2,h3,h4,h5,h6,[role=heading]");
      let host = heading || parent;
      if (titles.has(host)) continue;
      let match = text.data.match(titlePattern);
      if (!match && (heading || /^\s*\d{1,3}[A-Z]{0,2}\s*$/.test(text.data))) {
        if (!heading) host = parent.parentElement;
        if (host === document.body || host.childElementCount > 12) continue;
        const words = [...host.childNodes].filter(n => !n.dataset?.rmp).map(n => n.textContent);
        match = words.join(" ").match(titlePattern);
      }
      if (!match || !visible(host)) continue;
      titles.set(host, match[1] + " " + match[2]);
    }
    return titles;
  }

  function rowFields(cell) {
    const fields = [];
    if (cell.matches("td")) {
      const row = cell.parentElement;
      const table = row.closest("table");
      for (const th of table?.querySelectorAll("th") || []) {
        if (th.closest("table") === table) fields.push([th.textContent.trim(), row.cells[th.cellIndex]]);
      }
    } else if (cell.matches("dd")) {
      // Some pages use one dl per section, others repeat label sets in a single dl.
      const dl = cell.closest("dl");
      if (!dl) return fields;
      const labels = [...dl.querySelectorAll("dt")].filter(dt => dt.closest("dl") === dl);
      const start = labels.findLastIndex(dt => sectionLabel.test(dt.textContent.trim()) &&
        (dt.compareDocumentPosition(cell) & Node.DOCUMENT_POSITION_FOLLOWING));
      for (const dt of labels.slice(Math.max(start, 0))) {
        const label = dt.textContent.trim();
        if (sectionLabel.test(label) && fields.length) break;
        if (dt.nextElementSibling?.matches("dd")) fields.push([label, dt.nextElementSibling]);
      }
    } else {
      const row = cell.closest("[role=row],.row");
      const grid = row?.closest("[role=grid],[role=table],section");
      const labels = grid?.querySelectorAll("[role=columnheader],.row.head > *");
      labels?.forEach((label, i) => fields.push([label.textContent.trim(), row.children[i]]));
    }
    // Do not borrow status from another instructor in a flat mobile list
    // when there are no section labels separating their records.
    if (fields.filter(([key]) => /^instructor/i.test(key)).length > 1) return [];
    return fields;
  }

  function sectionFor(cell) {
    const fields = rowFields(cell);
    const section = fields.find(([label]) => sectionLabel.test(label))?.[1];
    const label = section?.textContent.trim().match(/^([A-Z]?\d{1,4}[A-Z]?)\b/i)?.[1] || "";
    const status = fields.find(([name]) => statusLabel.test(name))?.[1];
    if (!status) return { section: label, open: false };
    const signals = [status.textContent];
    for (const node of [status, ...status.querySelectorAll("[title],[aria-label],[alt]")]) {
      signals.push(node.title, node.getAttribute("aria-label"), node.getAttribute("alt"));
    }
    const blocked = signals.some(s => s && /\b(closed|wait[\s-]*list\w*|full|not open|cancelled|canceled)\b|^[cw](?:\s*\d|$)/i.test(s.trim()));
    return { section: label, open: !blocked && signals.some(RMPRanks.isOpen) };
  }

  function identify(pill, name, info) {
    if (info) people.set(pill, { name, info, key: info.id ? "id:" + info.id : info.key });
    else people.delete(pill);
  }

  function paint(list) {
    const source = nameHover || hovered;
    const previewKey = source && byPill.get(source) === list && people.get(source)?.key;
    const key = list.selected || previewKey;
    const multiple = key && list.entries.filter(e => e.key === key).length > 1;
    for (const entry of list.entries) {
      const match = entry.key === key && (multiple || !!list.selected);
      entry.pill.classList.toggle("rmp-match", !!match);
      // In a team-taught section, mark only the specific instructor's link.
      entry.cell.toggleAttribute("data-rmp-match", !!match && entry.pill.parentElement.children.length === 1);
    }
  }

  // One instructor per cell is unambiguous. Shared cells use the individual links.
  function pointAtName(event) {
    if (event.pointerType !== "mouse") return;
    const prev = byPill.get(nameHover);
    nameHover = event.type === "pointerenter" ?
      event.currentTarget.querySelector(":scope > .rmp-group > .rmp-pill:only-child") : null;
    const next = byPill.get(nameHover);
    if (prev && prev !== next) paint(prev);
    if (next) paint(next);
  }

  function preview(pill) {
    endPreview(hovered);
    hovered = pill;
    const list = byPill.get(pill);
    if (list) paint(list);
    return list?.course || "";
  }

  function endPreview(pill) {
    if (!pill || hovered !== pill) return;
    hovered = null;
    const list = byPill.get(pill);
    if (list) paint(list);
  }

  function updateLabel(list) {
    const label = list.selected ? "Clear highlight" : "Rank professors";
    if (list.trigger.textContent !== label) list.trigger.textContent = label;
    list.trigger.setAttribute("aria-label", label + " for " + list.course);
  }

  function choose(list, key) {
    list.selected = key;
    updateLabel(list);
    paint(list);
    close(true);
    if (!key) return;
    const matching = list.entries.filter(e => e.key === key);
    const target = matching.find(e => e.open) || matching[0];
    target?.cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function makeTrigger(list) {
    const button = create("button", "rmp-rank-trigger");
    button.type = "button";
    button.dataset.rmp = "rank";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", event => {
      event.stopPropagation();
      // A resize or filter change may precede the normal debounced page scan.
      refresh();
      if (!button.isConnected) return;
      if (list.selected) choose(list, null);
      else if (showing === list) close(true);
      else openList(list);
    });
    const interactive = list.host.closest("button,a,[role=button],label");
    if (interactive) interactive.after(button);
    else list.host.append(button);
    return button;
  }

  function rankRow(list, person) {
    const row = create("button", "rmp-rank-item");
    row.type = "button";
    row.dataset.person = person.key;
    const body = create("span", "rmp-rank-body");
    body.append(create("strong", "", person.name));
    const sections = create("span", "rmp-rank-sections");
    for (const { label, open } of person.sections) {
      if (!label && !open) continue;
      const item = create("span", "", label);
      if (open) {
        const mark = create("span", "rmp-open", "O");
        mark.title = "Open section";
        mark.setAttribute("aria-label", "open");
        item.append(" ", mark);
      }
      sections.append(item);
    }
    if (person.bestOpen) sections.append(create("b", "rmp-best-open", "Top open option"));
    body.append(sections);
    const count = person.info.count + (person.info.countIsMinimum ? "+" : "");
    row.append(create("span", "rmp-position", String(person.rank)), body,
      create("strong", "rmp-rank-score", person.info.avgRating.toFixed(1)),
      create("span", "rmp-rank-count", "(" + count + ")"));
    row.addEventListener("click", () => choose(list, person.key));
    return row;
  }

  function place() {
    if (!showing) return;
    const { trigger, panel } = showing;
    const a = trigger.getBoundingClientRect();
    if (a.bottom < 0 || a.top >= innerHeight) return close();
    const box = panel.getBoundingClientRect();
    const above = a.bottom + box.height + 12 > innerHeight && a.top > innerHeight - a.bottom;
    const top = above ? a.top - box.height - 5 : a.bottom + 5;
    panel.style.top = Math.max(8, Math.min(top, innerHeight - box.height - 8)) + "px";
    panel.style.left = Math.max(8, Math.min(a.right - box.width, innerWidth - box.width - 8)) + "px";
  }

  function close(restoreFocus = false) {
    if (!showing) return;
    const { trigger, panel } = showing;
    showing = null;
    panel.remove();
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function openList(list) {
    close();
    const panel = create("div", "rmp-shortlist");
    panel.dataset.rmp = "shortlist";
    panel.id = "rmp-shortlist";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", list.course + " professors by overall rating");
    const title = create("div", "rmp-list-title", list.course + " professors");
    const dismiss = create("button", "rmp-list-close", "×");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "Close ranking");
    dismiss.addEventListener("click", () => close(true));
    title.append(dismiss);
    panel.append(title, create("div", "rmp-list-hint", "Ranked by overall score · 5+ ratings"));
    for (const person of list.ranked) panel.append(rankRow(list, person));
    const hasOpen = list.ranked.some(p => p.bestOpen);
    const footer = create("div", "rmp-list-footer");
    if (hasOpen) footer.append(create("b", "rmp-open", "O"), " Open section. Select a name to highlight.");
    else footer.append("No confirmed open sections in this list");
    panel.append(footer);
    list.panel = panel;
    showing = list;
    document.body.append(panel);
    list.trigger.setAttribute("aria-expanded", "true");
    list.trigger.setAttribute("aria-controls", panel.id);
    place();
    panel.querySelector(".rmp-rank-item").focus({ preventScroll: true });
  }

  // Reconcile instead of replacing controls on every UNC render.
  function refresh() {
    const groups = document.querySelectorAll("[data-rmp=group]");
    const titles = groups.length ? [...headings()] : [];
    const next = new Map();
    let i = 0, list;
    byPill = new WeakMap();
    for (const group of groups) {
      while (i < titles.length &&
        (titles[i][0].compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        const [host, course] = titles[i++];
        list = { host, course, entries: [] };
      }
      if (!list || !visible(group)) continue;
      const scope = list.host.closest("section,article");
      if (scope && !scope.contains(group)) continue;
      const cell = group.parentElement;
      const section = sectionFor(cell);
      next.set(list.host, list);
      for (const pill of group.children) {
        const person = people.get(pill);
        if (person) list.entries.push({ pill, cell, ...person, ...section });
      }
    }

    for (const [host, old] of lists) {
      const current = next.get(host);
      if (current?.course === old.course && old.trigger?.isConnected) continue;
      if (showing === old) close();
      old.trigger?.remove();
      lists.delete(host);
    }
    for (const [host, fresh] of next) {
      const current = lists.get(host) || fresh;
      const ranked = RMPRanks.rank(fresh.entries);
      const signature = JSON.stringify(ranked);
      if (showing === current && signature !== current.signature) close(true);
      current.entries = fresh.entries;
      current.ranked = ranked;
      current.signature = signature;
      lists.set(host, current);
      for (const entry of current.entries) {
        byPill.set(entry.pill, current);
        entry.cell.addEventListener("pointerenter", pointAtName);
        entry.cell.addEventListener("pointerleave", pointAtName);
      }
      if (ranked.length < 2) {
        current.trigger?.remove();
        current.trigger = null;
        current.selected = null;
      } else {
        if (!ranked.some(p => p.key === current.selected)) current.selected = null;
        current.trigger ??= makeTrigger(current);
        updateLabel(current);
      }
      paint(current);
    }
    for (const pill of document.querySelectorAll(".rmp-match")) {
      if (!byPill.has(pill)) pill.classList.remove("rmp-match");
    }
    for (const cell of document.querySelectorAll("[data-rmp-match]")) {
      if (!cell.querySelector(".rmp-match")) cell.removeAttribute("data-rmp-match");
    }
    if (!byPill.has(nameHover)) nameHover = null;
    place();
  }

  function outside(event) {
    if (showing && !showing.panel.contains(event.target) && !showing.trigger.contains(event.target)) close();
  }
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (showing) {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else {
        for (const list of lists.values()) if (list.selected) choose(list, null);
      }
    } else if (showing && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      const items = [...showing.panel.querySelectorAll(".rmp-rank-item")];
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = items.indexOf(document.activeElement);
      items[(index + step + items.length) % items.length].focus();
      event.preventDefault();
    }
  }, true);
  addEventListener("scroll", e => {
    if (showing && !showing.panel.contains(e.target)) place();
  }, { capture: true, passive: true });
  addEventListener("resize", place);

  return { identify, refresh, preview, endPreview, courseOf: pill => byPill.get(pill)?.course || "" };
})();
