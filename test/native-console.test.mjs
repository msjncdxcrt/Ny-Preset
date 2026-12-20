import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startStaticServer, withEdgePage } from "../qa/browser-harness.mjs";
import { pageHtml } from "../qa/mock-host.mjs";

test("native-console 三套面板：独立打开、手动运行/停止、输出保存、配置保存，全程无小白盒全局", async () => {
  const root = path.resolve(import.meta.dirname, "..");
  const html = pageHtml({ modules: [] });
  const { server, baseUrl } = await startStaticServer(root, { "/native-console.html": html });
  try {
    const result = await withEdgePage(baseUrl + "/native-console.html", ({ evalJS }) => evalJS(`(async () => { try {
      const mod = await import("/src/native-console.js");
      const tick = () => new Promise((r) => setTimeout(r, 25));
      const calls = { run: [], cancel: [], saveOutput: [], update: [] };
      const states = { sigon: { role: "sigon", status: "idle", history: [], output: null }, sogon: { role: "sogon", status: "idle", history: [], output: null }, archive: { role: "archive", status: "idle", history: [], output: null } };
      const subs = new Set(); const notify = () => { for (const fn of [...subs]) fn(); };
      const tasks = { sigon: { role: "sigon", label: "Ny-Sigon", name: "NY-Sigon主程序", enabled: true, auto: false, autoEnabled: false, interval: 10, timing: "any_message", outputs: ["summary"], all: "NY-Sigon", scaffold: [{ role: "user", text: "旧脚手架" }], userPref: { enabled: false, text: "", before: "", after: "", insertAt: 0 }, gen: { temperature: 1 }, clean: { anchors: ["STOP"], blockTags: [], stripComments: true }, extractRegex: "[a-z]+" } };
      const controller = { getTask: (role) => role === "sigon" ? tasks.sigon : role === "sogon" ? { role: "sogon", enabled: false, interval: 11, timing: "after_ai", outputs: ["关系进展"], scaffold: [] } : { role: "archive", enabled: false, interval: 25, timing: "any_message", outputs: ["世界观"], scaffold: [] }, status: (role) => states[role], run: async (role) => { calls.run.push(role); states[role] = { ...states[role], status: "ok", endedAt: Date.now(), rounds: 1, output: { text: "新输出-" + role, tags: { summary: "新输出-" + role } }, history: [{ status: "ok", endedAt: Date.now(), output: { text: "新输出-" + role } }] }; notify(); return { role, status: "ok" }; }, cancel: (role) => { calls.cancel.push(role); states[role] = { ...states[role], status: "cancelled" }; notify(); return true; }, saveOutput: (role, text) => { calls.saveOutput.push({ role, text }); states[role] = { ...states[role], output: { text, tags: { summary: text } } }; notify(); return { ok: true }; }, updateConfig: (role, patch) => { calls.update.push({ role, patch }); if (role === "sigon") Object.assign(tasks.sigon, patch); return { ok: true }; }, subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); } };
      const made = Object.fromEntries(mod.NATIVE_PANEL_ROLES.map((role) => [role, mod.mountNativePanel({ document, role, controller })]));
      const before = { opened: mod.NATIVE_PANEL_ROLES.map((r) => made[r].isOpen()), lwbMissing: typeof window.XBTasks === "undefined" && typeof window.xiaobaiStreamingGeneration === "undefined", runCalls: calls.run.length };
      const archive = made.archive.open(); const title = archive.shadow.querySelector("h2")?.textContent; const rootId = archive.host.id; const drawerEl = document.getElementById("left-nav-panel"); const drawerMounted = { allInDrawer: mod.NATIVE_PANEL_ROLES.every((r) => made[r].host.parentElement === drawerEl && made[r].host.dataset.mount === "drawer"), openedByToggle: drawerEl.classList.contains("openDrawer"), covering: drawerEl.classList.contains("ny-native-covering"), visibility: getComputedStyle(archive.host).visibility, width: archive.host.getBoundingClientRect().width, mode: archive.host.dataset.mount };
      archive.shadow.querySelector("[data-action=run]").click(); await tick();
      const afterRun = { status: states.archive.status, badge: archive.shadow.querySelector("[data-badge]")?.textContent, previewHas: archive.shadow.querySelector(".preview")?.textContent.includes("新输出-archive"), runCalls: calls.run.length };
      // 模拟运行中，再点停止
      states.archive = { ...states.archive, status: "running" }; notify(); await tick();
      const cancelBtn = archive.shadow.querySelector("[data-action=cancel]"); const cancelEnabled = !cancelBtn.disabled; cancelBtn.click(); await tick();
      const afterCancel = { status: states.archive.status, cancelCalls: calls.cancel.length };
      // 输出页：编辑并保存
      archive.shadow.querySelector(".tab[data-tab=output]").click(); const editor = archive.shadow.querySelector("[data-output-editor]"); editor.value = "[世界观]手改后的输出[/世界观]"; editor.dispatchEvent(new Event("input", { bubbles: true })); archive.shadow.querySelector("[data-action=save-output]").click(); await tick();
      const outputSaved = { calls: calls.saveOutput.length, role: calls.saveOutput[0]?.role, text: calls.saveOutput[0]?.text, msg: archive.shadow.querySelector("[data-output-msg]")?.textContent };
      // 输出设置：自动、计划、脚手架、清理全部是真实 updateConfig
      archive.close(); const afterDrawerClose = { covering: drawerEl.classList.contains("ny-native-covering"), visibility: getComputedStyle(archive.host).visibility, shellOpen: archive.host.dataset.open }; const sigon = made.sigon.open(); sigon.shadow.querySelector(".tab[data-tab=settings]").click();
      const auto = sigon.shadow.querySelector("[data-field=auto]"); auto.click(); await tick();
      const interval = sigon.shadow.querySelector("[data-setting=interval]"); interval.value = "42"; const timing = sigon.shadow.querySelector("[data-setting=timing]"); timing.value = "after_ai"; sigon.shadow.querySelector("[data-action=save-schedule]").click(); await tick();
      const seg = sigon.shadow.querySelector("[data-scaffold='0']"); seg.value = "新的脚手架"; sigon.shadow.querySelector("[data-action=save-scaffold]").click(); await tick();
      const anchors = sigon.shadow.querySelector("[data-clean-anchors]"); anchors.value = "A" + String.fromCharCode(10) + "B"; sigon.shadow.querySelector("[data-action=save-clean]").click(); await tick();
      const patches = calls.update.map((x) => x.patch); const settingsNotice = sigon.shadow.querySelector("[data-settings-notice]")?.textContent;
      // 切换角色只保留一个面板打开；重复 open 不叠宿主
      const sogon = made.sogon.open(); await tick(); const onlyOne = { sigon: sigon.isOpen(), archive: archive.isOpen(), sogon: sogon.isOpen(), hostCount: document.querySelectorAll(".ny-native-host").length };
      sogon.close(); archive.open(); archive.close({ restoreFocus: false }); archive.destroy(); sogon.destroy(); sigon.destroy(); const cleaned = { hosts: document.querySelectorAll(".ny-native-host").length, subs: subs.size };
      return { before, title, rootId, drawerMounted, afterDrawerClose, afterRun, cancelEnabled, afterCancel, outputSaved, patches, settingsNotice, onlyOne, cleaned };
    } catch (e) { return { __error: String(e && e.stack || e) }; } })()`));
    console.log(JSON.stringify(result));
    assert.equal(result.before.lwbMissing, true);
    assert.deepEqual(result.before.opened, [false, false, false]);
    assert.equal(result.before.runCalls, 0);
    assert.equal(result.title, "NY-档案馆"); assert.equal(result.rootId, "ny-native-archive");
    assert.equal(result.drawerMounted.allInDrawer, true); assert.equal(result.drawerMounted.mode, "drawer"); assert.equal(result.drawerMounted.openedByToggle, true); assert.equal(result.drawerMounted.covering, true); assert.equal(result.drawerMounted.visibility, "visible"); assert.ok(result.drawerMounted.width > 100, "控制台应占据抽屉实际宽度而非零尺寸隐藏宿主");
    assert.deepEqual(result.afterDrawerClose, { covering: false, visibility: "hidden", shellOpen: "false" });
    assert.equal(result.afterRun.status, "ok"); assert.equal(result.afterRun.badge, "已完成"); assert.equal(result.afterRun.previewHas, true); assert.equal(result.afterRun.runCalls, 1);
    assert.equal(result.cancelEnabled, true); assert.equal(result.afterCancel.status, "cancelled"); assert.equal(result.afterCancel.cancelCalls, 1);
    assert.equal(result.outputSaved.calls, 1); assert.equal(result.outputSaved.role, "archive"); assert.match(result.outputSaved.text, /手改后的输出/); assert.match(result.outputSaved.msg, /已保存/);
    assert.equal(result.patches.some((p) => p.enabled === true), true);
    assert.equal(result.patches.some((p) => p.interval === 42 && p.timing === "after_ai"), true);
    assert.equal(result.patches.some((p) => p.scaffold?.[0]?.text === "新的脚手架" && p.scaffold?.[0]?.role === "user"), true);
    assert.equal(result.patches.some((p) => p.clean?.anchors?.join("|") === "A|B" && p.clean?.stripComments === true), true);
    assert.match(result.settingsNotice, /已保存/);
    assert.deepEqual(result.onlyOne, { sigon: false, archive: false, sogon: true, hostCount: 3 });
    assert.deepEqual(result.cleaned, { hosts: 0, subs: 0 });
  } finally { server.close(); }
});
