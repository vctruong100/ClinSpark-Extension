const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "ClinSpark Automator.js"), "utf8");

function extractFunction(name) {
    const start = source.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `${name} should exist`);
    const bodyStart = source.indexOf("{", start);
    let depth = 0;
    for (let i = bodyStart; i < source.length; i++) {
        if (source[i] === "{") depth++;
        if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`Could not extract ${name}`);
}

test("popup event fence stops page-level click handlers but preserves configured keys", () => {
    const listeners = {};
    const removed = [];
    const element = {
        addEventListener(type, handler, capture) { listeners[type] = { handler, capture }; },
        removeEventListener(type, handler, capture) { removed.push({ type, handler, capture }); }
    };
    const context = {};
    vm.runInNewContext(extractFunction("installPopupEventFence"), context);
    const cleanup = context.installPopupEventFence(element, ["F4"]);

    let stopped = 0;
    let prevented = 0;
    listeners.click.handler({ type: "click", stopPropagation() { stopped++; } });
    assert.equal(stopped, 1);
    listeners.keydown.handler({ type: "keydown", key: "Enter", stopPropagation() { stopped++; } });
    assert.equal(stopped, 2);
    listeners.keydown.handler({ type: "keydown", key: "F4", stopPropagation() { stopped++; } });
    assert.equal(stopped, 2);
    listeners.contextmenu.handler({
        type: "contextmenu",
        stopPropagation() { stopped++; },
        preventDefault() { prevented++; }
    });
    assert.equal(stopped, 3);
    assert.equal(prevented, 1);
    assert.equal(listeners.click.capture, false);

    cleanup();
    assert.equal(removed.length, Object.keys(listeners).length);
});

test("popup event fence reads an updated hide keybind dynamically", () => {
    const listeners = {};
    const element = { addEventListener(type, handler) { listeners[type] = handler; } };
    const context = {};
    vm.runInNewContext(extractFunction("installPopupEventFence"), context);
    let hideKey = "F4";
    context.installPopupEventFence(element, () => [hideKey]);

    let stopped = 0;
    const event = (key) => ({ type: "keydown", key, stopPropagation() { stopped++; } });
    listeners.keydown(event("F4"));
    assert.equal(stopped, 0);
    hideKey = "F2";
    listeners.keydown(event("F2"));
    assert.equal(stopped, 0);
    listeners.keydown(event("F4"));
    assert.equal(stopped, 1);
});

test("PLAP selection popup uses an interaction shield and event fence, while F4 hides both together", () => {
    assert.match(source, /getHideKeybind: function\(\) \{ return bplHideKeybind; \}/);
    assert.match(source, /blockPageInteractions: true,\s*allowBubbleKeys: function\(\) \{ return \[guiResult\.getHideKeybind\(\)\]; \}/);
    assert.doesNotMatch(source, /allowBubbleKeys:\s*\[bplHideKeybind\]/);
    assert.match(source, /position:fixed;inset:0;z-index:" \+ String\(Math\.max\(0, popupZIndex - 1\)\)/);
    assert.match(source, /getStackedPopupZIndex\(document\.querySelectorAll/);
    assert.match(source, /popup\.style\.zIndex = String\(popupZIndex\)/);
    assert.match(source, /if \(BPL_POPUP_REF\.interactionShield\) BPL_POPUP_REF\.interactionShield\.style\.display = "block"/);
    assert.match(source, /if \(BPL_POPUP_REF\.interactionShield\) BPL_POPUP_REF\.interactionShield\.style\.display = "none"/);
    assert.match(source, /interactionShield\.addEventListener\(type, stopShieldEvent, type === "wheel" \? \{ passive: false \} : false\)/);
});

test("closing a shielded popup removes the shield and popup-level listeners", () => {
    assert.match(source, /popupEventFenceCleanup\(\);\s*if \(interactionShield && interactionShield\.parentNode\) interactionShield\.parentNode\.removeChild\(interactionShield\);\s*popup\.remove\(\);/);
    assert.match(source, /popup\.style\.setProperty\("pointer-events", "auto", "important"\)/);
    assert.match(source, /popup\.setAttribute\("aria-modal", "true"\)/);
});
