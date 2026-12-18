const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.join(__dirname, "..", "ClinSpark Automator.js"),
    "utf8"
);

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

const sandbox = {};
vm.runInNewContext(
    [
        "studyEventNormalizeLabel",
        "studyEventOneTypoApart",
        "studyEventPriority",
        "studyEventParseNumber",
        "studyEventSortKey",
        "studyEventSortCompare",
        "studyEventFindRowLink",
        "studyEventGetRowEventId",
        "studyEventReadRow"
    ].map(extractFunction).join("\n"),
    sandbox
);
const sortNames = (names) => names.slice().sort(sandbox.studyEventSortCompare);

test("recognizes normalized aliases, schedule suffixes, and one-character typos for priority labels", () => {
    const aliasesByRank = [
        [
            "AE/CM",
            "AE / CM",
            "AE & CM",
            "AEs / CMs",
            "Adverse Event",
            "Adverse Events",
            "Adverse Events and Concomitant Medications",
            "Adverse Events & Concomitant Meds",
            "AE/CM Day: -1"
        ],
        ["Subject Note", "Subject Notes"],
        ["Protocol Deviation", "Protocol Deviations", "Protocol Deviaton", "Protoocl Deviation"],
        ["Screen", "Scrn", "Screening", "Screening Visit", "Screening Visit 1", "Screenning", "Screening - Day -1"],
        ["Unscheduled", "Unscheduled Visit", "Unscheduled Event"]
    ];

    for (let rank = 0; rank < aliasesByRank.length; rank++) {
        for (const name of aliasesByRank[rank]) {
            assert.equal(sandbox.studyEventPriority(name), rank, name);
        }
    }
    assert.equal(sandbox.studyEventPriority("Screeninggg"), null);
    assert.ok(sandbox.studyEventSortCompare("Adverse Events", "Subject Notes") < 0);
    assert.ok(sandbox.studyEventSortCompare("Subject Notes", "Protocol Deviations") < 0);
    assert.ok(sandbox.studyEventSortCompare("Unscheduled", "Day -1") < 0);
});

test("parses punctuation, separated signs, parentheses, ranges, and compact period-day notation", () => {
    assert.deepEqual(sortNames([
        "Day 10",
        "D1",
        "Day: -1",
        "Day - 2",
        "D -1",
        "Study Day # -3",
        "Day (1)",
        "Day 2-3",
        "P1-D1",
        "P 1 / D 1",
        "Period 1 Day 1"
    ]), [
        "Study Day # -3",
        "Day - 2",
        "D -1",
        "Day: -1",
        "D1",
        "Day (1)",
        "Day 2-3",
        "Day 10",
        "P 1 / D 1",
        "P1-D1",
        "Period 1 Day 1"
    ]);
});

test("sorts periods, weeks, days, hour/minute suffixes, and clock times numerically", () => {
    assert.deepEqual(sortNames([
        "Period 2 Day 1",
        "P1D2 24HR",
        "P1-D1 8HR",
        "Period 1 Day -1",
        "P1D1 4-HR",
        "Period 1 Day 1",
        "P1D1 30 min",
        "P1D1 6 h",
        "P1D1 12:00",
        "P1D1 13:00",
        "P1D1 1 PM",
        "Period 2 Day -1",
        "Week 1 Day 1",
        "Week 2 Day 1"
    ]), [
        "Period 1 Day -1",
        "Period 1 Day 1",
        "Week 1 Day 1",
        "P1D1 30 min",
        "P1D1 4-HR",
        "P1D1 6 h",
        "P1-D1 8HR",
        "P1D1 12:00",
        "P1D1 1 PM",
        "P1D1 13:00",
        "P1D2 24HR",
        "Period 2 Day -1",
        "Period 2 Day 1",
        "Week 2 Day 1"
    ]);
});

test("collects event rows with nonstandard IDs or missing links without mistaking placeholders for events", () => {
    function makeRow({ id = "", name, href = "", dragHandle = false, cells = 5 } = {}) {
        const link = href ? {
            textContent: name,
            getAttribute: (attribute) => attribute === "href" ? href : ""
        } : null;
        const dragCell = dragHandle ? { textContent: name } : null;
        return {
            id,
            cells: Array.from({ length: cells }, (_, index) => ({
                tagName: "TD",
                textContent: index === 0 ? name : ""
            })),
            querySelector(selector) {
                if (selector === "td.dragHandle") return dragCell;
                return null;
            },
            querySelectorAll(selector) {
                return selector === "a[href]" && link ? [link] : [];
            },
            getAttribute() {
                return "";
            }
        };
    }

    const nonstandardId = makeRow({
        id: "row-41",
        name: "Day 1",
        href: "/secure/crfdesign/studylibrary/show/StudyEvent/41",
        cells: 2
    });
    const linklessDragRow = makeRow({ id: "", name: "Day 2", dragHandle: true, cells: 2 });
    const tableShapeOnly = makeRow({ id: "", name: "Day 3", cells: 2 });
    const placeholder = makeRow({ id: "listTableNoRecordId", name: "No matching records found.", cells: 1 });

    assert.equal(sandbox.studyEventReadRow(nonstandardId).eventId, "41");
    assert.equal(sandbox.studyEventReadRow(linklessDragRow).name, "Day 2");
    assert.equal(sandbox.studyEventReadRow(tableShapeOnly).name, "Day 3");
    assert.equal(sandbox.studyEventReadRow(placeholder), null);
});
