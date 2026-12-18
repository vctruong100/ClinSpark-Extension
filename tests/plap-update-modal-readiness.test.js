const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const files = [
    "ClinSpark Automator.js",
    "ClinSpark CRC Automator.js",
    "ClinSpark Test Automator.js",
    "ClinSpark Val Automator.js"
];
const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, files[0]), "utf8");

function extractFunction(text, name) {
    let start = text.indexOf(`async function ${name}(`);
    if (start < 0) start = text.indexOf(`function ${name}(`);
    assert.notEqual(start, -1);
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error(`Could not extract ${name}`);
}

function createReadyContext(optionLoadsAfterSleep) {
    let loaded = false;
    const form = {
        disabled: false,
        querySelectorAll() {
            return loaded ? [{ value: "form-1", textContent: "Target Form" }] : [];
        }
    };
    const modal = {
        querySelector(selector) {
            if (selector.indexOf("#modalbody") >= 0) return {};
            if (selector === "#form") return form;
            return null;
        }
    };
    const context = {
        BPL_CANCELLED: false,
        document: { getElementById() { return null; } },
        getActiveSAModal() { return modal; },
        isSAModalVisible() { return true; },
        normalizeSAText(value) { return value; },
        sleep() {
            if (optionLoadsAfterSleep) loaded = true;
            return Promise.resolve();
        }
    };
    return { context, modal };
}

test("Update Existing waits for delayed target options and required controls", async () => {
    const { context, modal } = createReadyContext(true);
    vm.runInNewContext(`${extractFunction(source, "bplSelectHasTargetOption")}\n${extractFunction(source, "waitForBPLUpdateModalReady")}`, context);
    const result = await context.waitForBPLUpdateModalReady(modal, {
        formText: "Target Form",
        eventValue: "",
        preWindow: null,
        postWindow: null
    }, 1000);
    assert.equal(result, modal);
});

test("Update Existing times out cleanly when a required option never arrives", async () => {
    const { context, modal } = createReadyContext(false);
    vm.runInNewContext(`${extractFunction(source, "bplSelectHasTargetOption")}\n${extractFunction(source, "waitForBPLUpdateModalReady")}`, context);
    assert.equal(await context.waitForBPLUpdateModalReady(modal, {
        formText: "Target Form",
        eventValue: "",
        preWindow: null,
        postWindow: null
    }, 1), null);
});

test("all automators wait for modal controls and options before updating", () => {
    for (const file of files) {
        const text = fs.readFileSync(path.join(root, file), "utf8");
        assert.match(text, /waitForBPLUpdateModalReady\(modal, item, 30000\)/);
        assert.match(text, /waitForBPLWindowControls\(modal, item, 15000\)/);
        assert.match(text, /waitForSAModalClose\(30000\)/);
    }
});
