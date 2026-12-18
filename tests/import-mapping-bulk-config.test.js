const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scripts = [
    "ClinSpark Automator.js",
    "ClinSpark CRC Automator.js",
    "ClinSpark Test Automator.js",
    "ClinSpark Val Automator.js"
];

function readScript(name) {
    return fs.readFileSync(path.join(__dirname, "..", name), "utf8");
}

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

test("bulk updates change only selected mappings and only the three supported fields", () => {
    const source = readScript(scripts[0]);
    const context = {};
    vm.runInNewContext(extractFunction(source, "importMappingApplyBulkValues"), context);
    const selected = [{ activityPlanText: "Old", cohortType: "A", cohort: "North" }];
    const untouched = [{ activityPlanText: "Old", cohortType: "A", cohort: "North" }];
    const updates = JSON.parse('{"activityPlanText":"New Plan","cohortType":"","cohort":"South","itemName":"must not change","__proto__":"unsafe"}');
    assert.equal(context.importMappingApplyBulkValues(selected, updates), 1);
    assert.deepEqual(JSON.parse(JSON.stringify(selected[0])), {
        activityPlanText: "New Plan",
        cohortType: "",
        cohort: "South"
    });
    assert.equal(untouched[0].activityPlanText, "Old");
    assert.equal(context.importMappingApplyBulkValues(selected, { activityPlanText: 5 }), 0);
    assert.equal(context.importMappingApplyBulkValues(selected, { cohort: "x".repeat(2001) }), 0);
    assert.equal(context.importMappingApplyBulkValues(selected, {}), 0);
});

test("bulk-updated values are the values Confirm exports, without selection-only state", () => {
    const source = readScript(scripts[0]);
    const context = {};
    vm.runInNewContext([
        extractFunction(source, "importMappingApplyBulkValues"),
        extractFunction(source, "importMappingExportItem")
    ].join("\n"), context);
    const item = { activityPlanText: "Original", cohortType: "", cohort: "Any", _importMappingSelected: true };
    context.importMappingApplyBulkValues([item], {
        activityPlanText: "Target Plan",
        cohortType: "Screening",
        cohort: "Cohort 2"
    });
    const exported = context.importMappingExportItem(item);
    assert.equal(exported.activityPlanText, "Target Plan");
    assert.equal(exported.cohortType, "Screening");
    assert.equal(exported.cohort, "Cohort 2");
    assert.equal(Object.hasOwn(exported, "_importMappingSelected"), false);
});

test("all Import Mapping panels support visible-row selection, scoped bulk edits, and all-row confirmation", () => {
    for (const name of scripts) {
        const source = readScript(name);
        assert.match(source, /Select\/Deselect Visible/);
        assert.match(source, /addImportedBulkField\("Activity Plan", "activityPlanText", options\.activityPlans/);
        assert.match(source, /addImportedBulkField\("Cohort Type", "cohortType", options\.cohortTypes/);
        assert.match(source, /addImportedBulkField\("Cohort", "cohort", options\.cohorts/);
        assert.match(source, /getVisibleImportedItems\(\)\.filter\(function\(item\) \{ return !!item\._importMappingSelected; \}\)/);
        assert.match(source, /importMappingApplyBulkValues\(selected, updates\)/);
        assert.match(source, /var items = importedItems\.map\(function\(item\) \{ return importMappingExportItem\(item\); \}\)/);
        assert.match(source, /copyMappingSetSelectByText\("select#activityPlan", item\.activityPlanText, 0\.72\)/);
        assert.match(source, /copyMappingSetCohortType\(item\.cohortType \|\| ""\)/);
        assert.match(source, /copyMappingSetCohorts\(item\.cohort\)/);
    }
});
