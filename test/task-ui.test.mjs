import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startStaticServer, withEdgePage } from "../qa/browser-harness.mjs";
import { pageHtml } from "../qa/mock-host.mjs";

test("task-ui 真实 DOM：按钮、状态订阅、运行/取消与销毁", async () => {
  const root = path.resolve(import.meta.dirname, "..");
  const html = pageHtml({ modules: ["/src/task-ui.js"] });
  const { server, baseUrl } = await startStaticServer(root, { "/task-ui.html": html });
  try {
    const result = await withEdgePage(baseUrl + "/task-ui.html", ({ evalJS }) => evalJS("(async () => { const mod = await import('/src/task-ui.js'); let state = 'idle'; let runCalls = 0; let cancelCalls = 0; let notify; const controller = { statuses: () => [{ role: 'sigon', status: state, history: [] }, { role: 'sogon', status: 'idle', history: [] }, { role: 'archive', status: 'idle', history: [] }], available: () => ['sigon','sogon','archive'], run: () => { runCalls++; state = 'running'; notify?.(); return Promise.resolve({ status: 'ok' }); }, cancel: () => { cancelCalls++; state = 'cancelled'; notify?.(); return true; }, subscribe: (fn) => { notify = fn; return () => { notify = null; }; } }; const mounted = mod.mountTaskBar({ document, controller }); const ids = ['ny-task-sigon','ny-task-sogon','ny-task-archive']; const initial = { present: ids.every((id) => !!document.getElementById(id)), status: document.getElementById('ny-task-sigon')?.dataset.status }; document.getElementById('ny-task-sigon').click(); await new Promise((r) => setTimeout(r, 10)); const running = { calls: runCalls, state: document.getElementById('ny-task-sigon')?.dataset.status }; await new Promise((r) => setTimeout(r, 350)); document.getElementById('ny-task-sigon').click(); await new Promise((r) => setTimeout(r, 10)); const cancelled = { cancelCalls, state: document.getElementById('ny-task-sigon')?.dataset.status }; mounted.destroy(); return { initial, running, cancelled, removed: !document.getElementById('ny-task-bar') }; })()"));
    assert.equal(result.initial.present, true);
    assert.equal(result.initial.status, "idle");
    assert.equal(result.running.calls, 1);
    assert.equal(result.running.state, "running");
    assert.equal(result.cancelled.cancelCalls, 1);
    assert.equal(result.cancelled.state, "cancelled");
    assert.equal(result.removed, true);
  } finally { server.close(); }
});
