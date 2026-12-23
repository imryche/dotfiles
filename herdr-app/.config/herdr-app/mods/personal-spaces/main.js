// One navigation row per tab. Spaces supply context, agents supply status.
import { Background, PathBuilder, View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { agents, checking, closeOverlay, exec, focused, hc, layout, machines, nextCommand, openOverlay, panes, props, run, setAgentOrder, setShared, shared, spaces, terminals, theme, watchFolder, window } from "herdr";

const art = name => svg(`mods/workspace-chrome/${name}.svg`);
const ITEM_GAP = 3;
const ROW_HEIGHT = 30;
const PITCH = ROW_HEIGHT + ITEM_GAP;
const SLIDE = { response: 220, damping: 1 };
const LIST_INSET = 8;
const TAB_INSET = 10;
const ICON_SLOT = 22;
const ICON_HEIGHT = 18;
const STATUS_SLOT = 16;
const CHROME_ICON_SIZE = 18;
const TOOL_SIZE = 26;
const GIT_FALLBACK = 15000;
const GIT_AT_ONCE = 4;
const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const statusName = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
const urgency = (a, b) => (rank[b] ?? 0) > (rank[a] ?? 0) ? b : a;
const statusOf = status => status === "error" ? "blocked" : status;
const addMenu = (machine = undefined) => openOverlay({
  mod: "personal-spaces", kind: "popup", width: 210,
  props: { newMenu: true, ...(machine !== undefined ? { machine } : {}) },
});
const GENERIC_STATUS = /^(?:working|thinking|idle|done|ready|waiting|blocked|running|loading|needs you|waiting for input|permission needed)\.?$/i;

// Drops leading status glyphs/spinners and Codex's "[ ! ] " / "[ . ] " mark from OSC titles.
const cleanOscTitle = s => (s ?? "")
  .replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "")
  .trim();

const cleanReportMsg = s => (s ?? "")
  .replace(/\s+/g, " ")
  .replace(/^#+\s+/, "")
  .replace(/[`*_~]+/g, "")
  .trim();

function tellingOscTitle(raw, lead) {
  const live = cleanOscTitle(raw);
  if (!live) return null;
  const stripped = (raw ?? "").replace(/^[^\p{L}\p{N}~/]+/u, "");
  // Skip bare paths ("~/foo") and shell auto-titles ending with a path ("agy --flags ~/dotfiles").
  const isPath = /^[~/]|^[A-Za-z]:\\/.test(stripped) || /\s+(?:~(?:\/\S*)?|\/\S+|[A-Za-z]:\\\S*)$/.test(live);
  if (isPath || live.includes("@")) return null;
  const program = lead?.program;
  if (live === lead?.terminal || live === program?.name || live.toLowerCase() === program?.key?.toLowerCase()) return null;
  if (GENERIC_STATUS.test(live)) return null;
  return live;
}

function usefulReportMsg(raw, program) {
  const msg = cleanReportMsg(raw);
  if (!msg || GENERIC_STATUS.test(msg)) return null;
  if (msg === program?.name || msg.toLowerCase() === program?.key?.toLowerCase()) return null;
  return msg;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
}

function tabDetails() {
  const byTab = new Map();
  const byParent = new Map();
  const byTerminal = new Map();
  const liveAgents = agents();
  const addresses = new Set(liveAgents.map(a => a.address));
  const get = id => {
    if (!byTab.has(id)) byTab.set(id, { panes: [], agents: [], status: null });
    return byTab.get(id);
  };
  for (const p of panes()) get(p.tab).panes.push(p);
  for (const a of liveAgents) get(a.tab).agents.push({ ...a, depth: 0 });
  for (const terminal of terminals()) {
    if (terminal.state !== "live") continue;
    byTerminal.set(terminal.address, terminal);
    if (!terminal.parent || addresses.has(terminal.address)) continue;
    if (!byParent.has(terminal.parent)) byParent.set(terminal.parent, []);
    byParent.get(terminal.parent).push(terminal);
  }
  for (const data of byTab.values()) {
    function addChildren(agent) {
      data.status = urgency(data.status, agent.status);
      return [agent, ...(byParent.get(agent.address) ?? []).flatMap(child => addChildren({
        ...child, depth: agent.depth + 1, status: child.status === "done" ? "idle" : statusOf(child.status),
      }))];
    }
    data.agents = data.agents.flatMap(addChildren);
  }
  return { byTab, byTerminal };
}

function tabRows(space, byTab, byTerminal = null, agentTitles = null) {
  const rows = [];
  const counts = new Map();
  for (const tab of [...space.tabs].sort((a, b) => a.index - b.index)) {
    const data = byTab.get(tab.id);
    const status = urgency(tab.status, data?.status);
    const active = space.active && tab.active;
    if (tab.settled && !active && status !== "blocked" && status !== "done") continue;
    const items = data?.panes ?? [];
    const lead = items.find(p => p.program?.agent) ?? items.find(p => p.focused) ?? items[0];
    const program = lead?.program;
    const term = lead?.terminal ? byTerminal?.get(lead.terminal) : null;
    const report = term?.report;
    const reportTitle = program?.agent ? usefulReportMsg(report?.title, program) : null;
    const reportMsg = program?.agent ? usefulReportMsg(report?.msg, program) : null;
    const working = (report?.state ?? term?.status) === "working";
    const cachedTitle = program?.agent && lead?.terminal ? agentTitles?.[lead.terminal] : null;
    const oscTitle = tellingOscTitle(lead?.title, lead);
    const liveTitle = program?.agent
      ? reportTitle || (working ? reportMsg : null) || cachedTitle || oscTitle
      : oscTitle;
    const automatic = program?.shell ? (program.name || "shell").toLowerCase() : program?.name || "Terminal";
    const title = tab.named ? tab.name : lead?.name || liveTitle || automatic;
    counts.set(title, (counts.get(title) ?? 0) + 1);
    rows.push({ tab, space, title, program, branch: lead?.branch ?? space.branch, cwd: lead?.cwd ?? space.folder ?? null, status, active, agents: data?.agents ?? [] });
  }
  for (const row of rows) if (!row.tab.named && counts.get(row.title) > 1) row.title += ` ${row.tab.index}`;
  return rows;
}

function superellipsePath(builder, w, h, inset = 0, n = 4.2, steps = 64) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = cx - inset;
  const ry = cy - inset;
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const x = cx + rx * Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n);
    const y = cy + ry * Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n);
    if (i === 0) builder.move_to(x, y);
    else builder.line_to(x, y);
  }
  return builder.close().build();
}

const ICON_TILE_PATH = superellipsePath(PathBuilder.fill(), ICON_SLOT, ICON_HEIGHT, 0);
const ICON_TILE_RIM_PATH = superellipsePath(PathBuilder.stroke(0.75), ICON_SLOT, ICON_HEIGHT, 0.4);

function glassTileLayers(bgColor, t) {
  const fg = rgb(t.foreground);
  const bright = rgb(t.ansi15 ?? t.foreground);
  return [
    globalThis.window.paint_path(ICON_TILE_PATH, bgColor).absolute().inset_0(),
    globalThis.window.paint_path(
      ICON_TILE_PATH,
      Background.linear_gradient(180, withAlpha(bright, "14"), "#00000018").color_space("oklab"),
    ).absolute().inset_0(),
    globalThis.window.paint_path(
      ICON_TILE_RIM_PATH,
      Background.linear_gradient(175, withAlpha(bright, "20"), withAlpha(fg, "05")).color_space("oklab"),
    ).absolute().inset_0(),
    globalThis.window.paint_path(
      ICON_TILE_RIM_PATH,
      Background.linear_gradient(355, withAlpha(bright, "0c"), withAlpha(fg, "00")).color_space("oklab"),
    ).absolute().inset_0(),
  ];
}

function programIcon(program, t) {
  const box = h_flex().relative().w(ICON_SLOT).h(ICON_HEIGHT).flex_none().items_center().justify_center();
  if (program?.key === "program") {
    return box
      .children(glassTileLayers(t.foreground + "10", t))
      .text_color(t.muted)
      .child(art("terminal").size(13));
  }
  const icon = program?.icon;
  const glyph = !icon ? art("terminal").size(13) : program.tint ? svg(icon).size(13) : image(icon).size(14);
  return box
    .when(Boolean(program?.tile), el => el.children(glassTileLayers(program.tile, t)))
    .text_color(program?.color ?? t.muted)
    .child(glyph);
}

const THINKING_PEARL = "#e2d8c5";

function indicator(status, t, key = "working") {
  if (status === "working") {
    return div().relative().size(15).flex().items_center().justify_center()
      .child(div().id(`work-halo-${key}`).absolute().rounded_full().bg(`${THINKING_PEARL}44`)
        .size(12)
        .loop("opacity", { from: 0.12, to: 0.86, period: 1850, easing: "ease-in-out" })
        .loop("width", { from: 7, to: 13, period: 1850, easing: "ease-in-out" })
        .loop("height", { from: 7, to: 13, period: 1850, easing: "ease-in-out" }))
      .child(div().id(`work-core-${key}`).size(5).rounded_full().bg(THINKING_PEARL)
        .loop("opacity", { from: 0.62, to: 1.0, period: 1850, easing: "ease-in-out" }));
  }
  if (status === "blocked") return div().size(14).rounded(4).bg(t.blocked + "26").text_color(t.blocked)
    .text_size(10).font_bold().flex().items_center().justify_center().child("!");
  if (status === "done") return div().size(5).rounded_full().bg(t.ansi2 ?? t.done);
  return div();
}

function unpushed(id, ahead, t, size = 12) {
  const tip = `${ahead} unpushed ${ahead === 1 ? "commit" : "commits"}`;
  return div().id(`unpushed-${id}`).flex().items_center().justify_center()
    .text_color(t.dim).opacity(0.8).tooltip(tip)
    .child(svg("mods/personal-spaces/arrow-up.svg").size(size));
}

function gitKey(machine, cwd) {
  return cwd ? JSON.stringify([machine ?? null, cwd]) : null;
}

function trailing(element) {
  return div().w(STATUS_SLOT).flex_none().flex().items_center().justify_center().child(element);
}

function fade(id, on, color, duration) {
  return div().id(id).absolute().inset_0().bg(color)
    .opacity(on ? 1 : 0).transition("opacity", { duration, easing: "ease-out" });
}

const GLASS_RECT = PathBuilder.fill()
  .move_to("0%", "0%").line_to("100%", "0%")
  .line_to("100%", "100%").line_to("0%", "100%")
  .close().build();

const pillPaths = new Map();
function pillPath(w, h) {
  const width = Math.max(h, Math.round(w));
  const key = `${width}x${h}`;
  if (!pillPaths.has(key)) {
    const r = h / 2;
    const k = r * 0.5522847498;
    pillPaths.set(key, PathBuilder.fill()
      .move_to(r, 0)
      .line_to(width - r, 0)
      .cubic_bezier_to(width, r, width - r + k, 0, width, r - k)
      .cubic_bezier_to(width - r, h, width, r + k, width - r + k, h)
      .line_to(r, h)
      .cubic_bezier_to(0, r, r - k, h, 0, r + k)
      .cubic_bezier_to(r, 0, 0, r - k, r - k, 0)
      .close()
      .build());
  }
  return pillPaths.get(key);
}

const rgb = hex => (hex?.length === 9 ? hex.slice(0, 7) : hex) ?? "#000000";
const withAlpha = (hex, aa) => `${rgb(hex)}${aa}`;

function glassHighlight(side, color, peak) {
  const from = withAlpha(color, "00");
  const to = withAlpha(color, peak);
  const angle = side === "left" ? 90 : 270;
  return globalThis.window.paint_path(GLASS_RECT, Background.linear_gradient(angle, from, to).color_space("oklab"))
    .absolute().top(0).bottom(0).w("50%")
    .when(side === "left", el => el.left(0))
    .when(side === "right", el => el.right(0));
}

function glassPill(id, on, t, pillWidth, { held = false, rim = null, duration = 130 } = {}) {
  const fg = rgb(t.foreground);
  const chrome = rgb(t.chrome);
  const inset = ROW_HEIGHT / 2;
  // Subtle volume on the active pill; gentle translucent glass when dragged over other rows.
  const topSheen = held ? withAlpha(fg, "1a") : withAlpha(fg, "17");
  const bottomShade = held ? withAlpha(fg, "10") : withAlpha(fg, "12");
  const borderColor = held ? withAlpha(fg, "1c") : (rim?.color && rim.width > 0 ? (t[rim.color] ?? rim.color) : withAlpha(fg, "12"));
  const borderWidth = held ? 1 : (rim?.width > 0 ? rim.width : 1);
  return div().id(id).absolute().inset_0().rounded_full()
    .opacity(on ? 1 : 0).transition("opacity", { duration, easing: "ease-out" })
    .when(held, el => el.bg(withAlpha(chrome, "66")))
    .child(globalThis.window.paint_path(pillPath(pillWidth, ROW_HEIGHT), Background.linear_gradient(180, topSheen, bottomShade).color_space("oklab"))
      .absolute().inset_0())
    // Faint top highlight for a whisper of glass thickness
    .child(div().absolute().top(1).left(inset).right(inset).h(1)
      .child(glassHighlight("left", fg, held ? "1a" : "0e"))
      .child(glassHighlight("right", fg, held ? "1a" : "0e")))
    .child(div().absolute().inset_0().rounded_full().border(borderWidth).border_color(borderColor));
}

export default class Sidebar extends View {
  init(_props, cx) {
    const p = props();
    if (p?.rowMenu || p?.newMenu) {
      this.menuIndex = 0;
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    this.hovered = new Set();
    this.machines = [];
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.foldedSpaces = new Set(JSON.parse(localStorage.getItem("spaces.folded") ?? "[]"));
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    this.agentTitles = {};
    try {
      const saved = JSON.parse(localStorage.getItem("tab.agentTitles") ?? "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) this.agentTitles = saved;
    } catch {}
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.scroll = ScrollHandle.new();
    this.navigation = [];
    this.git = {};
    this.checked = {};
    this.unsure = new Set();
    this.pending = new Set();
    this.watching = new Map();
    this.busy = {};
    this.ready = {};
    this.refreshing = false;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    if (!checking()) {
      this.checkGit(cx);
      cx.timer.every(1000, cx => this.checkGit(cx));
    }
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next") this.navigate(1);
        if (command === "prev") this.navigate(-1);
        if (command === "agent-next") this.navigateAgent(1);
        if (command === "agent-prev") this.navigateAgent(-1);
      }
    });
  }

  navigate(step) {
    const rows = this.navigation;
    if (!rows.length) return;
    const active = focused()?.tab;
    const from = rows.findIndex(row => row.tab === active);
    const index = from < 0 ? (step > 0 ? 0 : rows.length - 1) : (from + step + rows.length) % rows.length;
    const target = rows[index];
    this.drag = null;
    if (target.tab !== active) run("tab.select", { id: target.tab });
    this.scroll.scroll_to_item(target.index);
  }

  navigateAgent(step) {
    const focus = focused();
    const { byTab } = tabDetails();
    const order = spaces().flatMap(space => space.tabs.flatMap(tab => {
      const list = byTab.get(tab.id)?.agents ?? [];
      // A shell or mod pane still gives the cycle a starting position.
      return tab.id === focus?.tab && !list.some(a => a.address === focus.terminal)
        ? [{ address: focus.terminal }, ...list] : list;
    }));
    if (step < 0) order.reverse();
    const from = order.findIndex(a => a.address === focus?.terminal);
    for (let n = 1; n <= order.length; n++) {
      const agent = order[(from + n) % order.length];
      if (!(rank[agent.status] > rank.idle)) continue;
      if (agent.address !== focus?.terminal) run("agent.focus", { terminal: agent.address });
      break;
    }
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter(m => !m.temporary);
      } catch {}
      cx.notify();
    });
  }

  aheadOf(row) {
    const key = gitKey(row.space?.machine, row.cwd);
    return key ? (this.git[key]?.ahead ?? 0) : 0;
  }

  checkGit(cx) {
    const now = Date.now();
    const { byTab } = tabDetails();
    const keys = new Set();
    const keyByPane = new Map();
    for (const space of spaces()) {
      for (const row of tabRows(space, byTab)) {
        const key = gitKey(space.machine, row.cwd);
        if (!key) continue;
        keys.add(key);
        for (const pane of byTab.get(row.tab.id)?.panes ?? []) keyByPane.set(pane.pane, key);
      }
    }
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map(g => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter(k => !(k in this.git)));
    const busy = {};
    for (const p of panes()) {
      if (!p.terminal) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        const key = keyByPane.get(p.pane);
        const repo = key ? this.git[key]?.repo : null;
        if (key) due.add(key);
        if (repo) for (const k of keys) if (this.git[k]?.repo === repo) due.add(k);
      }
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window()?.active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > GIT_FALLBACK) due.add(k);
      }
    }
    if (due.size) this.refreshGit(due, cx);
  }

  refreshGit(keys, cx) {
    for (const key of keys) this.pending.add(key);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      let changed = false;
      while (this.pending.size) {
        const batch = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(GIT_AT_ONCE, batch.length) }, async () => {
          while (next < batch.length) {
            if (await this.checkOneGit(batch[next++], cx)) changed = true;
          }
        }));
      }
      this.refreshing = false;
      if (changed) cx.notify();
    });
  }

  async checkOneGit(key, cx) {
    const [on, cwd] = JSON.parse(key);
    const prev = this.git[key]?.ahead ?? 0;
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const [common, counts] = await Promise.all([
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on, timeout: 5000 }),
        exec("git", ["rev-list", "--count", "@{upstream}..HEAD"], { cwd, on, timeout: 5000 }),
      ]);
      if (common.code !== 0) {
        if (!/not a git repository/i.test(common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else {
          this.git[key] = null;
        }
        return (this.git[key]?.ahead ?? 0) !== prev;
      }
      const repo = common.stdout.trim();
      const ahead = counts.code === 0 ? (Number(counts.stdout.trim()) || 0) : 0;
      this.git[key] = { repo: JSON.stringify([on, repo]), ahead };
      if (!on) this.watchRepo(repo, cx);
      return ahead !== prev;
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
      return false;
    }
  }

  watchRepo(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async cx => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter(k => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code === 0) return;
          let error;
          try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
          throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add", ...(machine.via ? ["--via", machine.target] : [machine.target]), "--name", name];
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  newMenu(p, t) {
    const scoped = p?.machine !== undefined;
    const targetMachine = scoped ? (p.machine || null) : undefined;
    const all = spaces();
    const space = scoped
      ? (all.find(s => (s.machine ?? null) === targetMachine && s.active) ?? all.find(s => (s.machine ?? null) === targetMachine))
      : all.find(s => s.active);
    const items = [];
    if (space || !scoped) {
      items.push(["terminal", "Terminal", () => run("tab.new", { space: space?.id })]);
    }
    items.push(["plus", "New space", () => run("space.new", scoped ? { machine: p.machine } : {})]);
    if (space) {
      const paneInSpace = panes().find(pane => pane.focused && space.tabs.some(tab => tab.id === pane.tab));
      const folder = paneInSpace?.cwd ?? space.folder;
      const worktree = (action, width, height) => () => openOverlay({ mod: "worktree", kind: "dialog", width, height,
        props: { space: space.id, folder, action } });
      items.push(
        ["branch", "New worktree…", worktree("new", 460, 280)],
        ["branch", "Open worktree…", worktree("open", 560, 480)],
      );
    }
    if (!scoped) {
      items.push(["server", "New host…", () => run("mod.open", { name: "machine-add" })]);
    }
    return this.menu(p, t, items);
  }

  rowMenu(p, t) {
    const group = spaces().find(s => s.id === p.space);
    const tab = group?.tabs.find(tab => tab.id === p.rowMenu);
    if (!tab) return div();
    const spaceMenu = () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: group.id } } });
    const list = tabDetails().byTab.get(tab.id)?.agents ?? [];
    const items = [
      ["square-pen", "Rename tab", () => run("tab.rename", { id: tab.id })],
      ["plus", "New tab in this space", () => run("tab.new", { space: group.id })],
      ["folder", `Space actions: ${group.name}`, spaceMenu],
      ["x", "Close tab", () => run("tab.close", { id: tab.id })],
      ...list.map(a => ["terminal", a.pane_name || a.name || a.template || a.program?.name || a.address,
        () => a.depth ? run("terminal.peek", { terminal: a.address }) : run("agent.focus", { terminal: a.address }), a]),
    ];
    return this.menu(p, t, items);
  }

  menu(p, t, items) {
    const choose = fn => { closeOverlay(p.overlay); fn(); };
    return v_flex().id("sidebar-menu").track_focus(this.handle).w_full().max_h(440).overflow_y_scrollbar().p(5).bg(t.popover)
      .on_key_down((e, cx) => {
        const delta = e.key === "up" ? -1 : e.key === "down" ? 1 : 0;
        if (!delta && e.key !== "enter") return;
        cx.stop_propagation();
        if (delta) { this.menuIndex = (this.menuIndex + delta + items.length) % items.length; cx.notify(); }
        else if (items[this.menuIndex]) choose(items[this.menuIndex][2]);
      })
      .children(items.map(([icon, label, action, agent], i) => v_flex()
        .when(i === 4 && Boolean(agent), el => el.child(div().px(8).pt(8).pb(3).text_size(11).text_color(t.dim).child("Agents in this tab")))
        .child(h_flex().id(`action-${i}`).h(30).pl(8 + Math.min(agent?.depth ?? 0, 4) * 12).pr(5).gap(7).items_center().rounded(6)
          .bg(i === this.menuIndex ? t.raised : t.popover).hover(s => s.bg(t.hover)).text_color(t.foreground).text_size(12)
          .on_click(() => choose(action))
          .child(agent ? programIcon(agent.program, t) : art(icon).size(13).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().child(label))
          .when(Boolean(agent), el => el.child(indicator(agent.status, t, `menu-${agent.address}`)))
          .when(agent?.depth === 0, el => el.child(div().id(`agent-pin-${agent.address}`).p(4).rounded(4).text_color(agent.pinned ? t.accent : t.dim)
            .hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(agent.pinned ? "Unpin agent" : "Pin agent")
            .on_click((_e, cx) => { cx.stop_propagation(); run("terminal.pin", { terminal: agent.address, pinned: !agent.pinned }); })
            .child(art(agent.pinned ? "pin-off" : "pin").size(12)))))));
  }

  startDrag(rows, i, e, cx, scopeKey = null) {
    const { space, tab } = rows[i];
    const wasMoving = Boolean(this.drag?.moving);
    this.drag = null;
    if (tab && e.click_count === 2) { run("tab.rename", { id: tab.id }); cx.notify(); return; }
    this.drag = { rows, i, machine: space.machine ?? null, scope: scopeKey ?? (space.machine ?? null), start: e.position.y,
      origin: e.bounds.y - i * PITCH, scroll: this.scroll.offset().y, delta: 0, target: i };
    if (wasMoving) cx.notify();
  }

  trackDrag(e, cx, release = false) {
    const d = this.drag;
    if (!d || d.settling) return;
    if (!release && e.pressed_button !== "left") { this.drag = null; if (d.moving) cx.notify(); return; }
    const dy = e.position.y - d.start;
    const scroll = this.scroll.offset().y - d.scroll;
    const y = e.position.y - d.origin + scroll;
    const local = e.local_position;
    const inside = local.x >= 0 && local.x < e.bounds.width && local.y >= 0 && local.y < e.bounds.height
      && y >= 0 && y < d.rows.length * PITCH - ITEM_GAP;
    const target = inside ? Math.floor((y + ITEM_GAP / 2) / PITCH) : -1;
    const wasMoving = Boolean(d.moving);
    d.moving ||= Math.abs(dy) >= 4;
    d.delta = dy + scroll;
    d.target = target;
    if (release) {
      const from = d.rows[d.i], to = d.rows[target];
      if (!d.moving) {
        this.drag = null;
        if (target === d.i) run(from.tab ? "tab.select" : "space.select", { id: from.tab?.id ?? from.space.id });
      } else {
        d.settling = true;
        if (to && to.space.id !== from.space.id) run("space.move", { id: from.space.id, index: to.space.index });
        else if (to?.tab && target !== d.i) run("tab.move", { id: from.tab.id, index: to.tab.index });
        cx.timer.after(240, cx => { if (this.drag === d) { this.drag = null; cx.notify(); } });
      }
      cx.notify();
    } else if (d.moving || wasMoving) {
      cx.notify();
    }
  }

  dragList(d, render, currentRows, t, pillWidth) {
    const { rows, i, target } = d;
    const source = rows[i].space.id, dest = rows[target]?.space.id;
    const group = dest != null && dest !== source;
    const indices = rows.map((_, n) => n);
    const lifted = group ? indices.filter(n => rows[n].space.id === source) : [i];
    const others = indices.filter(n => !lifted.includes(n));
    const order = [...others];
    let insert = lifted[0];
    if (group) {
      const targets = others.filter(n => rows[n].space.id === dest);
      insert = target < i ? others.indexOf(targets[0]) : others.indexOf(targets[targets.length - 1]) + 1;
    } else if (target >= 0) insert = target;
    order.splice(insert, 0, ...lifted);
    // Hit-test original slots, not these moving surfaces. Paint the pickup last.
    return div().id("reorder-list").relative().h(rows.length * PITCH - ITEM_GAP).flex_none()
      .children([...others, ...lifted].map(n => {
        const row = rows[n], key = row.tab?.id ?? row.space.id;
        const held = lifted.includes(n) && d.moving;
        const follow = held ? d.delta : 0;
        const slide = held && !d.settling ? 0 : (order.indexOf(n) - n) * PITCH - follow;
        return div().id(`track-${key}`).absolute().left(0).right(0).top(n * PITCH + follow).h(ROW_HEIGHT)
          .child(div().id(`slide-${key}`).absolute().left(0).right(0).top(slide).h(ROW_HEIGHT).spring("top", SLIDE)
            .when(held, el => el.rounded_full().shadow_sm().cursor_grabbing()
              .child(glassPill(`held-${key}`, true, t, pillWidth, { held: true, duration: 90 })))
            .child(render(row, held).when(Boolean(d.settling), el => el.on_mouse_down("left", (e, cx) => {
              const index = currentRows.findIndex(r => (r.tab?.id ?? r.space.id) === key);
              if (index >= 0) this.startDrag(currentRows, index, e, cx, d.scope);
            }))));
      }));
  }

  row(row, t, collapsed, rim, pillWidth, held = false) {
    const { tab, space, title, program, branch, status, active } = row;
    const id = `tab-${tab.id}`;
    const closeId = `tab-close-${tab.id}`;
    const hovered = this.hovered.has(id);
    const closeHovered = hovered && this.hovered.has(closeId);
    const showClose = !collapsed && hovered && !this.drag?.moving && !held;
    const hasStatus = status === "working" || status === "blocked" || status === "done";
    const ahead = collapsed && !hasStatus ? this.aheadOf(row) : 0;
    const unpushedText = ahead > 0 ? `${ahead} unpushed ${ahead === 1 ? "commit" : "commits"}` : null;
    const context = [title, space.name, branch && branch !== space.name && branch, statusName[status], unpushedText].filter(Boolean).join("\n");
    const statusEl = hasStatus ? indicator(status, t, `${held ? "held-" : ""}${tab.id}`) : ahead > 0 ? unpushed(tab.id, ahead, t, 10) : div();
    const closeEl = div().id(closeId).size(18).rounded(4).flex().items_center().justify_center()
      .on_hover((on, cx) => { on ? this.hovered.add(closeId) : this.hovered.delete(closeId); cx.notify(); })
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.hovered.delete(id);
        this.hovered.delete(closeId);
        cx.notify();
        run("tab.close", { id: tab.id });
      })
      .tooltip("Close tab")
      .child(svg("mods/personal-spaces/x.svg").size(12).text_color(closeHovered ? (t.ansi15 ?? t.foreground) : t.dim));
    return h_flex().id(id).relative().h(ROW_HEIGHT).flex_none().rounded_full().items_center()
      .on_hover((on, cx) => {
        if (on) this.hovered.add(id);
        else { this.hovered.delete(id); this.hovered.delete(closeId); }
        cx.notify();
      })
      .when(collapsed, el => el.justify_center())
      .when(!collapsed, el => el.px(TAB_INSET).gap(7))
      .when(!this.drag?.moving && collapsed, el => el.tooltip(context))
      .on_mouse_down("right", () => openOverlay({ mod: "personal-spaces", kind: "popup", width: 244, props: { rowMenu: tab.id, space: space.id } }))
      .when(!held, el => el.child(glassPill(`selected-${id}`, active, t, pillWidth, { rim, duration: 130 })))
      .when(collapsed && !this.drag?.moving, el => el.child(fade(`hover-${id}`, hovered && !active, t.foreground + "0a", hovered ? 100 : 150).rounded_full()))
      .child(programIcon(program, t))
      .when(!collapsed, el => el
        .child(div().flex_1().min_w(0).truncate().text_color(active || (hovered && !this.drag?.moving) || status === "blocked" ? t.foreground : t.muted).child(title))
        .child(trailing(showClose ? closeEl : statusEl)))
      .when(collapsed && (hasStatus || ahead > 0), el => el.child(div().absolute().right(3).top(3).child(statusEl)));
  }

  machineGroup(name, groups, state, t, collapsed, multiMachine, rim, pillWidth) {
    const id = name ?? "local";
    const repair = this.reconnecting[name];
    const machine = this.machines.find(m => m.name === name) ?? repair?.machine;
    const rebuilding = repair || (machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? ""));
    const folded = this.folded.has(name);
    const loading = state === "loading" || (!state && machine?.state === "connected");
    const offline = name !== null && (state === "unavailable" || (!state && machine?.state && machine.state !== "connected"));
    const toggle = (_e, cx) => {
      folded ? this.folded.delete(name) : this.folded.add(name);
      localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
      cx.notify();
    };
    const headingId = `machine-${id}`;
    const addId = `machine-add-${id}`;
    const hovered = this.hovered.has(headingId);
    const addHovered = hovered && this.hovered.has(addId);
    const ink = el => el.text_color(t.muted).opacity(hovered ? 1 : 0.68)
      .transition("opacity", { duration: hovered ? 100 : 150, easing: "ease-out" });
    const heading = h_flex().id(headingId).h(26).flex_none().gap(7).rounded(7).items_center().text_size(13).text_color(t.dim)
      .on_click(toggle)
      .on_hover((on, cx) => {
        if (on) this.hovered.add(headingId);
        else { this.hovered.delete(headingId); this.hovered.delete(addId); }
        cx.notify();
      })
      .when(collapsed, el => el.justify_center())
      .when(!collapsed, el => el.pl(TAB_INSET).pr(TAB_INSET).when(!folded, heading => heading.mb(5 - ITEM_GAP)))
      .child(ink(h_flex().id(`${headingId}-icon`).w(ICON_SLOT).flex_none().items_center()
        .when(collapsed, el => el.justify_center())
        .when(!collapsed, el => el.justify_start()))
        .child(art(name ? "server" : "monitor").size(name ? 16 : 17)
          .when(!collapsed, el => el.ml(name ? -2 : -1.5))))
      .when(!collapsed, el => el.child(ink(div().id(`${headingId}-label`).flex_1().min_w(0).truncate().font_family("Geist").font_semibold()).child(name ?? "This computer"))
        .when(!loading && !offline && !rebuilding && !folded, el => el.child(trailing(
          div().id(addId).size(20).rounded(5).flex().items_center().justify_center()
            .opacity(hovered ? 1 : 0).transition("opacity", { duration: hovered ? 100 : 150, easing: "ease-out" })
            .on_hover((on, cx) => { on ? this.hovered.add(addId) : this.hovered.delete(addId); cx.notify(); })
            .tooltip("New space")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.hovered.delete(headingId);
              this.hovered.delete(addId);
              cx.notify();
              run("space.new", { machine: name ?? "" });
            })
            .child(svg("mods/personal-spaces/plus.svg").size(13).text_color(addHovered ? (t.ansi15 ?? t.foreground) : t.dim)))))
        .when(folded, el => {
          const status = groups.flatMap(group => group.rows).reduce((top, row) => urgency(top, row.status), null);
          return el.child(trailing(indicator(status, t, `machine-${id}`)));
        }));
    const items = [{ element: heading }];
    if (folded) return items;
    if (rebuilding && !collapsed) {
      items.push({ element: h_flex().px(TAB_INSET).gap(6).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().truncate().child(repair?.error || "Machine replaced"))
        .child(div().id(`reconnect-${id}`).text_color(t.foreground).on_click((_e, cx) => this.reconnect(machine, cx)).child(repair?.busy ? "Connecting…" : "Connect")) });
      return items;
    }
    const render = (row, held = false) => {
      if (row.tab) return this.row(row, t, collapsed, rim, pillWidth, held);
      const { space } = row;
      return h_flex().id(`empty-space-${space.id}`).h(ROW_HEIGHT).gap(7).items_center().rounded(12).text_color(t.muted)
        .when(collapsed, el => el.justify_center()).when(!collapsed, el => el.px(TAB_INSET))
        .when(!this.drag?.moving, el => el.hover(s => s.bg(t.hover)).tooltip(space.name))
        .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: space.id } } }))
        .child(h_flex().w(ICON_SLOT).flex_none().items_center().justify_center().child(art("folder").size(14)))
        .when(!collapsed, el => el.child(div().truncate().child(space.name)));
    };
    if (collapsed) {
      const rows = groups.flatMap(({ space, rows }) => space.tabs.length ? rows : [{ space }]);
      if (this.drag?.moving && this.drag.scope === name) {
        items.push({ element: this.dragList(this.drag, render, rows, t, pillWidth), slots: rows.map(row => row.tab?.id) });
      } else rows.forEach((row, i) => items.push({ tab: row.tab?.id, element: render(row)
        .on_mouse_down("left", (e, cx) => this.startDrag(rows, i, e, cx, name)) }));
      return items;
    }
    groups.forEach(({ space, rows }, gi) => {
      if (gi > 0) items.push({ element: div().h(8 - ITEM_GAP).flex_none() });
      const spFolded = this.foldedSpaces.has(space.id);
      const spId = `space-${space.id}`;
      const spAddId = `space-add-${space.id}`;
      const spHovered = this.hovered.has(spId);
      const spAddHovered = spHovered && this.hovered.has(spAddId);
      const spStatus = rows.reduce((top, row) => urgency(top, row.status), null);
      const spAhead = rows.reduce((max, row) => Math.max(max, this.aheadOf(row)), 0);
      const toggleSpace = (_e, cx) => {
        spFolded ? this.foldedSpaces.delete(space.id) : this.foldedSpaces.add(space.id);
        localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
        cx.notify();
      };
      const spaceHeading = h_flex().id(spId).h(22).flex_none().px(TAB_INSET).gap(6).items_center().rounded(6)
        .on_click(toggleSpace)
        .on_hover((on, cx) => {
          if (on) this.hovered.add(spId);
          else { this.hovered.delete(spId); this.hovered.delete(spAddId); }
          cx.notify();
        })
        .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: space.id } } }))
        .child(div().id(`${spId}-label`).flex_1().min_w(0).truncate().font_family("Geist").font_semibold().text_size(11.5)
          .text_color(t.muted).opacity(spHovered ? 1 : 0.68)
          .transition("opacity", { duration: spHovered ? 100 : 150, easing: "ease-out" })
          .child(space.name))
        .when(spAhead > 0 && !spHovered && !spFolded, el => el.child(
          h_flex().id(`sp-ahead-${space.id}`).gap(2).items_center().text_size(10.5).text_color(t.dim).opacity(0.8)
            .tooltip(`${spAhead} unpushed ${spAhead === 1 ? "commit" : "commits"}`)
            .child(svg("mods/personal-spaces/arrow-up.svg").size(10))
            .child(String(spAhead))))
        .when(spFolded && Boolean(spStatus) && !spHovered, el => el.child(trailing(indicator(spStatus, t, `sf-${space.id}`))))
        .when(spHovered, el => el.child(trailing(
          div().id(spAddId).size(18).rounded(4).flex().items_center().justify_center()
            .on_hover((on, cx) => { on ? this.hovered.add(spAddId) : this.hovered.delete(spAddId); cx.notify(); })
            .tooltip("New tab")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.hovered.delete(spId);
              this.hovered.delete(spAddId);
              cx.notify();
              run("tab.new", { space: space.id });
            })
            .child(svg("mods/personal-spaces/plus.svg").size(12).text_color(spAddHovered ? (t.ansi15 ?? t.foreground) : t.dim)))));
      items.push({ element: spaceHeading });
      if (spFolded || !rows.length) return;
      const scope = `space:${space.id}`;
      if (this.drag?.moving && this.drag.scope === scope) {
        items.push({ element: this.dragList(this.drag, render, rows, t, pillWidth), slots: rows.map(row => row.tab?.id) });
      } else rows.forEach((row, i) => items.push({ tab: row.tab?.id, element: render(row)
        .on_mouse_down("left", (e, cx) => this.startDrag(rows, i, e, cx, scope)) }));
    });
    const note = loading ? "Loading…" : offline ? (machine?.state ?? "Offline").replace(/_/g, " ") : null;
    if (note) items.push({ element: div().px(TAB_INSET).py(3).text_size(11.5).text_color(t.dim).child(note) });
    return items;
  }

  syncAgentTitles(byTab, byTerminal) {
    let changed = false;
    const activeAgents = new Set();
    for (const data of byTab.values()) {
      for (const pane of data.panes) {
        if (!pane.terminal || !pane.program?.agent) continue;
        activeAgents.add(pane.terminal);
        const term = byTerminal.get(pane.terminal);
        const report = term?.report;
        const working = (report?.state ?? term?.status) === "working";
        const msg = usefulReportMsg(report?.title, pane.program)
          || (working ? usefulReportMsg(report?.msg, pane.program) : null);
        if (msg && this.agentTitles[pane.terminal] !== msg) {
          this.agentTitles[pane.terminal] = msg;
          changed = true;
        }
      }
    }
    for (const addr of Object.keys(this.agentTitles)) {
      if (!activeAgents.has(addr)) {
        delete this.agentTitles[addr];
        changed = true;
      }
    }
    if (changed && !checking()) localStorage.setItem("tab.agentTitles", JSON.stringify(this.agentTitles));
  }

  render() {
    const t = theme();
    const p = props();
    if (p?.newMenu) return this.newMenu(p, t);
    if (p?.rowMenu) return this.rowMenu(p, t);
    const root = layout();
    const width = findNode(root, "sidebar")?.size?.px ?? 268;
    const collapsed = width < 160;
    const pillWidth = width - 2 * (collapsed ? 3 : LIST_INSET);
    const rim = findNode(root, "main")?.content?.pane?.focus;
    const allSpaces = spaces();
    const states = new Map(machines().map(m => [m.name, m.layout]));
    const remote = new Set([...allSpaces.map(s => s.machine), ...this.machines.map(m => m.name), ...states.keys(), ...Object.keys(this.reconnecting)].filter(Boolean));
    const { byTab, byTerminal } = tabDetails();
    this.syncAgentTitles(byTab, byTerminal);
    const order = [];
    const items = [];
    this.navigation = [];
    // Keyboard navigation uses the saved slots, never a transient drag preview.
    let slot = 0;
    for (const name of [null, ...[...remote].sort()]) {
      if (items.length) { items.push(div().h(13 - 2 * ITEM_GAP).flex_none()); slot++; }
      const mine = allSpaces.filter(s => (s.machine ?? null) === name).sort((a, b) => a.index - b.index);
      const groups = mine.map(space => ({ space, rows: tabRows(space, byTab, byTerminal, this.agentTitles) }));
      order.push(...groups.flatMap(({ rows }) => rows.flatMap(row => row.agents.filter(a => a.depth === 0).map(a => a.address))));
      for (const { element, tab, slots = [tab] } of this.machineGroup(name, groups, states.get(name), t, collapsed, remote.size > 0, rim, pillWidth)) {
        for (const id of slots) {
          if (id) this.navigation.push({ tab: id, index: slot });
          slot++;
        }
        items.push(element);
      }
    }
    setAgentOrder(order);
    const toolbar = (id, label, icon, action, iconSize = CHROME_ICON_SIZE, restOpacity = 1) => {
      const hovered = this.hovered.has(id);
      const src = icon.includes("/") ? svg(icon) : art(icon);
      return h_flex().id(id).relative().size(TOOL_SIZE).rounded(6).items_center().justify_center()
        .text_color(t.muted).opacity(hovered ? 1 : restOpacity).transition("opacity", { duration: hovered ? 100 : 150, easing: "ease-out" })
        .hover(el => el.text_color(t.foreground)).tooltip(label).on_click(action)
        .on_hover((on, cx) => { on ? this.hovered.add(id) : this.hovered.delete(id); cx.notify(); })
        .child(fade(`hover-${id}`, hovered, t.foreground + "0d", hovered ? 100 : 150).rounded(6))
        .child(src.size(iconSize));
    };
    return v_flex().id("sidebar-lists").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_hover((on, cx) => { if (!on && this.hovered.size) { this.hovered.clear(); cx.notify(); } })
      .child(h_flex().px(collapsed ? 4 : 10).py(7).gap(2).items_center().flex_none()
        .when(collapsed, el => el.flex_col().justify_center())
        .when(!collapsed, el => el.pt(11)
          .pl(LIST_INSET + TAB_INSET - 6)
          .pr(LIST_INSET + TAB_INSET + (STATUS_SLOT - TOOL_SIZE) / 2))
        .child(toolbar("sidebar-toggle-width", collapsed ? "Expand sidebar" : "Collapse sidebar", "sidebar", () => {
          if (!collapsed) setShared("sidebar.width", width);
          run("layout.resize", { id: "sidebar", px: collapsed ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
        }))
        .when(!collapsed, el => el.child(div().flex_1()))
        .child(toolbar("sidebar-new", "New tab, space, worktree or host", "mods/personal-spaces/plus.svg", () => addMenu(), 16)))
      .child(v_flex().id("sidebar-scroll").flex_1().min_h(0).px(collapsed ? 3 : LIST_INSET).pb(8).gap(ITEM_GAP)
        .overflow_y_scrollbar().track_scroll(this.scroll)
        .on_window_mouse_move((e, cx) => this.trackDrag(e, cx))
        .on_window_mouse_up("left", (e, cx) => this.trackDrag(e, cx, true)).children(items));
  }
}
