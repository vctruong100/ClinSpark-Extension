const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const sandbox = { window: {} };
vm.runInNewContext(
    fs.readFileSync(path.join(root, "INC-EXC Cleaner.js"), "utf8"),
    sandbox
);
const parseText = (text) => JSON.parse(JSON.stringify(sandbox.window.IncExcCleaner.parseText(text)));

test("recognizes common inclusion and exclusion heading variants", () => {
    const inclusionHeadings = [
        "Inclusion Criteria",
        "Key Inclusion Criteria",
        "Inclusion Requirements",
        "Entry Criteria",
        "Entry Requirements",
        "Participant Eligibility",
        "Subject Eligibility",
        "Who May Participate",
        "Criteria for Inclusion",
        "Additional Inclusion Criteria: Part 2"
    ];
    const exclusionHeadings = [
        "Exclusion Criteria",
        "Key Exclusion Criteria",
        "Exclusion Requirements",
        "Ineligibility Criteria",
        "Disqualifying Criteria",
        "Who Cannot Participate",
        "Not Eligible",
        "Criteria for Exclusion"
    ];

    for (const heading of inclusionHeadings) {
        const result = parseText(`${heading}\n1. Include this criterion.`);
        assert.equal(result.inclusion.length, 1, heading);
        assert.equal(result.exclusion.length, 0, heading);
    }
    for (const heading of exclusionHeadings) {
        const result = parseText(`${heading}\n1. Exclude this criterion.`);
        assert.equal(result.exclusion.length, 1, heading);
        assert.equal(result.inclusion.length, 0, heading);
    }
    assert.deepEqual(
        parseText("Eligibility Criteria\n1. This heading does not identify a type.").inclusion,
        []
    );
});

test("does not treat prose after eligibility headings as population labels or criteria", () => {
    const result = parseText([
        "1. Inclusion Criteria: Enrollment in the study is based on the criteria listed in this section.",
        "2. Inclusion Criteria: 1. Participants are within the permitted age range.",
        "2. Exclusion Criteria: Refer to section 5.3 for the exclusion requirements.",
        "1. Participant has a disqualifying medical condition."
    ].join("\n"));

    assert.deepEqual(result.inclusion.map((item) => item.number), ["1"]);
    assert.deepEqual(result.inclusion.map((item) => item.population), [""]);
    assert.match(result.inclusion[0].text, /within the permitted age range/);
    assert.deepEqual(result.exclusion.map((item) => item.number), ["1"]);
    assert.equal(result.exclusion[0].population, "");
    assert.match(result.exclusion[0].text, /disqualifying medical condition/);
});

test("preserves numeric and arbitrary alphanumeric criterion IDs in parsing and copy output", () => {
    const result = parseText([
        "Inclusion Criteria",
        "G1. First group criterion.",
        "MC1. First medical criterion.",
        "G2) Second group criterion.",
        "MC2) Second medical criterion.",
        "ABC7: Arbitrary prefix criterion.",
        "IN-3. Separated identifier criterion.",
        "FUT_2) Underscore-separated identifier criterion.",
        "1. Plain numeric period marker.",
        "2) Plain numeric parenthesis marker.",
        "(3) Parenthesized numeric marker.",
        "[4] Bracketed numeric marker.",
        "Exclusion Criteria",
        "MC1: Exclusion criterion with the same source ID."
    ].join("\n"));

    assert.deepEqual(
        result.inclusion.map((item) => item.number),
        ["G1", "MC1", "G2", "MC2", "ABC7", "IN-3", "FUT_2", "1", "2", "3", "4"]
    );
    assert.deepEqual(result.exclusion.map((item) => item.number), ["MC1"]);
    const inclusionCopy = sandbox.window.IncExcCleaner.formatCopyText(result.inclusion);
    const exclusionCopy = sandbox.window.IncExcCleaner.formatCopyText(result.exclusion);
    for (const id of ["G1", "MC1", "G2", "MC2", "ABC7", "IN-3", "FUT_2", "1", "2", "3", "4"]) {
        assert.ok(inclusionCopy.includes(`INC #${id}:`), id);
    }
    assert.ok(exclusionCopy.includes("EXC #MC1: Exclusion criterion with the same source ID."));
});

test("does not recognize alphanumeric terms without an item-start delimiter", () => {
    const result = parseText([
        "G1. outside an eligibility section is ignored.",
        "Inclusion Criteria",
        "1. The criterion mentions the study arm G1 and gene MC1 in its text.",
        "The gene G12C appears in a continuation line.",
        "MC2 is text without an item-marker delimiter."
    ].join("\n"));

    assert.equal(result.inclusion.length, 1);
    assert.equal(result.inclusion[0].number, "1");
    assert.match(result.inclusion[0].text, /study arm G1/);
    assert.match(result.inclusion[0].text, /gene G12C/);
    assert.match(result.inclusion[0].text, /MC2 is text/);
});

test("deduplicates exact IDs, retains ID casing, and disambiguates repeated IDs by population", () => {
    const result = parseText([
        "Inclusion Criteria for Cohort A",
        "mc1. Criterion for cohort A.",
        "mc1. Criterion for cohort A.",
        "Inclusion Criteria for Cohort B",
        "mc1) Criterion for cohort B.",
        "MC1: Distinct case-sensitive source ID.",
        "Exclusion Criteria",
        "mc1. Exclusion with the same source ID."
    ].join("\n"));

    assert.equal(result.inclusion.length, 3);
    assert.deepEqual(result.inclusion.map((item) => item.number), [
        "mc1 [Cohort A]",
        "mc1 [Cohort B]",
        "MC1"
    ]);
    assert.equal(result.exclusion[0].number, "mc1");
    const copy = sandbox.window.IncExcCleaner.formatCopyText(result.inclusion);
    assert.ok(copy.includes("INC #mc1 [Cohort A]: Criterion for cohort A."));
    assert.ok(copy.includes("INC #mc1 [Cohort B]: Criterion for cohort B."));
    assert.ok(copy.includes("INC #MC1: Distinct case-sensitive source ID."));
});

test("preserves order, populations, marker styles, and nested wrapped text", () => {
    const result = parseText([
        "1. Inclusion Criteria for Healthy Participants",
        "1. Age is at least 18 years and can provide informed",
        "consent after receiving study information.",
        "  (a) Understands the study requirements.",
        "    (i) Can follow the visit schedule.",
        "2) Body mass index is in the permitted range.",
        "INC001: Meets the required screening criteria.",
        "G1. Has a qualifying result.",
        "G2) Has a second qualifying result.",
        "MH1. Has no disqualifying medical history.",
        "1. Inclusion Criteria for Patient Group",
        "(1) Meets the patient-group requirements.",
        "2. Exclusion Criteria for Patient Group",
        "[1001] Has a relevant medical history."
    ].join("\n"));

    assert.deepEqual(result.inclusion.map((item) => item.marker), ["1", "2", "INC001", "G1", "G2", "MH1", "1"]);
    assert.equal(result.inclusion[0].population, "Healthy Participants");
    assert.match(result.inclusion[0].text, /informed consent after receiving study information/);
    assert.match(result.inclusion[0].childrenText, /\(a\).*Understand/);
    assert.match(result.inclusion[0].childrenText, /\(i\).*visit schedule/);
    assert.notEqual(result.inclusion[0].number, result.inclusion[6].number);
    assert.equal(result.inclusion[6].displayMarker, "(1)");
    assert.equal(result.exclusion[0].marker, "1001");
    assert.equal(result.exclusion[0].population, "Patient Group");
});

test("handles protocol-style introductions, subsection labels, wrapped lines, and a) child criteria", () => {
    const result = parseText([
        "Inclusion Criteria",
        "To be eligible to participate in this trial, an individual must meet all the following criteria:",
        "General",
        "G1. Have the ability to understand the requirements and comply with",
        "",
        "follow-up.",
        "G2. Participant is within the permitted age range.",
        "G3. Agree to use the required method as described in",
        "",
        "Section 5.4.2.",
        "Exclusion Criteria",
        "An individual who meets any of the following criteria will be excluded from participation in this",
        "",
        "trial:",
        "Laboratory Assessments",
        "LA1. Has a disqualifying result.",
        "LA2. Has any of the following findings:",
        "a) First subcriterion.",
        "b) Second subcriterion.",
        "Medical Conditions/History",
        "MC1. Has a disqualifying medical history."
    ].join("\n"));

    assert.deepEqual(result.inclusion.map((item) => item.number), ["G1", "G2", "G3"]);
    assert.match(result.inclusion[0].text, /comply with follow-up/);
    assert.match(result.inclusion[2].text, /described in Section 5\.4\.2/);
    assert.deepEqual(result.exclusion.map((item) => item.number), ["LA1", "LA2", "MC1"]);
    assert.deepEqual(result.exclusion[1].children.map((item) => item.marker), ["a)", "b)"]);
    assert.match(result.exclusion[1].childrenText, /a\) First subcriterion/);
});

test("does not skip an unnumbered criterion after a standalone list introduction", () => {
    const result = parseText([
        "Inclusion Criteria",
        "The following criteria",
        "Participant has a stable medical history."
    ].join("\n"));
    assert.equal(result.inclusion.length, 1);
    assert.equal(result.inclusion[0].text, "Participant has a stable medical history.");
});

test("copies lettered subcriteria with inherited IDs and omits protocol headings", () => {
    const result = parseText([
        "Exclusion Criteria",
        "Protocol GS-US-739-8164 Final",
        "Medical Conditions/History",
        "MC3. Have a history of any of the following:",
        "a) Significant skin disease.",
        "b) Drug sensitivity or allergy.",
        "(i) Anaphylaxis.",
        "c) Liver disease.",
        "g) ECG abnormalities confirmed on repeat testing",
        "",
        "ECG if abnormal):",
        "",
        "        a. Resting heart rate outside the permitted range.",
        "        b. PR interval outside the permitted range.",
        "        c. QRS duration outside the permitted range.",
        "5.4 Contraception",
        "5.4.1 Definitions Related to Childbearing Potential"
    ].join("\n"));

    assert.deepEqual(result.exclusion.map((item) => item.number), ["MC3"]);
    const copied = sandbox.window.IncExcCleaner.formatCopyText(result.exclusion);
    assert.ok(copied.includes("EXC #MC3: Have a history of any of the following:"));
    assert.ok(copied.includes("EXC #MC3a: Significant skin disease."));
    assert.ok(copied.includes("EXC #MC3b: Drug sensitivity or allergy."));
    assert.ok(copied.includes("EXC #MC3bi: Anaphylaxis."));
    assert.ok(copied.includes("EXC #MC3c: Liver disease."));
    assert.ok(copied.includes("EXC #MC3g: ECG abnormalities confirmed on repeat testing ECG if abnormal):"));
    assert.ok(copied.includes("EXC #MC3ga: Resting heart rate outside the permitted range."));
    assert.ok(copied.includes("EXC #MC3gb: PR interval outside the permitted range."));
    assert.ok(copied.includes("EXC #MC3gc: QRS duration outside the permitted range."));
    assert.doesNotMatch(copied, /Protocol GS-US|Medical Conditions\/History|Contraception/);
});

test("filters repeated PDF edge headers, page numbers, and marked footnotes without dropping body criteria", () => {
    const source = fs.readFileSync(path.join(root, "INC-EXC Cleaner.js"), "utf8")
        .replace("window.IncExcCleaner = {", "window.__filterPdfBoilerplatePages = filterPdfBoilerplatePages;\n    window.IncExcCleaner = {");
    const testSandbox = { window: {} };
    vm.runInNewContext(source, testSandbox);
    const page = (number) => ({
        bounds: [0, 0, 612, 792],
        lines: [
            { text: "Protocol GS-US-739-8164 Final", y: 735, fontSize: 9 },
            { text: "Running Sponsor Header", y: 740, fontSize: 9 },
            { text: "Page " + number, y: 38, fontSize: 8 },
            { text: "¹ Reference note text.", y: 40, fontSize: 6 },
            { text: "Continuation of the small-print footnote.", y: 30, fontSize: 6 },
            { text: "1. Actual body criterion.", y: 200, fontSize: 10 }
        ]
    });
    const filtered = testSandbox.window.__filterPdfBoilerplatePages([page(1), page(2)]).join("\n");
    assert.doesNotMatch(filtered, /Protocol GS-US|Running Sponsor Header|Page [12]|Reference note|Continuation of the small-print/);
    assert.match(filtered, /Actual body criterion/);
});

test("does not read durations as numeric markers or continue into numbered protocol chapters", () => {
    const result = parseText([
        "Exclusion Criteria",
        "MC1. Follow-up is required for 14 days after the final dose.",
        "5.4 Contraception",
        "5.4.1 Definitions Related to Childbearing Potential",
        "5.4.1.1 Definition of Childbearing Potential"
    ].join("\n"));
    assert.deepEqual(result.exclusion.map((item) => item.number), ["MC1"]);
    assert.match(result.exclusion[0].text, /14 days/);
});

test("keeps same-level numbered criteria as peers across wrapped text and page footers", () => {
    const result = parseText([
        "Exclusion Criteria",
        "1. First criterion.",
        "2. Second criterion references study",
        "p. 30 of 75",
        "treatment.",
        "3. Third criterion.",
        "5.2 Prior and Concomitant Therapy",
        "1. This belongs to the next chapter."
    ].join("\n"));

    assert.deepEqual(result.exclusion.map((item) => item.number), ["1", "2", "3"]);
    assert.match(result.exclusion[1].text, /study treatment/);
    assert.ok(result.exclusion.every((item) => item.children.length === 0));
});

test("preserves nested bullets under lettered criteria and their own sublists", () => {
    const result = parseText([
        "Exclusion Criteria",
        "1. Parent criterion.",
        "  a. First branch.",
        "     • First item.",
        "     • Second item.",
        "  b. Second branch.",
        "     • First item.",
        "     • Second item.",
        "     • Item with a sublist.",
        "        • Nested first item.",
        "        • Nested second item.",
        "2. Peer criterion."
    ].join("\n"));
    const ids = sandbox.window.IncExcCleaner.formatCopyText(result.exclusion);

    assert.deepEqual(result.exclusion.map((item) => item.number), ["1", "2"]);
    assert.match(ids, /EXC #1aa:/);
    assert.match(ids, /EXC #1ab:/);
    assert.match(ids, /EXC #1ba:/);
    assert.match(ids, /EXC #1bc:/);
    assert.match(ids, /EXC #1bca:/);
    assert.match(ids, /EXC #1bcb:/);
});

test("does not discard wrapped 'following criteria' text inside a criterion", () => {
    const result = parseText([
        "Inclusion Criteria",
        "1. Female subject must satisfy the following:",
        "  a. Non-childbearing potential.",
        "  b. Childbearing potential meets the",
        "     following criteria:",
        "     • Must not be pregnant."
    ].join("\n"));
    const copy = sandbox.window.IncExcCleaner.formatCopyText(result.inclusion);

    assert.match(copy, /INC #1b: Childbearing potential meets the following criteria:/);
    assert.match(copy, /INC #1ba: Must not be pregnant/);
});

test("keeps indented alphanumeric child markers attached to their parent", () => {
    const result = parseText([
        "Inclusion Criteria",
        "1. Parent criterion.",
        "  MC1. Nested coded child item.",
        "2. Peer criterion."
    ].join("\n"));

    assert.equal(result.inclusion.length, 2);
    assert.equal(result.inclusion[0].number, "1");
    assert.match(result.inclusion[0].childrenText, /MC1 Nested coded child item/);
    assert.equal(result.inclusion[1].number, "2");
});

test("assigns collision-free generated numbers to lettered and bulleted criteria", () => {
    const result = parseText([
        "Entry Criteria",
        "(a) First lettered criterion",
        "(b) Second lettered criterion",
        "- A bullet criterion",
        "• Another bullet criterion",
        "1. Explicitly numbered criterion"
    ].join("\n"));

    assert.deepEqual(result.inclusion.map((item) => item.number), ["2", "3", "4", "5", "1"]);
    assert.deepEqual(result.inclusion.slice(0, 2).map((item) => item.sourceMarker), ["(a)", "(b)"]);
    assert.ok(sandbox.window.IncExcCleaner.formatCopyText(result.inclusion)
        .includes("INC #2: (a) First lettered criterion"));
});

test("assigns numbers to unnumbered paragraphs without splitting wrapped text", () => {
    const result = parseText([
        "Inclusion Requirements",
        "Must be able to attend all scheduled study visits without",
        "interruption.",
        "",
        "Participant has a stable medical history."
    ].join("\n"));

    assert.deepEqual(result.inclusion.map((item) => item.number), ["1", "2"]);
    assert.match(result.inclusion[0].text, /without interruption/);
    assert.equal(result.inclusion[1].text, "Participant has a stable medical history.");
});

test("stops at non-eligibility chapters and ignores page boilerplate", () => {
    const result = parseText([
        "Inclusion Criteria",
        "1. Valid criterion.",
        "CONFIDENTIAL - Protocol",
        "Page 4 of 12",
        "3. LIFESTYLE CONSIDERATIONS",
        "2. This chapter text must not be included."
    ].join("\n"));

    assert.equal(result.inclusion.length, 1);
    assert.equal(result.inclusion[0].text, "Valid criterion.");
});

test("deduplicates exact repeated items but preserves meaningful differences", () => {
    const result = parseText([
        "Exclusion Criteria",
        "1. Participant has a history of condition A.",
        "1. Participant has a history of condition A.",
        "2. Participant does not have condition B.",
        "3. Participant has condition B."
    ].join("\n"));

    assert.equal(result.exclusion.length, 3);
    assert.match(result.exclusion[1].text, /does not have/);
    assert.match(result.exclusion[2].text, /has condition/);
    assert.notEqual(result.exclusion[1].number, result.exclusion[2].number);
});

test("does not classify numbered criterion prose as an eligibility heading", () => {
    const result = parseText([
        "Inclusion Criteria",
        "1. Not eligible for participants with a relevant history.",
        "2. Exclusion of the condition is not required."
    ].join("\n"));

    assert.equal(result.inclusion.length, 2);
    assert.equal(result.exclusion.length, 0);
});

test("returns no invented criteria when no recognized eligibility section exists", () => {
    const result = parseText("Study Design\n1. A study design sentence.");
    assert.deepEqual(result, { inclusion: [], exclusion: [] });
});

test("registers the cleaner in Eligibility for all automators and loads its local PDF assets", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
    const cleaner = fs.readFileSync(path.join(root, "INC-EXC Cleaner.js"), "utf8");
    for (const contentScript of manifest.content_scripts) {
        assert.equal(contentScript.js[0], "INC-EXC Cleaner.js");
    }
    assert.deepEqual(
        manifest.web_accessible_resources[0].resources,
        ["vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs"]
    );
    assert.match(cleaner, /verbosity:\s*pdfjs\.VerbosityLevel\.ERRORS/);

    for (const filename of [
        "ClinSpark Automator.js",
        "ClinSpark Test Automator.js",
        "ClinSpark CRC Automator.js",
        "ClinSpark Val Automator.js"
    ]) {
        const source = fs.readFileSync(path.join(root, filename), "utf8");
        assert.match(source, /\{ id: "INC\/EXC Cleaner", label: "INC\/EXC Cleaner" \}/, filename);
        assert.match(source, /label: "Eligibility", items: \[[^\]]*"INC\/EXC Cleaner"/, filename);
        assert.match(source, /var incExcCleanerBtn = importEligBtn\.cloneNode\(false\)/, filename);
        assert.match(source, /window\.IncExcCleaner\.open\(\{ createPopup: createPopup \}\)/, filename);
    }
});

test("builds a readable, responsive, accessible file-selection panel", () => {
    function createElement(tagName) {
        return {
            tagName,
            children: [],
            attributes: {},
            style: { cssText: "" },
            setAttribute(name, value) { this.attributes[name] = value; },
            appendChild(child) { this.children.push(child); },
            addEventListener(name, callback) {
                this.listeners = this.listeners || {};
                this.listeners[name] = callback;
            },
            click() { this.clicked = true; }
        };
    }
    sandbox.document = { createElement };
    let popup;
    sandbox.window.IncExcCleaner.open({ createPopup(options) { popup = options; } });

    const content = popup.content;
    const visit = (node, predicate) => {
        if (predicate(node)) return node;
        for (const child of node.children) {
            const found = visit(child, predicate);
            if (found) return found;
        }
        return null;
    };
    const fileInput = visit(content, (node) => node.tagName === "input");
    const fileTitle = visit(content, (node) => node.tagName === "h3");
    const chooseButton = visit(content, (node) => node.tagName === "button" && node.textContent === "Choose file");
    const processButton = visit(content, (node) => node.tagName === "button" && node.textContent === "Process");
    const fileName = visit(content, (node) => node.tagName === "span" && node.attributes["aria-live"] === "polite");
    const status = visit(content, (node) => node.attributes.role === "status");

    assert.ok(fileInput);
    assert.equal(fileInput.attributes["aria-hidden"], "true");
    assert.ok(chooseButton);
    assert.equal(chooseButton.attributes["aria-describedby"], "inc-exc-cleaner-file-help-1 inc-exc-cleaner-file-name-1");
    assert.equal(fileTitle.id, "inc-exc-cleaner-file-title-1");
    assert.equal(fileName.textContent, "No file selected");
    assert.match(fileInput.style.cssText, /clip:rect/);
    assert.match(content.children[1].style.cssText, /background:#1c1f23/);
    assert.match(content.style.cssText, /color:#f8fafc/);
    assert.match(content.children[0].children[1].style.cssText, /color:#cbd5e1/);
    assert.match(fileName.style.cssText, /background:#25292e/);
    assert.match(processButton.style.cssText, /background:#4b5563/);
    assert.equal(processButton.disabled, true);
    assert.ok(status.attributes["aria-live"]);
    assert.match(status.style.cssText, /background:#1e242c/);
    assert.match(popup.width, /95vw/);

    chooseButton.listeners.click();
    assert.equal(fileInput.clicked, true);
    fileInput.files = [{ name: "protocol.pdf", size: 200 }];
    fileInput.listeners.change();
    assert.equal(fileName.textContent, "protocol.pdf");
    assert.equal(processButton.disabled, false);
    assert.equal(processButton.style.background, "#2563eb");

    fileInput.files = [{ name: "large.pdf", size: 41 * 1024 * 1024 }];
    fileInput.listeners.change();
    assert.equal(processButton.disabled, true);
    assert.match(status.textContent, /40 MB processing limit/);
    assert.equal(status.style.borderLeftColor, "#f87171");
});

test("keeps the cleaner's input and result surfaces in the dark palette", () => {
    const source = fs.readFileSync(path.join(root, "INC-EXC Cleaner.js"), "utf8");
    assert.match(source, /background:#1c1f23/);
    assert.match(source, /background:#25292e/);
    assert.match(source, /background:#24282d/);
    assert.doesNotMatch(source, /background:#(?:fff|ffffff|f8fafc)\b/i);
});
