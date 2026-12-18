(function() {
    "use strict";

    if (window.IncExcCleaner) return;

    var MAX_FILE_SIZE = 40 * 1024 * 1024;
    var MAX_TEXT_LENGTH = 12 * 1024 * 1024;
    var MAX_PDF_PAGES = 500;
    var MAX_CRITERIA = 5000;
    var pdfModulePromise = null;
    var panelSequence = 0;
    var TEXT_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    function normalizeDocumentText(text) {
        return String(text || "")
            .replace(/\u00ad/g, "")
            .replace(/[\u2010-\u2015\u2212]/g, "-")
            .replace(/\u00a0/g, " ")
            .replace(/\uFB00/g, "ff")
            .replace(/\uFB01/g, "fi")
            .replace(/\uFB02/g, "fl")
            .replace(/\uFB03/g, "ffi")
            .replace(/\uFB04/g, "ffl")
            .replace(/\uFB05|\uFB06/g, "st")
            .replace(/([A-Za-z])-\s*\r?\n\s*([A-Za-z])/g, "$1$2")
            .replace(/\r\n?/g, "\n")
            .replace(/[ \t]+\n/g, "\n");
    }

    function cleanLine(line) {
        return String(line || "").replace(/[\u200b-\u200f\uFEFF]/g, "").replace(/[ \t]+/g, " ").trim();
    }

    function isPageBoilerplate(line) {
        var value = cleanLine(line);
        if (!value) return true;
        if (/^(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i.test(value)) return true;
        if (/^p\.?\s*\d{1,4}\s*(?:of|\/)\s*\d{1,4}$/i.test(value)) return true;
        if (/^(?:confidential(?:ity)?|proprietary|do not distribute|draft|approved|approval pending)(?:\b|[\s:,-])/i.test(value)) return true;
        if (/^(?:protocol\s*(?:number|no\.?|id|version|ver\.?)\s*[:#-]?\s*[\w.-]+|protocol\s*[:#-]\s*[\w.-]+)$/i.test(value)) return true;
        if (/^(?:sponsor\s*[:#-]\s*.+|document\s+version\s*[:#-]?\s*[\w.-]+)$/i.test(value)) return true;
        if (/^(?:clinical study protocol|clinical trial protocol|sponsor confidential|page \d+ of \d+)$/i.test(value)) return true;
        if (/^(?:protocol|study)\s+[\w.-]+(?:\s+(?:final|draft|confidential|(?:version\s*)?v?\d+(?:\.\d+)*))*$/i.test(value)) return true;
        if (/^(?:electronically approved|electronic approval|signed electronically|signature verified)\b/i.test(value)) return true;
        return false;
    }

    function stripSectionNumber(value) {
        return cleanLine(value)
            .replace(/^(?:(?:section|chapter)\s+)?\d+(?:\.\d+)*[.)]?\s*[:\-–—]?\s*/i, "")
            .replace(/^[IVXLCDM]+[.)]\s+/i, "")
            .replace(/^#{1,6}\s*/, "")
            .replace(/^[*_=]{2,}\s*|\s*[*_=]{2,}$/g, "")
            .replace(/[:;.\s]+$/, "")
            .trim();
    }

    function isLikelyPopulationLabel(value) {
        var label = cleanLine(value);
        if (!label || label.length > 80 || label.split(/\s+/).length > 10) return false;
        if (/[.!?;]/.test(label)) return false;
        return !/\b(?:is|are|was|were|has|have|must|should|may|will|can|based|determined|listed|refer|see|satisfy|meet|require|requires|include|includes)\b/i.test(label);
    }

    function getEligibilityHeading(line) {
        var heading = stripSectionNumber(line);
        if (!heading || heading.length > 180) return null;
        var patterns = [
            { type: "exclusion", prefix: /^(?:(?:additional|key)\s+)*exclusion\s+(?:criteria|requirements?)/i },
            { type: "exclusion", prefix: /^criteria\s+for\s+exclusion/i },
            { type: "exclusion", prefix: /^ineligibility\s+criteria/i },
            { type: "exclusion", prefix: /^disqualifying\s+criteria/i },
            { type: "exclusion", prefix: /^who\s+cannot\s+participate/i },
            { type: "exclusion", prefix: /^not\s+eligible/i },
            { type: "inclusion", prefix: /^(?:(?:additional|key)\s+)*inclusion\s+(?:criteria|requirements?)/i },
            { type: "inclusion", prefix: /^criteria\s+for\s+inclusion/i },
            { type: "inclusion", prefix: /^entry\s+(?:criteria|requirements?)/i },
            { type: "inclusion", prefix: /^(?:participant|subject)\s+eligibility/i },
            { type: "inclusion", prefix: /^who\s+may\s+participate/i },
            { type: "inclusion", prefix: /^eligible\s+participants/i },
        ];
        var type = null;
        var population = "";
        var inlineText = "";
        for (var i = 0; i < patterns.length; i++) {
            var match = heading.match(patterns[i].prefix);
            if (!match) continue;
            var remainder = cleanLine(heading.slice(match[0].length));
            if (remainder) {
                var populationMatch = remainder.match(/^(?:for|among|within|in)\s+(.+)$/i) ||
                    remainder.match(/^[-\u2013\u2014:]\s*(.+)$/) ||
                    remainder.match(/^\(([^()]{2,100})\)$/);
                if (!populationMatch) continue;
                var candidate = cleanLine(populationMatch[1]);
                if (isLikelyPopulationLabel(candidate)) {
                    population = candidate;
                } else if (/^[-\u2013\u2014:]/.test(remainder) &&
                    !isEligibilityListIntroduction(candidate)) {
                    inlineText = candidate;
                }
            }
            type = patterns[i].type;
            break;
        }
        if (!type) return null;
        population = cleanLine(population)
            .replace(/^(?:the\s+)?(?:study\s+)?/i, "")
            .replace(/[.:;]+$/, "")
            .trim();
        return { type: type, population: population, inlineText: inlineText };
    }

    function isKnownNonEligibilityHeading(line) {
        var raw = cleanLine(line);
        if (!raw || raw.length > 125 || /[.!?]$/.test(raw)) return false;
        var heading = stripSectionNumber(raw);
        if (!heading) return false;
        return /^(?:lifestyle(?:\s+considerations?|\s+factors?)?|study design|study procedures|study treatment|treatment(?:\s+(?:period|plan|procedures))?|assessment(?:s)?(?:\s+(?:schedule|procedures|methods))?|visit schedule|study visits|study objectives|endpoints|study endpoints|investigational product|study drug|concomitant medication|prohibited medication|statistical considerations?|safety(?:\s+assessments?)?|adverse events|background|introduction|rationale|methods|data collection|protocol deviations|study completion|study termination|informed consent|withdrawal|appendix|references|study duration|screening|randomization|study population|study conduct|contraception(?:\s+requirements?)?|pharmacokinetic(?:\s+assessments?)?|pharmacodynamic(?:\s+assessments?)?)$/i.test(heading);
    }

    function looksLikeNonEligibilityHeading(line) {
        var raw = cleanLine(line);
        var heading = stripSectionNumber(raw);
        if (isKnownNonEligibilityHeading(raw)) return true;
        return !!heading && heading.length <= 90 && !/[.!?]$/.test(raw) &&
            /^[A-Z0-9\s&(),:/-]+$/.test(heading) && /[A-Z]/.test(heading);
    }

    function isEligibilityListIntroduction(line) {
        var value = cleanLine(line);
        return /^(?:(?:participants?|subjects?|patients?)\s+(?:must|should|have to)\s+(?:meet|satisfy|fulfill)\s+(?:all\s+)?(?:of\s+)?the\s+following\s+criteria|(?:the\s+)?following\s+(?:inclusion|exclusion)?\s*criteria|to be eligible|for eligibility)\s*[:.]?$/i.test(value) ||
            /^to be eligible\b.*\b(?:meet|satisfy|fulfill)\b.*\bcriteria\b/i.test(value) ||
            /^(?:an individual|a participant|participants?|subjects?)\b.*\b(?:meets?|must meet|must satisfy|must fulfill|should meet)\b.*\b(?:following criteria|criteria below)\b/i.test(value) ||
            /^(?:enrollment|entry|eligibility|participation)\b.*\b(?:based on|determined by|governed by)\b.*\b(?:criteria|requirements?)\b/i.test(value) ||
            /^(?:see|refer to|section|chapter|appendix)\b.*\b(?:criteria|requirements?|methods?|contraception)\b/i.test(value);
    }

    function looksLikeCriteriaSubheading(line) {
        var raw = cleanLine(line);
        if (/[.!?]$/.test(raw)) return false;
        var heading = stripSectionNumber(line);
        if (!heading || heading.length > 80) return false;
        if (/^(?:participants?|subjects?|patients?|a participant|an individual|the participant|the subject|the patient|must|have|has|be|age|aged|use)\b/i.test(heading)) return false;
        var words = heading.match(/[A-Za-z]+(?:['/-][A-Za-z]+)*/g) || [];
        if (!words.length || words.length > 8) return false;
        return words.every(function(word) {
            return /^[A-Z][a-z]+(?:[/-][A-Z][a-z]+)*$/.test(word) || /^[A-Z]{2,}$/.test(word) ||
                /^(?:a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/i.test(word);
        });
    }

    function getNumberedSectionHeadingDepth(line) {
        var match = cleanLine(line).match(/^(\d+(?:\.\d+)+)\.?\s+(.+)$/);
        if (!match || !looksLikeCriteriaSubheading(match[2])) return 0;
        return match[1].split(".").length;
    }

    function isLikelyWrappedContinuation(previousText, nextLine, allowIncompleteSentence) {
        var previous = cleanLine(previousText);
        var next = cleanLine(nextLine);
        if (!previous || !next) return false;
        if (/^[a-z0-9,;:)\]}]/.test(next)) return true;
        if (allowIncompleteSentence && !/[.!?;:]$/.test(previous)) return true;
        return /(?:\b(?:and|or|the|a|an|to|for|of|in|on|at|by|with|from|as|this|these|those|described|such|including|within|prior|following|must|have|has|are|is|will|may|should)|[,;:/-])$/i.test(previous);
    }

    function parseListMarker(line) {
        var match = String(line || "").match(/^(\s*)(?:\((\d+(?:\.\d+)*|[A-Za-z]|[ivxlcdm]+|[A-Za-z]{1,10}[-_]?\d{1,8})\)|\[(\d+(?:\.\d+)*|[A-Za-z]|[ivxlcdm]+|[A-Za-z]{1,10}[-_]?\d{1,8})\]|([A-Za-z]{1,10}[-_]?\d{1,8}[.)]|[A-Za-z]{1,10}[-_]?\d{1,8}:)|(\d+(?:\.\d+)*[.)])|([A-Za-z][.)])|([•●▪◦‣⁃–—*·∙○●◯▫■□◆◇▶►\uF0A7\uF0B7-]))\s*[:\-]?\s+(.+)$/i);
        if (!match) return null;
        var marker = match[2] || match[3] || match[4] || match[5] || match[6] || match[7];
        var text = cleanLine(match[8]);
        if (!marker || !text) return null;

        var displayMarker = match[2] ? "(" + match[2] + ")" :
            (match[3] ? "[" + match[3] + "]" :
                (match[4] ? match[4].replace(/[.):]$/, "") : (match[5] || match[6] || match[7])));
        marker = marker.replace(/\s+/g, "").replace(/^[([{]|[)\]}.,:;]+$/g, "");
        var category = 0;
        var kind = "number";
        if (/^[A-Za-z]{1,10}[-_]?\d{1,8}$/.test(marker)) {
            kind = "code";
        } else if (/^[•●▪◦‣⁃–—*·∙○◯▫■□◆◇▶►\uF0A7\uF0B7-]$/.test(marker)) {
            category = 3;
            kind = "bullet";
        } else if (/^\d/.test(marker)) {
            category = 0;
            kind = "number";
        } else if (/^[ivxlcdm]+$/i.test(marker) &&
            (marker.length > 1 || (!match[6] && marker.toLowerCase() === "i"))) {
            category = 2;
            kind = "roman";
        } else {
            category = 1;
            kind = "letter";
        }
        return {
            indent: match[1].replace(/\t/g, "    ").length,
            marker: marker,
            displayMarker: displayMarker,
            text: text,
            category: category,
            kind: kind,
            hierarchyDepth: kind === "number" ? marker.split(".").length : 1
        };
    }

    function shouldAttachAsChild(marker, parentMarker, currentEntry) {
        if (!parentMarker) return false;
        if (marker.kind === "number" && parentMarker.kind === "number") {
            if (marker.hierarchyDepth !== parentMarker.hierarchyDepth) {
                return marker.hierarchyDepth > parentMarker.hierarchyDepth;
            }
            var numberIndentBase = currentEntry && currentEntry !== parentMarker ?
                currentEntry.indent : parentMarker.indent;
            return marker.indent >= numberIndentBase + 6;
        }
        if (marker.kind === "code" && parentMarker.kind === "code") {
            return marker.indent >= parentMarker.indent + 6;
        }
        if (marker.indent >= parentMarker.indent + 2) return true;
        if (currentEntry && currentEntry !== parentMarker) {
            if (marker.category >= currentEntry.category) return true;
            return marker.category === parentMarker.category + 1;
        }
        if (parentMarker.kind === "number" && marker.category > parentMarker.category) return true;
        if (marker.category === parentMarker.category + 1) return true;
        return marker.kind === "number" && parentMarker.kind === "number" &&
            marker.hierarchyDepth > parentMarker.hierarchyDepth;
    }

    function getChildIndentBaseline(parent, category) {
        var indents = parent.children.filter(function(child) {
            return child.level === 1 && child.category === category;
        }).map(function(child) { return child.indent; }).sort(function(a, b) { return a - b; });
        if (!indents.length) return parent.indent;
        return indents[Math.floor(indents.length / 2)];
    }

    function canonicalText(value) {
        return cleanLine(value).toLowerCase().replace(/[“”]/g, "\"").replace(/[‘’]/g, "'")
            .replace(/[\s\p{P}]+/gu, " ").trim();
    }

    function deduplicateCriteria(items) {
        var result = [];
        var exact = {};
        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            var key = item.type + "\u0000" + item.population.toLowerCase() + "\u0000" +
                item.marker + "\u0000" + canonicalText(item.text);
            if (exact[key] !== undefined) {
                var existing = result[exact[key]];
                if (item.text.length > existing.text.length ||
                    (item.text.length === existing.text.length && item.childrenText.length > existing.childrenText.length)) {
                    result[exact[key]] = item;
                }
            } else {
                exact[key] = result.length;
                result.push(item);
            }
        }
        return result;
    }

    function assignDisplayNumbers(items) {
        var types = ["inclusion", "exclusion"];
        for (var t = 0; t < types.length; t++) {
            var type = types[t];
            var sectionItems = items.filter(function(item) { return item.type === type; });
            var reserved = {};
            var populationSets = {};
            for (var i = 0; i < sectionItems.length; i++) {
                var source = sectionItems[i];
                if (source.kind === "number" && /^\d+(?:\.\d+)*$/.test(source.marker)) reserved[source.marker] = true;
                var populationKey = source.marker;
                if (!populationSets[populationKey]) populationSets[populationKey] = {};
                populationSets[populationKey][source.population.toLowerCase() || "(unspecified)"] = true;
            }
            var nextNumber = 1;
            var used = {};
            for (var j = 0; j < sectionItems.length; j++) {
                var item = sectionItems[j];
                var label;
                if (item.kind === "number" || item.kind === "code") {
                    label = item.marker;
                } else {
                    while (reserved[String(nextNumber)] || used[String(nextNumber)]) nextNumber++;
                    label = String(nextNumber++);
                }
                var collisionKey = item.population.toLowerCase() + "\u0000" + label;
                var populationCount = Object.keys(populationSets[item.marker] || {}).length;
                if (populationCount > 1 && item.population) {
                    label += " [" + item.population + "]";
                } else if (used[collisionKey]) {
                    label += " (" + (used[collisionKey] + 1) + ")";
                }
                used[collisionKey] = (used[collisionKey] || 0) + 1;
                item.number = label;
                item.sourceMarker = item.kind === "number" || item.kind === "code" ? "" : item.displayMarker;
            }
        }
        return items;
    }

    function alphabeticLabel(index) {
        var value = index + 1;
        var label = "";
        while (value > 0) {
            value--;
            label = String.fromCharCode(97 + value % 26) + label;
            value = Math.floor(value / 26);
        }
        return label;
    }

    function appendChildId(parentId, suffix) {
        var population = parentId.match(/^(.*?)(\s+\[[^\]]+\])$/);
        if (!population) return parentId + suffix;
        return population[1] + suffix + population[2];
    }

    function flattenCriteria(items) {
        var flattened = [];
        for (var i = 0; i < items.length; i++) {
            var parent = items[i];
            flattened.push(Object.assign({}, parent, { children: [], childrenText: "" }));
            var idByLevel = [parent.number];
            var siblingIndexByLevel = [];
            for (var j = 0; j < parent.children.length; j++) {
                var child = parent.children[j];
                var level = Math.max(1, child.level || 1);
                var siblingIndex = siblingIndexByLevel[level] || 0;
                var marker = cleanLine(child.marker).replace(/^[([{]+|[)\]}.:;]+$/g, "");
                var suffix = child.kind === "bullet" ? alphabeticLabel(siblingIndex) :
                    (child.kind === "number" ? "." + marker : marker);
                var number = child.kind === "code" ? marker :
                    appendChildId(idByLevel[level - 1] || parent.number, suffix);
                idByLevel[level] = number;
                idByLevel.length = level + 1;
                siblingIndexByLevel[level] = siblingIndex + 1;
                siblingIndexByLevel.length = level + 1;
                flattened.push({
                    type: parent.type,
                    population: parent.population,
                    number: number,
                    marker: marker,
                    displayMarker: child.marker,
                    sourceMarker: "",
                    kind: child.kind || "letter",
                    category: child.category,
                    hierarchyDepth: 1,
                    indent: child.indent,
                    text: child.text,
                    children: [],
                    childrenText: "",
                    parentNumber: parent.number,
                    isSubcriterion: true
                });
            }
        }
        return flattened;
    }

    function parseCriteriaText(input) {
        var text = normalizeDocumentText(input);
        var lines = text.split("\n");
        var currentType = null;
        var currentPopulation = "";
        var currentCriterion = null;
        var currentTextEntry = null;
        var previousWasBlank = false;
        var skippingIntroContinuation = false;
        var items = [];

        for (var i = 0; i < lines.length; i++) {
            var rawLine = lines[i];
            var line = cleanLine(rawLine);
            if (!line) {
                previousWasBlank = true;
                continue;
            }
            if (isPageBoilerplate(line)) continue;

            var marker = parseListMarker(rawLine);
            var headingText = marker ? marker.text : line;
            var eligibilityHeading = getEligibilityHeading(headingText);
            if (marker && /[.!?]$/.test(marker.text) &&
                !/^(?:(?:additional|key)\s+)*(?:inclusion|exclusion)\s+(?:criteria|requirements?)\b|^criteria\s+for\s+(?:inclusion|exclusion)\b|^entry\s+(?:criteria|requirements?)\b|^(?:participant|subject)\s+eligibility\b|^who\s+(?:may|cannot)\s+participate\b|^eligible\s+participants\b/i.test(marker.text)) {
                eligibilityHeading = null;
            }
            if (eligibilityHeading) {
                currentType = eligibilityHeading.type;
                currentPopulation = eligibilityHeading.population;
                currentCriterion = null;
                currentTextEntry = null;
                skippingIntroContinuation = false;
                previousWasBlank = false;
                if (eligibilityHeading.inlineText) lines.splice(i + 1, 0, eligibilityHeading.inlineText);
                continue;
            }
            if (currentType && isKnownNonEligibilityHeading(marker ? marker.text : line)) {
                currentType = null;
                currentPopulation = "";
                currentCriterion = null;
                currentTextEntry = null;
                skippingIntroContinuation = false;
                previousWasBlank = false;
                continue;
            }
            var numberedHeadingDepth = currentType ? getNumberedSectionHeadingDepth(line) : 0;
            if (numberedHeadingDepth) {
                currentTextEntry = null;
                previousWasBlank = false;
                if (numberedHeadingDepth > 1) {
                    currentType = null;
                    currentPopulation = "";
                    currentCriterion = null;
                }
                continue;
            }
            if (currentType && marker && marker.kind === "number" &&
                looksLikeCriteriaSubheading(marker.text)) {
                currentTextEntry = null;
                previousWasBlank = false;
                if (marker.hierarchyDepth > 1) {
                    currentType = null;
                    currentPopulation = "";
                    currentCriterion = null;
                }
                continue;
            }
            var introText = marker ? marker.text : line;
            if (currentType && !currentCriterion && isEligibilityListIntroduction(introText)) {
                currentTextEntry = null;
                var narrativeIntro = /^(?:to be eligible\b.*\bcriteria|(?:an individual|a participant|participants?|subjects?)\b.*\b(?:meets?|must meet|must satisfy|must fulfill|should meet)\b.*\b(?:following criteria|criteria below)|(?:enrollment|entry|eligibility|participation)\b.*\b(?:based on|determined by|governed by)\b.*\b(?:criteria|requirements?)\b)/i.test(introText);
                skippingIntroContinuation = narrativeIntro && !/[.!?:]$/.test(introText) && !/\bcriteria\s*$/i.test(introText);
                previousWasBlank = false;
                continue;
            }
            if (currentType && skippingIntroContinuation) {
                if (marker) {
                    skippingIntroContinuation = false;
                } else {
                    if (!looksLikeCriteriaSubheading(line) && /[.!?:]$/.test(line)) {
                        skippingIntroContinuation = false;
                    }
                    previousWasBlank = false;
                    continue;
                }
            }
            if (currentType && !marker && looksLikeCriteriaSubheading(line)) {
                currentTextEntry = null;
                previousWasBlank = false;
                continue;
            }
            if (currentType && marker) {
                skippingIntroContinuation = false;
                if (currentCriterion && shouldAttachAsChild(marker, currentCriterion, currentTextEntry)) {
                    var childLevel = 1;
                    if (currentTextEntry && currentTextEntry !== currentCriterion) {
                        childLevel = Math.max(1, currentTextEntry.level || 1);
                        var indentBaseline = getChildIndentBaseline(currentCriterion, marker.category);
                        var baselineHasPeers = currentCriterion.children.some(function(childEntry) {
                            return childEntry.level === 1 && childEntry.category === marker.category;
                        });
                        var clearlyIndented = baselineHasPeers && marker.indent >= indentBaseline + 3;
                        if (marker.category === currentCriterion.category + 1) {
                            childLevel = clearlyIndented ? Math.max(2, currentTextEntry.level || 1) : 1;
                        } else if (marker.category > currentTextEntry.category) {
                            childLevel++;
                        } else if (marker.category === currentTextEntry.category &&
                            currentTextEntry.level > 1) {
                            var indentDelta = marker.indent - currentTextEntry.indent;
                            if (indentDelta >= 3) childLevel = currentTextEntry.level + 1;
                            else if (indentDelta <= -3) childLevel = currentTextEntry.level - 1;
                            else childLevel = currentTextEntry.level;
                        } else if (clearlyIndented) {
                            childLevel++;
                        }
                    }
                    var child = {
                        marker: marker.displayMarker,
                        text: marker.text,
                        indent: marker.indent,
                        category: marker.category,
                        kind: marker.kind,
                        level: Math.max(1, childLevel)
                    };
                    currentCriterion.children.push(child);
                    currentCriterion.childrenText = "\n" + currentCriterion.children.map(function(entry) {
                        return new Array(entry.level * 2 + 1).join(" ") + entry.marker + " " + entry.text;
                    }).join("\n");
                    currentTextEntry = child;
                } else {
                    currentCriterion = {
                        type: currentType,
                        population: currentPopulation,
                        marker: marker.marker,
                        displayMarker: marker.displayMarker,
                        kind: marker.kind,
                        category: marker.category,
                        hierarchyDepth: marker.hierarchyDepth,
                        indent: marker.indent,
                        text: marker.text,
                        children: [],
                        childrenText: ""
                    };
                    items.push(currentCriterion);
                    currentTextEntry = currentCriterion;
                }
                previousWasBlank = false;
                continue;
            }
            if (currentType && looksLikeNonEligibilityHeading(line)) {
                currentType = null;
                currentPopulation = "";
                currentCriterion = null;
                currentTextEntry = null;
                previousWasBlank = false;
                continue;
            }
            if (!currentType) {
                previousWasBlank = false;
                continue;
            }

            var isNewParagraph = previousWasBlank &&
                !isLikelyWrappedContinuation(
                    currentTextEntry && currentTextEntry.text,
                    line,
                    currentTextEntry && currentTextEntry.kind !== "generated"
                );
            if (!currentTextEntry || isNewParagraph) {
                currentCriterion = {
                    type: currentType,
                    population: currentPopulation,
                    marker: "",
                    displayMarker: "",
                    kind: "generated",
                    category: 0,
                    hierarchyDepth: 1,
                    indent: 0,
                    text: line,
                    children: [],
                    childrenText: ""
                };
                items.push(currentCriterion);
                currentTextEntry = currentCriterion;
            } else if (currentTextEntry) {
                currentTextEntry.text = cleanLine(currentTextEntry.text + " " + line);
                if (currentTextEntry !== currentCriterion && currentCriterion.children.indexOf(currentTextEntry) >= 0) {
                    currentCriterion.childrenText = "\n" + currentCriterion.children.map(function(entry) {
                        return new Array(entry.level * 2 + 1).join(" ") + entry.marker + " " + entry.text;
                    }).join("\n");
                }
            }
            previousWasBlank = false;
        }

        items = deduplicateCriteria(items);
        assignDisplayNumbers(items);
        return {
            inclusion: items.filter(function(item) { return item.type === "inclusion"; }),
            exclusion: items.filter(function(item) { return item.type === "exclusion"; })
        };
    }

    function xmlAttr(element, name) {
        return element ? (element.getAttributeNS(TEXT_NS, name) || element.getAttribute("w:" + name) || element.getAttribute(name) || "") : "";
    }

    function findDirectChild(element, localName) {
        if (!element) return null;
        for (var i = 0; i < element.children.length; i++) {
            if (element.children[i].localName === localName) return element.children[i];
        }
        return null;
    }

    function getWordParagraphText(paragraph) {
        var text = "";
        function visit(node) {
            for (var child = node.firstChild; child; child = child.nextSibling) {
                if (child.nodeType === 3) {
                    text += child.nodeValue;
                } else if (child.nodeType === 1) {
                    if (child.localName === "del" || child.localName === "moveFrom" || child.localName === "instrText" || child.localName === "delText") continue;
                    if (child.localName === "tab") text += "\t";
                    else if (child.localName === "br" || child.localName === "cr") text += " ";
                    else if (child.localName === "t") {
                        text += child.textContent || "";
                    } else {
                        visit(child);
                    }
                }
            }
        }
        visit(paragraph);
        return cleanLine(text);
    }

    function parseWordNumbering(numberingDocument) {
        var abstractLevels = {};
        var abstractNodes = numberingDocument.getElementsByTagNameNS(TEXT_NS, "abstractNum");
        for (var i = 0; i < abstractNodes.length; i++) {
            var abstractId = xmlAttr(abstractNodes[i], "abstractNumId");
            abstractLevels[abstractId] = {};
            var levels = abstractNodes[i].getElementsByTagNameNS(TEXT_NS, "lvl");
            for (var l = 0; l < levels.length; l++) {
                var level = levels[l];
                var ilvl = xmlAttr(level, "ilvl") || "0";
                var fmt = findDirectChild(level, "numFmt");
                var lvlText = findDirectChild(level, "lvlText");
                var start = findDirectChild(level, "start");
                abstractLevels[abstractId][ilvl] = {
                    format: xmlAttr(fmt, "val") || "decimal",
                    text: xmlAttr(lvlText, "val") || "%1.",
                    start: Number(xmlAttr(start, "val") || 1)
                };
            }
        }

        var nums = {};
        var numNodes = numberingDocument.getElementsByTagNameNS(TEXT_NS, "num");
        for (var n = 0; n < numNodes.length; n++) {
            var numId = xmlAttr(numNodes[n], "numId");
            var abstractNumId = xmlAttr(findDirectChild(numNodes[n], "abstractNumId"), "val");
            nums[numId] = abstractLevels[abstractNumId] || {};
        }
        return nums;
    }

    function readLimitedStream(stream, expectedSize) {
        var reader = stream.getReader();
        var chunks = [];
        var total = 0;
        function readNext() {
            return reader.read().then(function(result) {
                if (result.done) {
                    if (expectedSize && total !== expectedSize) throw new Error("The Word document archive is incomplete or damaged.");
                    var output = new Uint8Array(total);
                    var offset = 0;
                    for (var i = 0; i < chunks.length; i++) {
                        output.set(chunks[i], offset);
                        offset += chunks[i].byteLength;
                    }
                    return output;
                }
                total += result.value.byteLength;
                if (total > MAX_TEXT_LENGTH) {
                    try { reader.cancel(); } catch (e) {}
                    throw new Error("A Word document part is too large to process safely.");
                }
                chunks.push(result.value);
                return readNext();
            });
        }
        return readNext().catch(function(error) {
            try { reader.cancel(); } catch (e) {}
            throw error;
        });
    }

    function numberToAlpha(number, upper) {
        var result = "";
        var value = Math.max(1, number);
        while (value > 0) {
            value--;
            result = String.fromCharCode((upper ? 65 : 97) + value % 26) + result;
            value = Math.floor(value / 26);
        }
        return result;
    }

    function numberToRoman(number, upper) {
        var values = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
        var marks = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"];
        var result = "";
        var value = Math.max(1, Math.min(3999, number));
        for (var i = 0; i < values.length; i++) {
            while (value >= values[i]) {
                result += marks[i];
                value -= values[i];
            }
        }
        return upper ? result : result.toLowerCase();
    }

    function formatWordNumber(value, format) {
        if (/^(?:lowerLetter|lowerAlpha)$/.test(format)) return numberToAlpha(value, false);
        if (/^(?:upperLetter|upperAlpha)$/.test(format)) return numberToAlpha(value, true);
        if (format === "lowerRoman") return numberToRoman(value, false);
        if (format === "upperRoman") return numberToRoman(value, true);
        if (format === "bullet") return "\u2022";
        if (format === "decimalZero") return String(value).padStart(2, "0");
        return String(value);
    }

    function makeWordMarker(numbering, counters, numId, levelIndex) {
        var levels = numbering[numId] || {};
        var level = levels[String(levelIndex)] || { format: "decimal", text: "%1.", start: 1 };
        var template = level.text || "%1.";
        return template.replace(/%(\d+)/g, function(all, indexText) {
            var refLevel = Number(indexText) - 1;
            var refDef = levels[String(refLevel)] || level;
            var count = counters[numId] && counters[numId][refLevel];
            return formatWordNumber(count || refDef.start || 1, refDef.format || "decimal");
        });
    }

    function parseWordDocument(documentXml, numberingXml) {
        var xmlParser = new DOMParser();
        var doc = xmlParser.parseFromString(documentXml, "application/xml");
        if (doc.getElementsByTagName("parsererror").length) throw new Error("The Word document contains unreadable XML.");
        var numbering = {};
        if (numberingXml) {
            var numberingDocument = xmlParser.parseFromString(numberingXml, "application/xml");
            if (!numberingDocument.getElementsByTagName("parsererror").length) numbering = parseWordNumbering(numberingDocument);
        }
        var paragraphs = doc.getElementsByTagNameNS(TEXT_NS, "p");
        var output = [];
        var counters = {};
        for (var i = 0; i < paragraphs.length; i++) {
            var paragraph = paragraphs[i];
            var pPr = findDirectChild(paragraph, "pPr");
            var numPr = findDirectChild(pPr, "numPr");
            var numId = xmlAttr(findDirectChild(numPr, "numId"), "val");
            var ilvl = Number(xmlAttr(findDirectChild(numPr, "ilvl"), "val") || 0);
            var text = getWordParagraphText(paragraph);
            if (!text && !numId) continue;
            var prefix = "";
            var indent = 0;
            if (numId) {
                if (!counters[numId]) counters[numId] = [];
                var levels = numbering[numId] || {};
                var level = levels[String(ilvl)] || { start: 1 };
                counters[numId][ilvl] = (counters[numId][ilvl] || (level.start || 1) - 1) + 1;
                for (var deeper = ilvl + 1; deeper < counters[numId].length; deeper++) counters[numId][deeper] = 0;
                prefix = makeWordMarker(numbering, counters, numId, ilvl) + " ";
                indent = ilvl * 2;
            } else {
                var ind = findDirectChild(pPr, "ind");
                indent = Math.max(0, Math.min(30, Math.round(Number(xmlAttr(ind, "left") || 0) / 360)));
            }
            output.push(new Array(indent + 1).join(" ") + prefix + text);
        }
        return output.join("\n\n");
    }

    function findZipEntry(bytes, entryName) {
        var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var searchStart = Math.max(0, bytes.length - 65557);
        var eocd = -1;
        for (var i = bytes.length - 22; i >= searchStart; i--) {
            if (view.getUint32(i, true) === 0x06054b50) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0) throw new Error("This is not a readable .docx file.");
        var entryCount = view.getUint16(eocd + 10, true);
        var directoryOffset = view.getUint32(eocd + 16, true);
        var offset = directoryOffset;
        var decoder = new TextDecoder();
        for (var entry = 0; entry < entryCount; entry++) {
            if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("The Word document archive is malformed.");
            var method = view.getUint16(offset + 10, true);
            var compressedSize = view.getUint32(offset + 20, true);
            var uncompressedSize = view.getUint32(offset + 24, true);
            var nameLength = view.getUint16(offset + 28, true);
            var extraLength = view.getUint16(offset + 30, true);
            var commentLength = view.getUint16(offset + 32, true);
            var localOffset = view.getUint32(offset + 42, true);
            var nameStart = offset + 46;
            var name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
            if (name === entryName) {
                if (uncompressedSize > MAX_TEXT_LENGTH) throw new Error("A Word document part is too large to process safely.");
                if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("The Word document archive is malformed.");
                var localNameLength = view.getUint16(localOffset + 26, true);
                var localExtraLength = view.getUint16(localOffset + 28, true);
                var dataStart = localOffset + 30 + localNameLength + localExtraLength;
                if (dataStart + compressedSize > bytes.length) throw new Error("The Word document archive is incomplete or damaged.");
                var compressed = bytes.slice(dataStart, dataStart + compressedSize);
                if (method === 0) {
                    if (compressedSize !== uncompressedSize) throw new Error("The Word document archive is incomplete or damaged.");
                    return Promise.resolve(compressed);
                }
                if (method !== 8 || typeof DecompressionStream === "undefined") {
                    throw new Error("This browser cannot decompress the selected Word document.");
                }
                var stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
                return readLimitedStream(stream, uncompressedSize);
            }
            offset = nameStart + nameLength + extraLength + commentLength;
        }
        return Promise.resolve(null);
    }

    function readWordFile(file) {
        return file.arrayBuffer().then(function(buffer) {
            var bytes = new Uint8Array(buffer);
            return Promise.all([
                findZipEntry(bytes, "word/document.xml"),
                findZipEntry(bytes, "word/numbering.xml")
            ]).then(function(parts) {
                if (!parts[0]) throw new Error("The Word document does not contain readable document text.");
                var decoder = new TextDecoder("utf-8");
                return parseWordDocument(decoder.decode(parts[0]), parts[1] ? decoder.decode(parts[1]) : "");
            });
        });
    }

    function getPdfModule() {
        if (!pdfModulePromise) {
            var extensionApi = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL;
            if (!extensionApi) return Promise.reject(new Error("The local PDF reader is unavailable."));
            pdfModulePromise = import(chrome.runtime.getURL("vendor/pdfjs/pdf.min.mjs")).then(function(pdfjs) {
                pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdfjs/pdf.worker.min.mjs");
                return pdfjs;
            }).catch(function(error) {
                pdfModulePromise = null;
                throw error;
            });
        }
        return pdfModulePromise;
    }

    function getPageVerticalPosition(pageRecord, line) {
        var bottom = Number(pageRecord.bounds[1]) || 0;
        var top = Number(pageRecord.bounds[3]) || 0;
        var height = Math.abs(top - bottom);
        if (!height) return 0.5;
        return Math.max(0, Math.min(1, (line.y - bottom) / height));
    }

    function isPdfEdgeLine(pageRecord, line) {
        var position = getPageVerticalPosition(pageRecord, line);
        return position >= 0.9 || position <= 0.1;
    }

    function isLikelyPdfFootnote(pageRecord, line) {
        if (getPageVerticalPosition(pageRecord, line) > 0.12 || line.fontSize > 8) return false;
        return /^(?:[*†‡§¶¹²³⁴⁵⁶⁷⁸⁹⁰]|\[\d{1,2}\])\s*\S/.test(line.text) ||
            /^\d{1,2}[.)]\s+(?:note|abbreviation|source|reference)\b/i.test(line.text);
    }

    function filterPdfBoilerplatePages(pages) {
        var repeatedEdgeLines = new Map();
        for (var pageIndex = 0; pageIndex < pages.length; pageIndex++) {
            var seenOnPage = new Set();
            var pageRecord = pages[pageIndex];
            for (var lineIndex = 0; lineIndex < pageRecord.lines.length; lineIndex++) {
                var line = pageRecord.lines[lineIndex];
                var normalized = canonicalText(line.text);
                if (!normalized || normalized.length < 5 || normalized.length > 140 ||
                    !isPdfEdgeLine(pageRecord, line) || parseListMarker(line.text) ||
                    getEligibilityHeading(line.text)) continue;
                seenOnPage.add(normalized);
            }
            seenOnPage.forEach(function(key) {
                repeatedEdgeLines.set(key, (repeatedEdgeLines.get(key) || 0) + 1);
            });
        }

        return pages.map(function(pageRecord) {
            var insideFootnote = false;
            return pageRecord.lines.filter(function(line) {
                if (!line.text) return !insideFootnote;
                var normalized = canonicalText(line.text);
                if (isLikelyPdfFootnote(pageRecord, line)) {
                    insideFootnote = true;
                    return false;
                }
                if (insideFootnote) {
                    var position = getPageVerticalPosition(pageRecord, line);
                    if (position <= 0.15 && line.fontSize <= 9 && !parseListMarker(line.text)) return false;
                    insideFootnote = false;
                }
                return !isPageBoilerplate(line.text) &&
                    !(isPdfEdgeLine(pageRecord, line) && (repeatedEdgeLines.get(normalized) || 0) >= 2);
            }).map(function(line) { return line.text; }).join("\n");
        });
    }

    function readPdfFile(file) {
        return getPdfModule().then(function(pdfjs) {
            return file.arrayBuffer().then(function(buffer) {
                var task = pdfjs.getDocument({
                    data: new Uint8Array(buffer),
                    isEvalSupported: false,
                    useWasm: false,
                    useSystemFonts: true,
                    // Suppress non-fatal parser diagnostics; document read failures still reject the task.
                    verbosity: pdfjs.VerbosityLevel.ERRORS
                });
                return task.promise.then(function(pdf) {
                    if (pdf.numPages > MAX_PDF_PAGES) {
                        try { pdf.destroy(); } catch (e) {}
                        throw new Error("This PDF has more than " + MAX_PDF_PAGES + " pages. Split it into smaller files and try again.");
                    }
                    var pageRecords = [];
                    var chain = Promise.resolve();
                    for (var pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
                        (function(number) {
                            chain = chain.then(function() {
                                return pdf.getPage(number).then(function(page) {
                                    return page.getTextContent().then(function(content) {
                                        var lines = [];
                                        var current = "";
                                        var currentY = null;
                                        var lineStartY = null;
                                        var lastRight = null;
                                        var currentSize = 10;
                                        var lineStartSize = 10;
                                        var lineStartX = null;
                                        var bounds = Array.prototype.slice.call(page.view || [0, 0, 0, 0]);
                                        function pushCurrentLine() {
                                            var indent = new Array(Math.max(0, Math.min(24, Math.floor((lineStartX - pageLeft) / 6))) + 1).join(" ");
                                            lines.push({
                                                text: indent + current,
                                                y: lineStartY,
                                                fontSize: lineStartSize
                                            });
                                        }
                                        var pageLeft = content.items.reduce(function(minimum, textItem) {
                                            var x = Number((textItem.transform || [])[4]) || 0;
                                            return Math.min(minimum, x);
                                        }, Infinity);
                                        if (!isFinite(pageLeft)) pageLeft = 0;
                                        for (var i = 0; i < content.items.length; i++) {
                                            var item = content.items[i];
                                            if (!item.str) continue;
                                            var transform = item.transform || [];
                                            var x = Number(transform[4]) || 0;
                                            var y = Number(transform[5]) || 0;
                                            var size = Math.abs(Number(transform[0]) || Number(transform[3]) || 10);
                                            if (currentY !== null && Math.abs(y - currentY) > Math.max(2, currentSize * 0.55)) {
                                                if (Math.abs(y - currentY) > currentSize * 1.35) {
                                                    lines.push({ text: "", y: y, fontSize: size });
                                                }
                                                pushCurrentLine();
                                                current = "";
                                                lastRight = null;
                                                lineStartX = null;
                                            }
                                            currentY = y;
                                            currentSize = size || currentSize;
                                            if (lineStartX === null) {
                                                lineStartX = x;
                                                lineStartY = y;
                                                lineStartSize = currentSize;
                                            }
                                            if (current && lastRight !== null && x - lastRight > Math.max(1, currentSize * 0.12) && !/\s$/.test(current)) current += " ";
                                            current += item.str;
                                            lastRight = x + (Number(item.width) || item.str.length * currentSize * 0.45);
                                            if (item.hasEOL) {
                                                pushCurrentLine();
                                                current = "";
                                                currentY = null;
                                                lineStartY = null;
                                                lastRight = null;
                                                lineStartX = null;
                                            }
                                        }
                                        if (current) {
                                            pushCurrentLine();
                                        }
                                        pageRecords.push({ lines: lines, bounds: bounds });
                                        page.cleanup();
                                    });
                                });
                            });
                        })(pageNumber);
                    }
                    return chain.then(function() {
                        var text = filterPdfBoilerplatePages(pageRecords).join("\n");
                        if (text.length > MAX_TEXT_LENGTH) throw new Error("This PDF contains too much text to process safely.");
                        return text;
                    }).finally(function() { return pdf.destroy(); });
                });
            });
        });
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
        var textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        document.body.appendChild(textarea);
        textarea.select();
        var copied = false;
        try { copied = document.execCommand("copy"); } catch (e) {}
        textarea.remove();
        return copied ? Promise.resolve() : Promise.reject(new Error("Clipboard access was denied by the browser."));
    }

    function buildCopyText(items) {
        var result = [];
        var lastPopulation = null;
        items = flattenCriteria(items);
        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            if (item.population && item.population !== lastPopulation) {
                result.push("[Population: " + item.population + "]");
                lastPopulation = item.population;
            }
            var prefix = item.type === "inclusion" ? "INC" : "EXC";
            var main = prefix + " #" + item.number + ": " + (item.sourceMarker ? item.sourceMarker + " " : "") + item.text;
            result.push(main);
        }
        return result.join("\n\n");
    }

    function addCriterionCards(container, items, emptyMessage, typeLabel) {
        if (!items.length) {
            var empty = document.createElement("p");
            empty.textContent = emptyMessage;
            empty.style.cssText = "margin:14px 0 0;padding:14px;border:1px dashed #4b5563;border-radius:7px;background:#22262b;color:#cbd5e1;text-align:center;line-height:1.5;";
            container.appendChild(empty);
            return;
        }
        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            var card = document.createElement("article");
            var isInclusion = item.type === "inclusion";
            card.style.cssText = "display:flex;align-items:flex-start;gap:12px;padding:12px;margin:" +
                (item.isSubcriterion ? "8px 0 0 24px" : "10px 0 0") + ";border:1px solid #3b4149;" +
                (item.isSubcriterion ? "border-left:3px solid " + (isInclusion ? "#4ade80" : "#f87171") + ";background:#202428;" : "background:#24282d;") +
                "border-radius:7px;color:#e5e7eb;box-shadow:0 1px 3px rgba(0,0,0,0.2);";
            var number = document.createElement("strong");
            var prefix = item.type === "inclusion" ? "INC" : "EXC";
            number.textContent = prefix + " #" + item.number + ":";
            number.setAttribute("aria-label", typeLabel + " criterion " + item.number +
                (item.isSubcriterion ? ", subcriterion of " + item.parentNumber : ""));
            number.style.cssText = "flex:0 0 auto;max-width:100%;padding:5px 7px;border-radius:5px;background:" + (isInclusion ? "#183b29" : "#492126") + ";color:" + (isInclusion ? "#bbf7d0" : "#fecaca") + ";font-size:12px;line-height:1.35;overflow-wrap:anywhere;";
            var content = document.createElement("div");
            content.style.cssText = "min-width:0;flex:1;white-space:pre-wrap;overflow-wrap:anywhere;color:#e5e7eb;font-size:14px;line-height:1.55;";
            var text = document.createElement("div");
            text.textContent = (item.sourceMarker ? item.sourceMarker + " " : "") + item.text + item.childrenText;
            content.appendChild(text);
            if (item.population) {
                var population = document.createElement("div");
                population.textContent = "Population: " + item.population;
                population.style.cssText = "display:inline-block;margin-top:8px;padding:3px 8px;border:1px solid #414750;border-radius:999px;background:#2d3238;color:#cbd5e1;font-size:11px;line-height:1.4;";
                content.appendChild(population);
            }
            card.appendChild(number);
            card.appendChild(content);
            container.appendChild(card);
        }
    }

    function open(options) {
        options = options || {};
        if (typeof options.createPopup !== "function") return;

        var content = document.createElement("div");
        content.style.cssText = "height:100%;min-height:0;display:flex;flex-direction:column;gap:16px;color:#f8fafc;";
        var intro = document.createElement("div");
        intro.style.cssText = "display:flex;flex-direction:column;gap:5px;";
        var introTitle = document.createElement("h2");
        introTitle.textContent = "Select a protocol document";
        introTitle.style.cssText = "margin:0;color:#f8fafc;font-size:18px;line-height:1.3;font-weight:700;";
        var introText = document.createElement("p");
        introText.textContent = "Choose a text-based PDF or Word (.docx). Files are processed locally and are not uploaded or logged.";
        introText.style.cssText = "margin:0;max-width:900px;color:#cbd5e1;font-size:14px;line-height:1.55;";
        var reviewNote = document.createElement("p");
        reviewNote.textContent = "Review extracted criteria against the source protocol before use. Scanned PDFs without selectable text are not supported.";
        reviewNote.style.cssText = "margin:0;max-width:900px;color:#94a3b8;font-size:13px;line-height:1.5;";
        intro.appendChild(introTitle);
        intro.appendChild(introText);
        intro.appendChild(reviewNote);
        content.appendChild(intro);

        var filePanel = document.createElement("section");
        filePanel.style.cssText = "display:flex;flex-direction:column;gap:12px;padding:18px;border:1px solid #383e46;border-radius:10px;background:#1c1f23;color:#e5e7eb;box-shadow:0 2px 10px rgba(0,0,0,0.28);";
        var fileTitleId = "inc-exc-cleaner-file-title-" + (++panelSequence);
        var panelId = panelSequence;
        filePanel.setAttribute("aria-labelledby", fileTitleId);
        var label = document.createElement("h3");
        label.id = fileTitleId;
        label.textContent = "Protocol file";
        label.style.cssText = "margin:0;color:#f1f5f9;font-size:15px;font-weight:700;line-height:1.35;";
        var fileHelp = document.createElement("p");
        fileHelp.id = "inc-exc-cleaner-file-help-" + panelSequence;
        fileHelp.textContent = "PDF or DOCX · maximum 40 MB";
        fileHelp.style.cssText = "margin:-7px 0 0;color:#9ca3af;font-size:13px;line-height:1.4;";
        var formRow = document.createElement("div");
        formRow.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:center;";
        var input = document.createElement("input");
        input.id = "inc-exc-cleaner-file-" + panelSequence;
        input.type = "file";
        input.accept = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        input.setAttribute("aria-label", "Select a protocol PDF or Word DOCX file");
        input.setAttribute("aria-hidden", "true");
        input.tabIndex = -1;
        input.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;";
        var chooseButton = document.createElement("button");
        chooseButton.type = "button";
        chooseButton.textContent = "Choose file";
        chooseButton.setAttribute("aria-label", "Choose a protocol PDF or DOCX file");
        chooseButton.style.cssText = "flex:0 0 auto;min-height:42px;padding:9px 15px;border:1px solid #4b5563;border-radius:7px;background:#292d33;color:#f1f5f9;font-size:14px;font-weight:600;cursor:pointer;transition:background 120ms ease,border-color 120ms ease;";
        chooseButton.addEventListener("click", function() { input.click(); });
        function setChoosingDisabled(disabled) {
            input.disabled = disabled;
            chooseButton.disabled = disabled;
            chooseButton.style.background = disabled ? "#30343a" : "#292d33";
            chooseButton.style.color = disabled ? "#9ca3af" : "#f1f5f9";
            chooseButton.style.cursor = disabled ? "not-allowed" : "pointer";
        }
        var fileName = document.createElement("span");
        fileName.id = "inc-exc-cleaner-file-name-" + panelId;
        fileName.textContent = "No file selected";
        fileName.setAttribute("aria-live", "polite");
        fileName.style.cssText = "flex:1 1 220px;min-width:0;padding:9px 11px;border:1px solid #3d444d;border-radius:6px;background:#25292e;color:#cbd5e1;font-size:14px;line-height:1.45;overflow-wrap:anywhere;";
        chooseButton.setAttribute("aria-describedby", fileHelp.id + " " + fileName.id);
        var processButton = document.createElement("button");
        processButton.type = "button";
        processButton.textContent = "Process";
        processButton.style.cssText = "box-sizing:border-box;flex:0 0 120px;min-height:42px;padding:9px 16px;border:1px solid transparent;border-radius:7px;background:#4b5563;color:#e5e7eb;font-size:14px;font-weight:700;cursor:not-allowed;box-shadow:0 1px 2px rgba(0,0,0,0.24);transition:background 120ms ease;";
        function setProcessDisabled(disabled) {
            processButton.disabled = disabled;
            processButton.style.background = disabled ? "#4b5563" : "#2563eb";
            processButton.style.color = disabled ? "#d1d5db" : "#fff";
            processButton.style.cursor = disabled ? "not-allowed" : "pointer";
        }
        function addButtonFocusTreatment(button) {
            button.addEventListener("focus", function() {
                button.style.outline = "3px solid #60a5fa";
                button.style.outlineOffset = "2px";
            });
            button.addEventListener("blur", function() {
                button.style.outline = "";
                button.style.outlineOffset = "";
            });
        }
        addButtonFocusTreatment(chooseButton);
        addButtonFocusTreatment(processButton);
        chooseButton.addEventListener("mouseenter", function() {
            if (!chooseButton.disabled) chooseButton.style.background = "#343a40";
        });
        chooseButton.addEventListener("mouseleave", function() {
            if (!chooseButton.disabled) chooseButton.style.background = "#292d33";
        });
        processButton.addEventListener("mouseenter", function() {
            if (!processButton.disabled) processButton.style.background = "#1d4ed8";
        });
        processButton.addEventListener("mouseleave", function() {
            if (!processButton.disabled) processButton.style.background = "#2563eb";
        });
        setProcessDisabled(true);
        formRow.appendChild(input);
        formRow.appendChild(chooseButton);
        formRow.appendChild(fileName);
        formRow.appendChild(processButton);
        filePanel.appendChild(label);
        filePanel.appendChild(fileHelp);
        filePanel.appendChild(formRow);
        content.appendChild(filePanel);

        var status = document.createElement("div");
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        status.setAttribute("aria-atomic", "true");
        status.style.cssText = "display:none;padding:11px 13px;border:1px solid #39424e;border-left:4px solid #60a5fa;border-radius:7px;background:#1e242c;color:#e2e8f0;font-size:13px;line-height:1.5;";
        function setStatus(message, tone) {
            status.textContent = message;
            status.style.display = message ? "block" : "none";
            status.style.borderLeftColor = tone === "success" ? "#22c55e" :
                (tone === "error" ? "#f87171" : (tone === "warning" ? "#fbbf24" : "#60a5fa"));
        }
        content.appendChild(status);

        var results = document.createElement("div");
        results.style.cssText = "display:none;flex:1;min-height:0;overflow:auto;padding:2px 3px 8px;";
        content.appendChild(results);

        var selectedFile = null;
        input.addEventListener("change", function() {
            selectedFile = input.files && input.files.length ? input.files[0] : null;
            fileName.textContent = selectedFile ? selectedFile.name : "No file selected";
            fileName.title = selectedFile ? selectedFile.name : "";
            results.style.display = "none";
            results.textContent = "";
            setProcessDisabled(!selectedFile);
            setStatus("", "info");
            if (selectedFile && selectedFile.size > MAX_FILE_SIZE) {
                setProcessDisabled(true);
                setStatus("This file exceeds the 40 MB processing limit.", "error");
            } else if (selectedFile && !/\.(?:pdf|docx)$/i.test(selectedFile.name)) {
                setProcessDisabled(true);
                setStatus("Unsupported file type. Choose a PDF or a modern Word .docx file.", "error");
            }
        });

        processButton.addEventListener("click", function() {
            if (!selectedFile || processButton.disabled) return;
            var file = selectedFile;
            setProcessDisabled(true);
            setChoosingDisabled(true);
            processButton.textContent = "Processing…";
            content.setAttribute("aria-busy", "true");
            results.style.display = "none";
            results.textContent = "";
            setStatus("Reading the selected document locally…", "info");
            var reader = /\.pdf$/i.test(file.name) ? readPdfFile(file) : readWordFile(file);
            reader.then(function(text) {
                if (!text || !text.trim()) {
                    setStatus("No readable text was found. This may be an image-only scan; OCR is not available in this tool.", "warning");
                    return;
                }
                var extracted = parseCriteriaText(text);
                var inclusionCount = flattenCriteria(extracted.inclusion).length;
                var exclusionCount = flattenCriteria(extracted.exclusion).length;
                var total = inclusionCount + exclusionCount;
                if (!total) {
                    setStatus("No recognized inclusion or exclusion criteria were found. Check that the protocol contains selectable text and clearly labeled eligibility sections.", "warning");
                    return;
                }
                if (total > MAX_CRITERIA) {
                    setStatus("More than " + MAX_CRITERIA + " criteria were found. Split the document into smaller sections and process them separately.", "warning");
                    return;
                }
                setStatus("Extraction complete: " + inclusionCount + " inclusion and " + exclusionCount + " exclusion criteria found.", "success");
                renderResults(results, extracted, panelId);
            }).catch(function(error) {
                setStatus(error && error.message ? error.message : "The document could not be read. Try a different PDF or .docx file.", "error");
            }).finally(function() {
                processButton.textContent = "Process";
                setProcessDisabled(!selectedFile);
                setChoosingDisabled(false);
                content.removeAttribute("aria-busy");
            });
        });

        options.createPopup({
            title: "INC/EXC Cleaner",
            description: "Extract inclusion and exclusion criteria from a protocol.",
            content: content,
            width: "min(1100px, 95vw)",
            height: "min(800px, 90vh)",
            maxWidth: "96vw",
            maxHeight: "94vh"
        });
    }

    function renderResults(container, extracted, panelId) {
        container.textContent = "";
        container.style.display = "block";
        var columns = document.createElement("div");
        columns.style.cssText = "display:flex;flex-wrap:wrap;align-items:stretch;gap:16px;";
        var sections = [
            { id: "inclusion", title: "Inclusion Criteria", items: flattenCriteria(extracted.inclusion), color: "#4ade80", empty: "No inclusion criteria were identified." },
            { id: "exclusion", title: "Exclusion Criteria", items: flattenCriteria(extracted.exclusion), color: "#f87171", empty: "No exclusion criteria were identified." }
        ];
        for (var i = 0; i < sections.length; i++) {
            (function(section) {
                var panel = document.createElement("section");
                var titleId = "inc-exc-cleaner-" + panelId + "-" + section.id + "-title";
                panel.setAttribute("aria-labelledby", titleId);
                panel.style.cssText = "flex:1 1 360px;min-width:0;padding:14px;border:1px solid #383e46;border-top:4px solid " + section.color + ";border-radius:9px;background:#1c1f23;box-shadow:0 2px 8px rgba(0,0,0,0.24);";
                var header = document.createElement("div");
                header.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-bottom:11px;border-bottom:1px solid #383e46;";
                var title = document.createElement("h2");
                title.id = titleId;
                title.textContent = section.title;
                title.style.cssText = "margin:0;color:#f1f5f9;font-size:17px;line-height:1.35;font-weight:700;";
                var count = document.createElement("span");
                count.textContent = String(section.items.length);
                count.setAttribute("aria-label", section.items.length + " criteria");
                count.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-width:25px;height:25px;padding:0 7px;border:1px solid " + (section.id === "inclusion" ? "#315c41" : "#6b373a") + ";border-radius:999px;background:" + (section.id === "inclusion" ? "#1b3325" : "#392326") + ";color:" + (section.id === "inclusion" ? "#bbf7d0" : "#fecaca") + ";font-size:12px;font-weight:700;";
                var titleGroup = document.createElement("div");
                titleGroup.style.cssText = "display:flex;align-items:center;gap:9px;";
                var copyColor = section.id === "inclusion" ? "#166534" : "#991b1b";
                var copyHoverColor = section.id === "inclusion" ? "#14532d" : "#7f1d1d";
                var copyButton = document.createElement("button");
                copyButton.type = "button";
                copyButton.textContent = "Copy all " + section.id;
                copyButton.disabled = section.items.length === 0;
                copyButton.setAttribute("aria-label", "Copy all " + section.id + " criteria");
                copyButton.style.cssText = "min-height:36px;padding:7px 12px;border:1px solid " + copyColor + ";border-radius:6px;background:" + copyColor + ";color:#fff;font-size:13px;font-weight:600;cursor:pointer;transition:background 120ms ease,border-color 120ms ease;";
                if (copyButton.disabled) {
                    copyButton.style.background = "#4b5563";
                    copyButton.style.borderColor = "#4b5563";
                    copyButton.style.cursor = "not-allowed";
                }
                copyButton.addEventListener("mouseenter", function() {
                    if (!copyButton.disabled) {
                        copyButton.style.background = copyHoverColor;
                        copyButton.style.borderColor = copyHoverColor;
                    }
                });
                copyButton.addEventListener("mouseleave", function() {
                    if (!copyButton.disabled) {
                        copyButton.style.background = copyColor;
                        copyButton.style.borderColor = copyColor;
                    }
                });
                copyButton.addEventListener("focus", function() {
                    copyButton.style.outline = "3px solid #60a5fa";
                    copyButton.style.outlineOffset = "2px";
                });
                copyButton.addEventListener("blur", function() {
                    copyButton.style.outline = "";
                    copyButton.style.outlineOffset = "";
                });
                var copyStatus = document.createElement("span");
                copyStatus.setAttribute("role", "status");
                copyStatus.setAttribute("aria-live", "polite");
                copyStatus.setAttribute("aria-atomic", "true");
                copyStatus.style.cssText = "display:block;min-height:18px;padding-top:8px;color:#cbd5e1;font-size:12px;line-height:1.4;";
                copyButton.addEventListener("click", function() {
                    if (!section.items.length) return;
                    copyButton.disabled = true;
                    copyStatus.textContent = "Copying…";
                    copyText(buildCopyText(section.items)).then(function() {
                        copyStatus.textContent = "Copied " + section.items.length + " criteria to the clipboard.";
                    }).catch(function(error) {
                        copyStatus.textContent = error && error.message ? error.message : "Could not copy criteria to the clipboard.";
                    }).finally(function() {
                        copyButton.disabled = section.items.length === 0;
                    });
                });
                titleGroup.appendChild(title);
                titleGroup.appendChild(count);
                header.appendChild(titleGroup);
                header.appendChild(copyButton);
                panel.appendChild(header);
                panel.appendChild(copyStatus);
                addCriterionCards(panel, section.items, section.empty, section.title.replace(/ Criteria$/, ""));
                columns.appendChild(panel);
            })(sections[i]);
        }
        container.appendChild(columns);
    }

    window.IncExcCleaner = {
        open: open,
        parseText: parseCriteriaText,
        formatCopyText: buildCopyText
    };
})();
