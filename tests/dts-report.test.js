const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const repoRoot = path.resolve(__dirname, "..");
const automators = [
    "ClinSpark Automator.js",
    "ClinSpark Test Automator.js",
    "ClinSpark CRC Automator.js",
    "ClinSpark Val Automator.js"
];

function readAutomator(name) {
    return fs.readFileSync(path.join(repoRoot, name), "utf8");
}

function getStudyDesignDefinition(source) {
    const start = source.indexOf("id: 20,");
    assert.notEqual(start, -1, "Study Design report definition should exist");
    const nextDefinition = source.indexOf("\n        {\n            id:", start);
    const arrayEnd = source.indexOf("\n    ];", start);
    const end = nextDefinition === -1 ? arrayEnd : Math.min(nextDefinition, arrayEnd);
    return source.slice(start, end);
}

function loadStudyDesignConfig(source) {
    const start = source.indexOf("    async function dtsWaitForReportSelectOptions");
    const end = source.indexOf("    async function dtsApplyReportConfig(", start);
    assert.notEqual(start, -1, "Study Design helpers should exist");
    assert.notEqual(end, -1, "Study Design helper block should be bounded");
    const context = {
        Event: function Event(type, options) {
            this.type = type;
            this.options = options;
        },
        log: function() {},
        setTimeout
    };
    vm.runInNewContext(
        source.slice(start, end) + "\nthis.applyStudyDesignConfig = dtsApplyStudyDesignConfig;",
        context
    );
    return context.applyStudyDesignConfig;
}

function makeSelect(options, onChange) {
    return {
        options: options.map(([value, textContent]) => ({ value, textContent })),
        value: "",
        dispatchEvent() {
            if (onChange) onChange(this);
        }
    };
}

function makeReportDiv(selects) {
    return {
        querySelector(selector) {
            return selects[selector] || null;
        }
    };
}

test("Study Design is registered with supported formats in every automator", () => {
    for (const name of automators) {
        const definition = getStudyDesignDefinition(readAutomator(name));
        assert.match(definition, /name: "Study Design"/, name);
        assert.match(definition, /reportDivId: "reportDiv_20"/, name);
        assert.match(definition, /reportFormId: "reportForm_20"/, name);
        assert.match(definition, /generateButtonId: "reportGenerateButton_20"/, name);
        assert.match(definition, /defaultConfig: \{ reportType: "xml", includeNonCRF: false \}/, name);
        for (const format of ["auditexcel", "excel", "xml", "subjectexcel"]) {
            assert.match(definition, new RegExp(`value: "${format}"`), `${name}: ${format}`);
        }
        assert.match(definition, /includeNonCrfMetaDataXml_20/, name);
        assert.match(readAutomator(name), /await dtsApplyReportConfig\(reportDef, state\.reportConfig\)/, name);
    }
});

test("Test Automator remains ahead of CRC on the Test host", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "manifest.json"), "utf8"));
    const testHost = manifest.content_scripts.find(function(entry) {
        return entry.matches.some(function(match) { return match.indexOf("cenexeltest.clinspark.com") !== -1; });
    });
    assert.ok(testHost, "Test-host content script should exist");
    const testIndex = testHost.js.indexOf("ClinSpark Test Automator.js");
    const crcIndex = testHost.js.indexOf("ClinSpark CRC Automator.js");
    assert.notEqual(testIndex, -1);
    assert.notEqual(crcIndex, -1);
    assert.ok(testIndex < crcIndex);
});

test("Study Design XML needs no dependent selections", async () => {
    const apply = loadStudyDesignConfig(readAutomator(automators[0]));
    assert.equal(await apply(makeReportDiv({}), { reportType: "xml" }), true);
});

test("Activity Plan Excel selects the first available plan", async () => {
    const apply = loadStudyDesignConfig(readAutomator(automators[0]));
    const plan = makeSelect([["", ""], ["plan-1", "Screening"]]);
    assert.equal(await apply(makeReportDiv({ "#excelActivityPlanId_20": plan }), { reportType: "excel" }), true);
    assert.equal(plan.value, "plan-1");
});

test("Activity Plan Audits Excel selects a plan and its first version", async () => {
    const apply = loadStudyDesignConfig(readAutomator(automators[0]));
    const plan = makeSelect([["", ""], ["plan-1", "Screening"]]);
    const version = makeSelect([["", ""], ["v2", "2"]]);
    const reportDiv = makeReportDiv({
        "#auditexcelActivityPlanId_20": plan,
        "#auditexcelActivityPlanVersion_20": version
    });
    assert.equal(await apply(reportDiv, { reportType: "auditexcel" }), true);
    assert.equal(plan.value, "plan-1");
    assert.equal(version.value, "v2");
});

test("Cohort Assignment Excel waits for cohort and assignment options", async () => {
    const apply = loadStudyDesignConfig(readAutomator(automators[0]));
    const assignments = makeSelect([["", ""]]);
    const cohort = makeSelect([["", ""]], function() {
        assignments.options = [["", ""], ["assignment-1", "Assignment 1"]].map(([value, textContent]) => ({ value, textContent }));
    });
    const epoch = makeSelect([["", ""], ["epoch-1", "Screening"]], function() {
        cohort.options = [["", ""], ["cohort-1", "Cohort 1"]].map(([value, textContent]) => ({ value, textContent }));
    });
    const reportDiv = makeReportDiv({
        "#subjectexcelEpochId_20": epoch,
        "#subjectexcelCohortId_20": cohort,
        "#subjectexcelCohortAssignId_20": assignments
    });
    assert.equal(await apply(reportDiv, { reportType: "subjectexcel" }), true);
    assert.equal(epoch.value, "epoch-1");
    assert.equal(cohort.value, "cohort-1");
    assert.equal(assignments.value, "");
});
