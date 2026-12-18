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

test("Add Mapping failure export includes all failed identities and reasons, but not other statuses", () => {
    const context = {};
    vm.runInNewContext([
        extractFunction("importIEGetFailedMappings"),
        extractFunction("importIEFormatFailedMappings")
    ].join("\n"), context);

    const mappings = [
        { status: "Success", code: "INC001" },
        {
            status: "Failed",
            code: "EXC002",
            activityPlanText: "Plan A",
            scheduledActivityText: "Day 1",
            checkItemText: "Item 2\nwrapped",
            message: "Save failed\tvalidation"
        },
        { status: "Pending", code: "INC003" },
        { status: "Failed", code: "INC004", checkItemText: "Item 4" }
    ];

    assert.equal(context.importIEGetFailedMappings(mappings).length, 2);
    const text = context.importIEFormatFailedMappings(mappings);
    assert.match(text, /^Code\tActivity Plan\tScheduled Activity\tCheck Item\tStatus\tReason/);
    assert.match(text, /EXC002\tPlan A\tDay 1\tItem 2 wrapped\tFailed\tSave failed validation/);
    assert.match(text, /INC004\t\t\tItem 4\tFailed\tNo error details recorded/);
    assert.doesNotMatch(text, /INC001|INC003/);
    assert.equal(context.importIEFormatFailedMappings([]), "");
});

test("retry button is attached after completion and retries only failed mappings", () => {
    assert.match(source, /Retry Failed/);
    assert.match(source, /Copy Failed List/);
    assert.match(source, /onRetryFailed\(failed\)/);
    assert.match(source, /buildProgressPopup\(selectedMappings, function\(failedMappings\)/);
    assert.match(source, /executeSelectedMappings\(failedMappings, existingCodeSet, cohortKeywordsForRun\)/);
    assert.match(source, /failedActions\.style\.display = failedCount \? "flex" : "none"/);
});

test("existing duplicate mappings remain selectable in hierarchy and code views", () => {
    const start = source.indexOf("function buildImportIEReviewPanel(");
    const end = source.indexOf("function importIEGetFailedMappings(", start);
    const review = source.slice(start, end);

    assert.match(review, /itemCb\.checked = true/);
    assert.match(review, /cb\.checked = true/);
    assert.doesNotMatch(review, /itemCb\.disabled\s*=\s*true/);
    assert.doesNotMatch(review, /cb\.disabled\s*=\s*true/);
    assert.match(review, /Already Exists \(allowed\)/);
    assert.match(review, /This mapping already exists, but you can still select and add a duplicate/);
    assert.match(review, /if \(itemCheckboxes\[gi\]\.cb\.checked && !itemCheckboxes\[gi\]\.cb\.disabled\)/);
});
