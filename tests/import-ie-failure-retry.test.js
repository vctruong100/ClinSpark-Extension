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

function createHelpers() {
    const context = {
        IFL_CANCELED: true,
        cancelCleared: false,
        retryArgs: null,
        ifl_clearCancelRequest() { context.cancelCleared = true; },
        ifl_processImports(items, start, statuses) {
            context.retryArgs = { items, start, statuses };
            return Promise.resolve(true);
        }
    };
    vm.runInNewContext([
        extractFunction("ifl_getFailedProgressEntries"),
        extractFunction("ifl_getFailedProgressItems"),
        extractFunction("ifl_formatFailedProgressItems"),
        extractFunction("ifl_retryFailedItems")
    ].join("\n"), context);
    return context;
}

test("failed list includes only failed rows and formats identity plus reason safely", () => {
    const helpers = createHelpers();
    const state = [
        { status: "Completed", item: { originalName: "Success" } },
        { status: "Failed", error: "Missing\noption", item: { studyName: "Study A", originalName: "Form A" } },
        { status: "To be Reviewed", error: "Save pending", item: { originalName: "Review" } },
        { status: "Failed", error: "Canceled", item: { studyName: "Study B", originalName: "Old", newName: "Renamed" } },
        { status: "Failed", error: "Malformed", item: null }
    ];

    const failed = helpers.ifl_getFailedProgressItems(state);
    assert.equal(failed.length, 2);
    const text = helpers.ifl_formatFailedProgressItems(helpers.ifl_getFailedProgressEntries(state));
    assert.match(text, /^Study\tForm\tStatus\tReason/);
    assert.match(text, /Study A\tForm A\tFailed\tMissing option/);
    assert.match(text, /Study B\tRenamed\tFailed\tCanceled/);
    assert.doesNotMatch(text, /Success|Review|Malformed/);
    assert.equal(helpers.ifl_formatFailedProgressItems([]), "");
});

test("retry resets cancellation and runs only the supplied failed items once", async () => {
    const helpers = createHelpers();
    const items = [{ studyName: "Study A" }, { studyName: "Study B" }];

    assert.equal(await helpers.ifl_retryFailedItems([]), false);
    assert.equal(helpers.retryArgs, null);
    assert.equal(await helpers.ifl_retryFailedItems(items), true);
    assert.equal(helpers.cancelCleared, true);
    assert.equal(helpers.IFL_CANCELED, false);
    assert.equal(helpers.retryArgs.items.length, items.length);
    assert.equal(helpers.retryArgs.items[0], items[0]);
    assert.equal(helpers.retryArgs.items[1], items[1]);
    assert.equal(helpers.retryArgs.start, 0);
    assert.equal(helpers.retryArgs.statuses.length, 0);
});

test("progress panel exposes copy/retry actions only after processing finishes", () => {
    assert.match(source, /setFinished: function\(onRetryFailed\)/);
    assert.match(source, /Copy Failed List/);
    assert.match(source, /Retry Failed/);
    assert.match(source, /progress\.setFinished\(ifl_retryFailedItems\)/);
});
