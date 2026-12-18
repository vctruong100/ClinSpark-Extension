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

function createPasteHelper(source) {
    const context = {
        capGetFormKey: (segment, value, index) => `${segment}|${value}|${index}`,
        capDefaultFormData: () => ({ studyEvents: [] }),
        capClone: (value) => JSON.parse(JSON.stringify(value)),
        capSetSingleStudyEvent: (data, event) => {
            data.studyEvents = event ? [{ value: event.value, text: event.text }] : [];
        },
        capNormalizeKey: (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase()
    };
    vm.runInNewContext(extractFunction(source, "capPasteStudyEventToSegment"), context);
    return context.capPasteStudyEventToSegment;
}

test("Paste SE updates active forms in only the selected segment and preserves other settings", () => {
    const source = fs.readFileSync(path.join(root, automators[0]), "utf8");
    const paste = createPasteHelper(source);
    const copiedEvent = { value: "se-9", text: "Day 9" };
    const state = {
        dirty: false,
        segmentFormMap: {
            target: [
                { value: "form-a", index: 0 },
                { value: "form-b", index: 0, autoPopulated: true },
                { value: "form-c", index: 0, deleteRequested: true },
                { value: "form-d", index: 0 },
                { value: "form-a", index: 0 }
            ],
            other: [{ value: "other-form", index: 0 }]
        },
        formDataStore: {
            "target|form-a|0": { studyEvents: [{ value: "se-1", text: "Day 1" }], days: 3, mandatory: true },
            "target|form-b|0": { studyEvents: [{ value: "se-2", text: "Day 2" }], autoPopulated: true },
            "target|form-c|0": { studyEvents: [{ value: "se-3", text: "Day 3" }] },
            "target|form-d|0": { studyEvents: [{ value: "se-9", text: "Day   9" }], seconds: 12 },
            "other|other-form|0": { studyEvents: [{ value: "se-1", text: "Day 1" }], days: 99 }
        }
    };
    let preview;
    const result = paste(state, "target", copiedEvent, (value) => {
        preview = value;
        return true;
    });

    assert.equal(result.count, 2);
    assert.equal(result.alreadyCount, 1);
    assert.equal(result.deletedCount, 1);
    assert.equal(preview.count, 2);
    assert.deepEqual(state.formDataStore["target|form-a|0"].studyEvents, [copiedEvent]);
    assert.equal(state.formDataStore["target|form-a|0"].days, 3);
    assert.equal(state.formDataStore["target|form-a|0"].mandatory, true);
    assert.deepEqual(state.formDataStore["target|form-b|0"].studyEvents, [copiedEvent]);
    assert.equal(state.formDataStore["target|form-b|0"].modified, true);
    assert.deepEqual(state.formDataStore["target|form-c|0"].studyEvents, [{ value: "se-3", text: "Day 3" }]);
    assert.equal(state.formDataStore["target|form-d|0"].seconds, 12);
    assert.deepEqual(state.formDataStore["other|other-form|0"], { studyEvents: [{ value: "se-1", text: "Day 1" }], days: 99 });
    assert.equal(state.dirty, true);
});

test("cancel and invalid or empty paste requests leave workspace data unchanged", () => {
    const source = fs.readFileSync(path.join(root, automators[0]), "utf8");
    const paste = createPasteHelper(source);
    const state = {
        dirty: false,
        segmentFormMap: { target: [{ value: "form-a", index: 0 }], empty: [] },
        formDataStore: { "target|form-a|0": { studyEvents: [{ value: "old", text: "Old" }], hidden: true } }
    };
    const before = JSON.stringify(state.formDataStore);

    const cancelled = paste(state, "target", { value: "new", text: "New" }, () => false);
    assert.equal(cancelled.cancelled, true);
    assert.equal(JSON.stringify(state.formDataStore), before);
    assert.equal(state.dirty, false);
    assert.match(paste(state, "target", { value: "", text: "Missing" }).error, /valid destination Study Event/);
    assert.match(paste(state, "empty", { value: "new", text: "New" }).error, /no forms/);
    assert.equal(JSON.stringify(state.formDataStore), before);
});

test("all automators expose Paste SE on editable destination segment headers", () => {
    for (const file of automators) {
        const source = fs.readFileSync(path.join(root, file), "utf8");
        assert.match(source, /Paste the copied Study Event into all active forms in this segment/);
        assert.match(source, /capPasteStudyEventToSegment\(ws, seg\.value, eventOpt/);
        assert.match(source, /actions\.appendChild\(pasteStudyEvent\)/);
        assert.match(source, /Copy a destination Study Event before using Paste SE/);
    }
});
