const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const scriptFiles = [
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

function createDocument() {
    return {
        createElement(tagName) {
            return {
                tagName,
                children: [],
                style: {},
                appendChild(child) {
                    this.children.push(child);
                    return child;
                }
            };
        },
        createTextNode(textContent) {
            return { textContent };
        }
    };
}

function loadPreviewFunctions(file) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const names = ["fpFindInlineProperty", "fpGetDefaultCodelistValues", "fpRenderCodelistControl", "fpRenderItemControl"];
    const sandbox = {
        document: createDocument(),
        fpCleanText(value) {
            return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
        }
    };
    vm.runInNewContext(names.map((name) => extractFunction(source, name)).join("\n"), sandbox);
    return sandbox;
}

function descendants(node) {
    return [node, ...(node.children || []).flatMap(descendants)];
}

function renderedText(node) {
    return descendants(node).map((child) => child.textContent || "").join("");
}

for (const file of scriptFiles) {
    test(`${file}: codelist defaults show only the matching option`, () => {
        const { fpFindInlineProperty, fpRenderCodelistControl, fpRenderItemControl, document } = loadPreviewFunctions(file);
        const defaultValueCell = {
            querySelectorAll() {
                return [{
                    textContent: "Default Item Value: TABLET, ORALLY DISINTEGRATING",
                    querySelector() {
                        return { textContent: "Default Item Value:" };
                    }
                }];
            }
        };
        assert.equal(
            fpFindInlineProperty(defaultValueCell, "Default Item Value"),
            "TABLET, ORALLY DISINTEGRATING"
        );

        const options = Array.from({ length: 42 }, (_, index) => ({
            codedValue: `CODE_${index}`,
            decode: index === 17 ? "TABLET, ORALLY DISINTEGRATING" : `Option ${index}`
        }));
        const item = {
            dataType: "string",
            defaultItemValue: "  tablet,   orally disintegrating ",
            codelist: { items: options }
        };

        const rendered = fpRenderCodelistControl(item);
        const inputs = descendants(rendered).filter((node) => node.tagName === "input");
        assert.equal(inputs.length, 1);
        assert.equal(inputs[0].value, "CODE_17");
        assert.equal(inputs[0].checked, true);
        assert.match(renderedText(rendered), /TABLET, ORALLY DISINTEGRATING/);
        assert.doesNotMatch(renderedText(rendered), /Option 16/);

        const codedValueItem = {
            ...item,
            defaultItemValue: "CODE_17"
        };
        assert.equal(
            descendants(fpRenderCodelistControl(codedValueItem)).filter((node) => node.tagName === "input").length,
            1
        );

        const unmatched = fpRenderCodelistControl({
            ...item,
            defaultItemValue: "Not in this codelist"
        });
        assert.equal(descendants(unmatched).filter((node) => node.tagName === "input").length, 0);
        assert.equal(renderedText(unmatched), "Not in this codelist");

        const noDefault = fpRenderCodelistControl({ ...item, defaultItemValue: "" });
        assert.equal(descendants(noDefault).filter((node) => node.tagName === "input").length, options.length);

        const textItem = fpRenderItemControl({
            dataType: "text",
            defaultItemValue: "Free-text default"
        });
        assert.match(renderedText(textItem), /Free-text default/);
        assert.equal(descendants(textItem).some((node) => node.tagName === "textarea"), false);

        const stringItem = fpRenderItemControl({
            dataType: "string",
            defaultItemValue: "String default"
        });
        assert.match(renderedText(stringItem), /String default/);
        assert.equal(descendants(stringItem).some((node) => node.tagName === "input"), false);

        const blankDefault = fpRenderItemControl({
            dataType: "string",
            defaultItemValue: ""
        });
        assert.equal(descendants(blankDefault).some((node) => node.tagName === "input"), true);

        // Keep the test document alive through the returned render functions.
        assert.ok(document);
    });
}
