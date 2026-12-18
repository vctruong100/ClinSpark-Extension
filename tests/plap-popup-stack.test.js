const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const automators = [
    "ClinSpark Automator.js",
    "ClinSpark CRC Automator.js",
    "ClinSpark Test Automator.js",
    "ClinSpark Val Automator.js"
];

function extractFunction(source, name) {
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

test("modal z-index stacks above existing panels and reserves a layer for its shield", () => {
    const source = fs.readFileSync(path.join(root, automators[0]), "utf8");
    const context = {};
    vm.runInNewContext(extractFunction(source, "getStackedPopupZIndex"), context);

    assert.equal(context.getStackedPopupZIndex([], 2147483000), 2147483000);
    assert.equal(context.getStackedPopupZIndex([{ style: { zIndex: "2147483000" } }], 2147483000), 2147483002);
    assert.equal(context.getStackedPopupZIndex([
        { style: { zIndex: "2147483010" } },
        { style: { zIndex: "1000000" } }
    ], 2147483000), 2147483012);
    assert.equal(context.getStackedPopupZIndex([{ style: { zIndex: "2147483647" } }], 2147483000), 2147483647);
});

test("all PLAP Builder popup call sites use the stacked, shielded popup helper", () => {
    for (const file of automators) {
        const source = fs.readFileSync(path.join(root, file), "utf8");
        const start = source.indexOf("// PLAP Builder FEATURE");
        const end = source.indexOf("// COPY A-PLAN FEATURE", start);
        assert.ok(start >= 0 && end > start, `${file} should contain the PLAP Builder section`);
        const bpl = source.slice(start, end);
        const directPopupCalls = bpl.match(/\bcreatePopup\(/g) || [];
        assert.equal(directPopupCalls.length, 1, `${file} should only call createPopup from the BPL helper`);
        assert.match(bpl, /function createBPLPopup\(options\)/);
        assert.match(bpl, /popupOptions\.blockPageInteractions = true/);
        assert.match(bpl, /Confirm Archive\/Deletion/);
        assert.match(bpl, /createBPLPopup\(\{\s*title:\s*"PLAP Builder - Confirm Archive\/Deletion"/);
        assert.match(bpl, /data-clinspark-bpl-popup='true'/);
        assert.match(bpl, /BPL_POPUP_REF\.interactionShield\.style\.display = "none"/);
        assert.match(bpl, /bplKeybindPopupRef = createBPLPopup\(/);
    }
});

test("confirm dialog layers its shield above the selection panel and cleans up on close", () => {
    const source = fs.readFileSync(path.join(root, automators[0]), "utf8");
    const fallbackSource = fs.readFileSync(path.join(root, automators[1]), "utf8");
    assert.match(source, /getStackedPopupZIndex\(document\.querySelectorAll\("\[data-clinspark-popup-layer='true'\]"\)/);
    assert.match(source, /interactionShield\.style\.cssText = "position:fixed;inset:0;z-index:" \+ String\(Math\.max\(0, popupZIndex - 1\)\)/);
    assert.match(source, /if \(interactionShield && interactionShield\.parentNode\) interactionShield\.parentNode\.removeChild\(interactionShield\)/);
    assert.match(fallbackSource, /popupZIndex = Math\.max\(popupZIndex, currentZ \+ 2\)/);
    assert.match(fallbackSource, /fallbackShield\.style\.cssText = "position:fixed;inset:0;z-index:" \+ String\(Math\.max\(0, popupZIndex - 1\)\)/);
    assert.match(fallbackSource, /if \(fallbackShield && fallbackShield\.parentNode\) fallbackShield\.parentNode\.removeChild\(fallbackShield\)/);
    assert.match(fallbackSource, /popupRef\.interactionShield = fallbackShield/);
});
