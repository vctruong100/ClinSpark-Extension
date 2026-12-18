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

function createHelpers(source) {
    const names = [
        "copyMappingNormalize",
        "copyMappingNormalizeFieldType",
        "copyMappingGetItemType",
        "copyMappingMatchesItemTypeFilter",
        "copyMappingExtractCheckField",
        "importMappingNormalizeItem"
    ];
    const context = {};
    vm.runInNewContext(names.map((name) => extractFunction(source, name)).join("\n"), context);
    return context;
}

function makeRawMapping(overrides) {
    return Object.assign({
        itemType: "Inclusion",
        itemName: "INC001",
        scheduledActivityText: "Day 1",
        activityPlanText: "Main Plan",
        checkItemText: "Check Item 1",
        fieldType: "Value"
    }, overrides);
}

test("normalizes Check Item types and applies filters consistently in every automator", () => {
    const aliases = [
        ["Code List", "Code List"],
        ["Codelist", "Code List"],
        ["Code-List", "Code List"],
        ["Code List Items", "Code List"],
        ["Value", "Value"],
        ["Item Value", "Value"],
        ["Lab Test", "Lab Test"],
        ["lab-test", "Lab Test"],
        ["", "Value"],
        ["Unsupported", "Unclassified"]
    ];

    for (const file of files) {
        const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
        const helpers = createHelpers(source);

        for (const [input, expected] of aliases) {
            assert.equal(helpers.copyMappingNormalizeFieldType(input), expected, `${file}: ${input}`);
        }
        assert.equal(
            helpers.copyMappingGetItemType({ fieldType: "Value", labTestText: "CBC (123)" }),
            "Lab Test",
            `${file}: lab-test metadata takes precedence`
        );
        assert.equal(helpers.copyMappingMatchesItemTypeFilter({ fieldType: "Codelist" }, "Code List"), true);
        assert.equal(helpers.copyMappingMatchesItemTypeFilter({ fieldType: "Value" }, "Lab Test"), false);
        assert.equal(helpers.copyMappingMatchesItemTypeFilter({ fieldType: "Unsupported" }, "Unclassified"), true);
        assert.equal(helpers.copyMappingMatchesItemTypeFilter({ fieldType: "Value" }, ""), true);
        const codeList = helpers.copyMappingExtractCheckField({
            querySelectorAll: () => [{ textContent: "Code-List: response options" }]
        }, null);
        assert.equal(codeList.type, "Code List");
        assert.equal(codeList.value, "response options");
        const value = helpers.copyMappingExtractCheckField({
            querySelectorAll: () => [{ textContent: "Value: 42" }]
        }, null);
        assert.equal(value.type, "Value");
        assert.equal(helpers.copyMappingExtractCheckField(null, { text: "CBC" }).type, "Lab Test");
    }
});

test("normalizes imported legacy aliases and rejects unclassifiable field types", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", files[0]), "utf8");
    const helpers = createHelpers(source);

    const codeList = helpers.importMappingNormalizeItem(makeRawMapping({ fieldType: "Codelist" }), 0);
    assert.equal(codeList.item.fieldType, "Code List");

    const labTest = helpers.importMappingNormalizeItem(makeRawMapping({
        fieldType: "",
        labTestText: "CBC (123)"
    }), 1);
    assert.equal(labTest.item.fieldType, "Lab Test");

    const invalid = helpers.importMappingNormalizeItem(makeRawMapping({ fieldType: "Unknown" }), 2);
    assert.match(invalid.error, /unsupported field type/i);
});

test("both mapping tools expose type filters for source and result lists in all automators", () => {
    for (const file of files) {
        const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
        assert.match(source, /makeSourceFilter\("Check Item Type", "fieldType"/, file);
        assert.match(source, /\["Check Item Type", "fieldType"\]/, file);
        assert.match(source, /Filter imported mappings by Check Item Type/, file);
        assert.match(source, /midTypeFilter\.select\.addEventListener\("change"/, file);
    }
});
