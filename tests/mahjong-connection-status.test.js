import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { uiStateFor } from "../src/ui/shared/state.jsx";
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createMahjongConnectionStatus,
  formatMahjongLatency,
  mahjongConnectionLevel,
} from "../src/ui/shared/connection-status.js";

function createHarness(t) {
  const window = new Window();
  const unmount = mountUi(window.document);
  t.after(async () => { unmount(); await window.happyDOM.close(); });
  const ui = uiStateFor(window.document);
  const element = window.document.querySelector("#connection-status");
  const latencyElement = window.document.querySelector("#connection-latency");
  const icons = Object.fromEntries(["strong", "medium", "weak"].map((level) => [level, element.querySelector(`[data-connection-level="${level}"]`)]));
  const status = createMahjongConnectionStatus({ publish: (connection) => ui.navigation.commit({ connection }) });
  const visibleIcons = () => Object.entries(icons).filter(([, icon]) => !icon.hasAttribute("hidden")).map(([level]) => level);
  return { status, ui, element, latencyElement, icons, visibleIcons };
}

test("mahjong latency buckets cover the boundary between signal levels", () => {
  assert.equal(mahjongConnectionLevel(0), "strong");
  assert.equal(mahjongConnectionLevel(100), "strong");
  assert.equal(mahjongConnectionLevel(101), "medium");
  assert.equal(mahjongConnectionLevel(220), "medium");
  assert.equal(mahjongConnectionLevel(221), "weak");
  assert.equal(mahjongConnectionLevel(4000), "weak");
  for (const invalid of [-1, NaN, Infinity, "", "slow", null, undefined]) {
    assert.equal(mahjongConnectionLevel(invalid), "");
  }
});

test("mahjong latency text rounds to whole milliseconds", () => {
  assert.equal(formatMahjongLatency(86.4), "86ms");
  assert.equal(formatMahjongLatency(0), "0ms");
  assert.equal(formatMahjongLatency("128"), "128ms");
  assert.equal(formatMahjongLatency(NaN), "");
});

test("mahjong connection status only shows while a room reports latency", (t) => {
  const { status, element, latencyElement, visibleIcons } = createHarness(t);

  assert.equal(element.hidden, true, "hidden before the first sample");

  status.setLatency(72);
  assert.equal(element.hidden, true, "solo play must not show the indicator");

  status.setRoomActive(true);
  assert.equal(element.hidden, false);
  assert.equal(latencyElement.textContent, "72ms");
  assert.deepEqual(visibleIcons(), ["strong"]);
  assert.equal(element.classList.contains("is-strong"), true);
  assert.equal(element.getAttribute("aria-label"), "网络延时 72 毫秒，信号强");

  status.setLatency(180);
  assert.equal(latencyElement.textContent, "180ms");
  assert.deepEqual(visibleIcons(), ["medium"]);
  assert.equal(element.classList.contains("is-strong"), false);
  assert.equal(element.classList.contains("is-medium"), true);

  status.setLatency(320);
  assert.equal(latencyElement.textContent, "320ms");
  assert.deepEqual(visibleIcons(), ["weak"]);
  assert.equal(element.classList.contains("is-medium"), false);
  assert.equal(element.classList.contains("is-weak"), true);
  assert.equal(element.getAttribute("aria-label"), "网络延时 320 毫秒，信号弱");

  status.setLatency("nonsense");
  assert.equal(latencyElement.textContent, "320ms", "an invalid sample keeps the last one");

  status.setRoomActive(false);
  assert.equal(element.hidden, true);
  status.setRoomActive(true);
  assert.equal(latencyElement.textContent, "320ms", "a reconnect keeps the last sample");
  assert.equal(element.classList.contains("is-weak"), true);
});

test("navigation updates retain the current connection snapshot and icon nodes", (t) => {
  const { status, ui, element, icons, visibleIcons } = createHarness(t);
  status.setRoomActive(true); status.setLatency(120);
  assert.deepEqual(visibleIcons(), ["medium"]);
  ui.navigation.commit({ settingsOpen: true });
  assert.equal(element.querySelector('[data-connection-level="medium"]'), icons.medium);
  assert.deepEqual(visibleIcons(), ["medium"]);
  status.setLatency(60); assert.deepEqual(visibleIcons(), ["strong"]);
});
