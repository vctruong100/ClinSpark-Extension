const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const automatorFiles = [
    "ClinSpark Automator.js",
    "ClinSpark CRC Automator.js",
    "ClinSpark Test Automator.js",
    "ClinSpark Val Automator.js"
];
const automatorSources = automatorFiles.map((file) => ({
    file,
    source: fs.readFileSync(path.join(__dirname, "..", file), "utf8")
}));
const source = automatorSources[0].source;

function extractFunction(name) {
    let start = source.indexOf(`async function ${name}(`);
    if (start < 0) start = source.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `${name} should exist`);
    const bodyStart = source.indexOf("{", start);
    let depth = 0;
    for (let i = bodyStart; i < source.length; i++) {
        if (source[i] === "{") depth++;
        if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`Could not extract ${name}`);
}

test("scheduled-activity matching keeps negative Day -1 distinct from Day 1", () => {
    const sandbox = {};
    vm.runInNewContext([
        extractFunction("svcNormalizeActivityMatchText"),
        extractFunction("svcContainsWholePhrase")
    ].join("\n"), sandbox);

    const option = sandbox.svcNormalizeActivityMatchText("Day -1 / MEAL_BREAKFAST START");
    const negativeDay = sandbox.svcNormalizeActivityMatchText("Day -1");
    const positiveDay = sandbox.svcNormalizeActivityMatchText("Day 1");
    const mealForm = sandbox.svcNormalizeActivityMatchText("MEAL_BREAKFAST START");
    assert.equal(sandbox.svcContainsWholePhrase(option, negativeDay), true);
    assert.equal(sandbox.svcContainsWholePhrase(option, mealForm), true);
    assert.equal(sandbox.svcContainsWholePhrase(option, positiveDay), false);
    assert.equal(sandbox.svcContainsWholePhrase("day 11 meal breakfast start", "day 1"), false);
    const unicodeLabel = sandbox.svcNormalizeActivityMatchText("Day \u22121 / MÅLTID 食事");
    assert.equal(sandbox.svcContainsWholePhrase(unicodeLabel, sandbox.svcNormalizeActivityMatchText("MÅLTID 食事")), true);
});

test("scheduled-activity selector chooses Day -1 when Day 1 has the same form name", async () => {
    const activityPlan = { options: [{ value: "580", textContent: "Plan" }], querySelectorAll() { return this.options; } };
    const scheduledActivity = {
        options: [
            { value: "negative-day", textContent: "Day -1 / MEAL_BREAKFAST START" },
            { value: "positive-day", textContent: "Day 1 / MEAL_BREAKFAST START" }
        ],
        querySelectorAll() { return this.options; }
    };
    const itemRef = { options: [{ value: "item", textContent: "Item" }], querySelectorAll() { return this.options; } };
    const selected = [];
    const worker = {
        doc: {
            getElementById(id) {
                return id === "visibleActivityPlan" ? activityPlan :
                    id === "visibleScheduledActivity" ? scheduledActivity :
                    id === "visibleItemRef" ? itemRef : null;
            }
        }
    };
    const sandbox = {
        log() {},
        svcGetBgAjaxCount() { return null; },
        svcWaitForBgSelectOptions: async () => true,
        svcDispatchBgSelectChange(_worker, id, select) { selected.push([id, select.value]); }
    };
    vm.runInNewContext([
        extractFunction("svcNormalizeActivityMatchText"),
        extractFunction("svcContainsWholePhrase"),
        extractFunction("svcSelectActivityAndSA")
    ].join("\n"), sandbox);
    assert.equal(await sandbox.svcSelectActivityAndSA(worker, "Day -1", "MEAL_BREAKFAST START"), true);
    assert.equal(scheduledActivity.value, "negative-day");
    assert.ok(selected.some(([id, value]) => id === "visibleScheduledActivity" && value === "negative-day"));
});

test("subsequent mappings reuse stable preloaded plan, activity, and item options", async () => {
    const activityPlan = { value: "580", options: [{ value: "580", textContent: "Plan" }], querySelectorAll() { return this.options; } };
    const scheduledActivity = {
        value: "meal-activity",
        options: [{ value: "meal-activity", textContent: "Day 1 / MEAL_BREAKFAST START" }],
        querySelectorAll() { return this.options; }
    };
    const itemRef = { value: "meal-item", options: [{ value: "meal-item", textContent: "Meal Item" }], querySelectorAll() { return this.options; } };
    const worker = {
        doc: {
            getElementById(id) {
                return id === "visibleActivityPlan" ? activityPlan :
                    id === "visibleScheduledActivity" ? scheduledActivity :
                    id === "visibleItemRef" ? itemRef : null;
            }
        }
    };
    const dispatched = [];
    const sandbox = {
        log() {},
        svcGetBgAjaxCount() { return null; },
        svcWaitForBgSelectOptions: async () => true,
        svcDispatchBgSelectChange(_worker, id, select) { dispatched.push([id, select.value]); }
    };
    vm.runInNewContext([
        extractFunction("svcNormalizeActivityMatchText"),
        extractFunction("svcContainsWholePhrase"),
        extractFunction("svcSelectActivityAndSA")
    ].join("\n"), sandbox);
    assert.equal(await sandbox.svcSelectActivityAndSA(worker, "Day 1", "MEAL_BREAKFAST START", {
        scheduledActivityId: "meal-activity"
    }), true);
    assert.deepEqual(dispatched, []);
});

test("identical scheduled-activity labels remain safely ambiguous", async () => {
    const activityPlan = { options: [{ value: "580", textContent: "Plan" }], querySelectorAll() { return this.options; } };
    const scheduledActivity = {
        options: [
            { value: "one", textContent: "Day -1 / MEAL_BREAKFAST START" },
            { value: "two", textContent: "Day -1 / MEAL_BREAKFAST START" }
        ],
        querySelectorAll() { return this.options; }
    };
    const worker = {
        doc: {
            getElementById(id) {
                return id === "visibleActivityPlan" ? activityPlan :
                    id === "visibleScheduledActivity" ? scheduledActivity :
                    id === "visibleItemRef" ? { options: [], querySelectorAll() { return this.options; } } : null;
            }
        }
    };
    const sandbox = {
        log() {},
        svcGetBgAjaxCount() { return null; },
        svcWaitForBgSelectOptions: async () => true,
        svcDispatchBgSelectChange() {}
    };
    vm.runInNewContext([
        extractFunction("svcNormalizeActivityMatchText"),
        extractFunction("svcContainsWholePhrase"),
        extractFunction("svcSelectActivityAndSA")
    ].join("\n"), sandbox);
    assert.equal(await sandbox.svcSelectActivityAndSA(worker, "Day -1", "MEAL_BREAKFAST START"), false);
    assert.match(worker.lastContextError, /ambiguous scheduledActivity/);
    assert.equal(await sandbox.svcSelectActivityAndSA(worker, "Day -1", "MEAL_BREAKFAST START", {
        scheduledActivityId: "two"
    }), true);
    assert.equal(scheduledActivity.value, "two");
});

test("visibility modal wait tolerates a slow iframe response without clicking again", async () => {
    let elapsed = 0;
    const FakeDate = function() {};
    FakeDate.now = () => elapsed;
    const body = { querySelector() { return {}; }, querySelectorAll() { return []; }, textContent: "" };
    const modal = {
        classList: { contains(name) { return name === "in" && elapsed >= 16000; } },
        querySelector(selector) { return selector === "#modalbody, .modal-body" ? body : null; }
    };
    const worker = { doc: { getElementById(id) { return id === "ajaxModal" ? modal : null; } } };
    const sandbox = {
        Date: FakeDate,
        sleep: async (ms) => { elapsed += ms; },
        svcGetBgAjaxCount() { return null; },
        log() {}
    };
    vm.runInNewContext([
        extractFunction("svcGetBgModalContentSignature"),
        extractFunction("svcWaitForBgModal")
    ].join("\n"), sandbox);
    assert.equal(await sandbox.svcWaitForBgModal(worker), modal);
    assert.ok(elapsed >= 16000);
});

test("a reused worker waits for fresh modal content before accepting the next target", async () => {
    let elapsed = 0;
    const FakeDate = function() {};
    FakeDate.now = () => elapsed;
    const body = {
        get innerHTML() { return elapsed >= 250 ? "<input value='second-target'>" : "<input value='first-target'>"; },
        get textContent() { return this.innerHTML; },
        querySelector() { return {}; },
        querySelectorAll() { return []; }
    };
    const modal = {
        classList: { contains(name) { return name === "in"; } },
        querySelector() { return body; }
    };
    const worker = { doc: { getElementById(id) { return id === "ajaxModal" ? modal : null; } } };
    const sandbox = {
        Date: FakeDate,
        sleep: async (ms) => { elapsed += ms; },
        svcGetBgModalContentSignature(currentWorker) {
            const currentBody = currentWorker.doc.getElementById("ajaxModal").querySelector();
            return currentBody.innerHTML;
        },
        svcGetBgAjaxCount() { return null; }
    };
    vm.runInNewContext([
        extractFunction("svcGetBgModalContentSignature"),
        extractFunction("svcWaitForBgModal")
    ].join("\n"), sandbox);
    assert.equal(await sandbox.svcWaitForBgModal(worker, 30000, "<input value='first-target'>", null), modal);
    assert.ok(elapsed >= 300);
});

test("visibility modal readiness waits for the Activity Plan control, not just the modal shell", async () => {
    let elapsed = 0;
    const FakeDate = function() {};
    FakeDate.now = () => elapsed;
    const body = {
        textContent: "Close",
        innerHTML: "modal-shell",
        querySelector(selector) { return selector === "select, input, button" ? {} : null; },
        querySelectorAll() { return []; }
    };
    const modal = {
        classList: { contains(name) { return name === "in"; } },
        querySelector(selector) {
            if (selector === "#modalbody, .modal-body") return body;
            if (selector === "#visibleActivityPlan" && elapsed >= 300) return {};
            return null;
        }
    };
    const worker = { doc: { getElementById(id) { return id === "ajaxModal" ? modal : null; } } };
    const sandbox = {
        Date: FakeDate,
        sleep: async (ms) => { elapsed += ms; },
        svcGetBgModalContentSignature() { return "fresh-modal"; },
        svcGetBgAjaxCount() { return null; }
    };
    vm.runInNewContext(extractFunction("svcWaitForBgModal"), sandbox);
    assert.equal(await sandbox.svcWaitForBgModal(worker, 30000, "", null, "#visibleActivityPlan"), modal);
    assert.ok(elapsed >= 300);
});

test("the preload modal is reused across destination rows and switches only the source activity", async () => {
    const selections = [];
    let closes = 0;
    let opens = 0;
    const modal = {
        classList: { contains(name) { return name === "in"; } },
        querySelector(selector) {
            return ["#visibleActivityPlan", "#visibleScheduledActivity", "#visibleItemRef"].includes(selector) ? {} : null;
        }
    };
    const worker = {
        ready: true,
        activeContext: null,
        doc: { getElementById(id) { return id === "ajaxModal" ? modal : null; } }
    };
    const sandbox = {
        saItems: [
            { segment: "S1", studyEvent: "Day 1", form: "Target A" },
            { segment: "S1", studyEvent: "Day 1", form: "Target B" },
            { segment: "S1", studyEvent: "Day 1", form: "Breakfast", scheduledActivityId: "sa-1" },
            { segment: "S1", studyEvent: "Day 1", form: "Lunch", scheduledActivityId: "sa-2" }
        ],
        normalizeVisibilityText(value) { return String(value).toLowerCase().trim(); },
        log() {},
        async svcCloseBgModal() { closes++; return true; },
        async svcOpenVisibilityModalInBg() { opens++; return true; },
        async svcSelectActivityAndSA(workerArg, event, form, activity) {
            selections.push({ event, form, id: activity && activity.scheduledActivityId });
            return true;
        }
    };
    vm.runInNewContext([
        extractFunction("svcGetSourceContextKey"),
        extractFunction("svcEnsureBgMappingContext")
    ].join("\n"), sandbox);

    const breakfast = { segment: "S1", studyEvent: "Day 1", form: "Breakfast", sourceIdx: 2 };
    const lunch = { segment: "S1", studyEvent: "Day 1", form: "Lunch", sourceIdx: 3 };
    assert.equal(await sandbox.svcEnsureBgMappingContext(worker, 0, breakfast), true);
    assert.equal(await sandbox.svcEnsureBgMappingContext(worker, 1, lunch), true);
    assert.deepEqual(selections.map((entry) => entry.id), ["sa-1", "sa-2"]);
    assert.equal(closes, 0);
    assert.equal(opens, 0);
});

test("source item cache identity does not include the destination row", () => {
    const sandbox = {
        normalizeVisibilityText(value) { return String(value).toLowerCase().trim(); }
    };
    vm.runInNewContext(extractFunction("svcGetSourceContextKey"), sandbox);
    const source = { scheduledActivityId: "sa-1" };
    const mapping = { segment: "S1", studyEvent: "Day 1", form: "Breakfast", sourceIdx: 3 };
    const key = sandbox.svcGetSourceContextKey(mapping, source);
    assert.equal(key, sandbox.svcGetSourceContextKey({ ...mapping, targetRow: "different destination" }, source));
    assert.notEqual(key, sandbox.svcGetSourceContextKey({ ...mapping, sourceIdx: 4, form: "Lunch" }, { scheduledActivityId: "sa-2" }));
});

test("dependent option waits accept stable preloaded options only when explicitly allowed", async () => {
    const select = {
        options: [{ value: "activity-1", textContent: "Day 1 - Form" }],
        querySelectorAll() { return this.options; }
    };
    const worker = {
        doc: { getElementById(id) { return id === "visibleScheduledActivity" ? select : null; } }
    };
    const signature = "activity-1\u001fDay 1 - Form";
    const sandbox = { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), svcGetBgAjaxCount: () => null };
    vm.runInNewContext(extractFunction("svcWaitForBgSelectOptions"), sandbox);
    assert.equal(await sandbox.svcWaitForBgSelectOptions(worker, "visibleScheduledActivity", 500, signature, false, null, true, true), true);
    assert.equal(await sandbox.svcWaitForBgSelectOptions(worker, "visibleScheduledActivity", 100, signature, false, null, true, false), false);
});

test("an already-open visibility modal blocks a second visibility-link click", async () => {
    let clicked = 0;
    const modal = { classList: { contains(name) { return name === "in"; } } };
    const row = { querySelector() { return { click() { clicked++; } }; } };
    const worker = {
        doc: { getElementById(id) { return id === "ajaxModal" ? modal : null; } }
    };
    const sandbox = { log() {}, svcFindRowInBgIframe() { return row; } };
    vm.runInNewContext(extractFunction("svcOpenVisibilityModalInBg"), sandbox);
    const result = await sandbox.svcOpenVisibilityModalInBg(worker, "Day -1", "Day -1", "Meal");
    assert.equal(result, false);
    assert.equal(clicked, 0);
    assert.match(worker.lastContextError, /previous visibility modal/);
});

test("a second drop stays blocked until the first mapping is fully configured and ready", () => {
    const sandbox = {};
    vm.runInNewContext([
        extractFunction("svcIsMappingComplete"),
        extractFunction("svcFindIncompleteMappingIndex")
    ].join("\n"), sandbox);
    const mapping = {
        prefillItem: "Breakfast",
        prefillItemValue: "Yes",
        prefillReason: "Default condition",
        _loadState: "ready",
        _prefillItemId: "item-1",
        _itemValuesById: { "item-1": { state: "ready" } }
    };
    assert.equal(sandbox.svcIsMappingComplete(mapping), true);
    assert.equal(sandbox.svcFindIncompleteMappingIndex({ "8": mapping }), null);
    assert.equal(sandbox.svcIsMappingComplete({
        prefillItem: "Breakfast",
        prefillItemValue: "Yes",
        prefillReason: "Auto populated"
    }), true);
    assert.equal(sandbox.svcFindIncompleteMappingIndex({ "8": Object.assign({}, mapping, { _loadState: "loading" }) }), 8);
    assert.equal(sandbox.svcFindIncompleteMappingIndex({ "8": Object.assign({}, mapping, { prefillItemValue: "" }) }), 8);
    assert.equal(sandbox.svcFindIncompleteMappingIndex({ "8": Object.assign({}, mapping, { _itemValuesById: { "item-1": { state: "loading" } } }) }), 8);
});

function createQueueHarness() {
    const workers = [
        { id: 0, ready: true, busy: false, currentEntry: null },
        { id: 1, ready: true, busy: false, currentEntry: null }
    ];
    const sandbox = {
        Promise,
        SVC_SESSION_ID: 1,
        SVC_CANCELLED: false,
        SVC_BG_WORKERS: workers,
        SVC_BG_QUEUE: [],
        SVC_BG_QUEUE_ORDER: 0,
        log() {}
    };
    vm.runInNewContext(
        [extractFunction("svcRunOnBgQueue"), extractFunction("svcPumpBgQueue")].join("\n"),
        sandbox
    );
    return { sandbox, workers };
}

test("loads rapid drops on isolated workers and continues after one form fails", async () => {
    const { sandbox, workers } = createQueueHarness();
    const events = [];
    const loadedForms = {};
    let releaseA;
    let releaseB;
    let signalAStarted;
    let signalBStarted;
    const gateA = new Promise((resolve) => { releaseA = resolve; });
    const gateB = new Promise((resolve) => { releaseB = resolve; });
    const startedA = new Promise((resolve) => { signalAStarted = resolve; });
    const startedB = new Promise((resolve) => { signalBStarted = resolve; });
    let active = 0;
    let maxActive = 0;
    const runForm = async (name, gate, fail) => {
        active++;
        maxActive = Math.max(maxActive, active);
        events.push("start:" + name);
        try {
            if (gate) await gate;
            if (fail) throw new Error(name + " failed to load");
            loadedForms[name] = ["item-" + name];
            events.push("finish:" + name);
            return true;
        } finally {
            active--;
        }
    };

    const first = sandbox.svcRunOnBgQueue(async () => {
        signalAStarted();
        return runForm("form-a", gateA, false);
    }, 50);
    const second = sandbox.svcRunOnBgQueue(async () => {
        signalBStarted();
        return runForm("form-b", gateB, false);
    }, 50);
    const third = sandbox.svcRunOnBgQueue(async () => {
        return runForm("form-c", null, true);
    }, 50);
    const fourth = sandbox.svcRunOnBgQueue(async () => runForm("form-d", null, false), 50);
    const settledPromise = Promise.allSettled([first, second, third, fourth]);

    await Promise.all([startedA, startedB]);
    assert.equal(active, 2);
    assert.equal(maxActive, 2);
    assert.equal(sandbox.SVC_BG_QUEUE.length, 2);

    releaseA();
    await new Promise((resolve) => setImmediate(resolve));
    releaseB();
    const results = await settledPromise;

    assert.deepEqual(results.map((result) => result.status), ["fulfilled", "fulfilled", "rejected", "fulfilled"]);
    assert.deepEqual(loadedForms, {
        "form-a": ["item-form-a"],
        "form-b": ["item-form-b"],
        "form-d": ["item-form-d"]
    });
    assert.ok(events.includes("start:form-c"));
    assert.equal(maxActive, 2);
    assert.ok(workers.every((worker) => !worker.busy));
    assert.equal(sandbox.SVC_BG_QUEUE.length, 0);
});

test("all automators use bounded isolated workers without prefetching every item's value list", () => {
    for (const { file, source: script } of automatorSources) {
        assert.match(script, /var SVC_BG_POOL_SIZE = 2;/, file);
        assert.doesNotMatch(script, /svcPrefetchMappingItemValues/, file);
        assert.match(script, /if \(dropboxMappings\[String\(gIdx\)\] !== mapping\) return false;/, file);
        assert.match(script, /if \(result && dropboxMappings\[String\(gIdx\)\] === mapping\)/, file);
        assert.match(script, /function svcNormalizeActivityMatchText/ , file);
        assert.match(script, /svcWaitForBgModal\(worker, 30000, previousSignature, ajaxBaseline, \"#visibleActivityPlan\"\)/, file);
        assert.match(script, /ambiguous scheduledActivity|could not uniquely match scheduledActivity/, file);
        assert.ok(script.includes("/target activity-plan row|ambiguous scheduledActivity|could not uniquely match scheduledActivity/i.test(mapping._loadError)"), file);
        assert.match(script, /if \(!\(await svcCloseBgModal\(worker\)\)\)/, file);
        assert.match(script, /function svcGetSourceContextKey\(mapping, sourceActivity\)/, file);
        assert.match(script, /reused background modal and switched source activity/, file);
        assert.match(script, /Finish configuring .* before dropping another form/, file);
        assert.match(script, /function svcFindIncompleteMappingIndex/, file);
    }
});
