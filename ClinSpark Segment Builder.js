(function() {
    "use strict";

    var SB_HOSTS = ["cenexel.clinspark.com", "cenexeltest.clinspark.com"];
    var SB_PANEL_ID = "clinsparkSegmentBuilder";
    var SB_PROGRESS_ID = "clinsparkSegmentBuilderProgress";
    var SB_RUN_KEY = "activityPlanState.segmentBuilder.run";
    var SB_PROGRESS_POSITION_KEY = "activityPlanState.segmentBuilder.progressPosition";
    var SB_COUNTER = 0;
    var SB_MAX_WAIT = 20000;
    var SB_SAVE_WAIT = 150000;
    var SB_ACTIVE_TASK_DEADLINE = 0;
    var SB_RUN_ACTIVE = false;
    var SB_OFFSET_LIMITS = { days: 999, hours: 99, minutes: 99, seconds: 99 };

    function sbSleep(ms) {
        return new Promise(function(resolve) { setTimeout(resolve, ms); });
    }

    async function sbWaitFor(test, description, timeout) {
        var end = Date.now() + (timeout || SB_MAX_WAIT);
        while (Date.now() < end) {
            var result;
            try { result = test(); } catch (e) { result = null; }
            if (result) return result;
            await sbSleep(150);
        }
        throw new Error("Timed out waiting for " + description + ".");
    }

    function sbVisible(element) {
        if (!element || !element.isConnected) return false;
        var style = window.getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden" && element.getBoundingClientRect().width > 0;
    }

    function sbText(element) {
        return String(element && element.textContent || "").replace(/\s+/g, " ").trim();
    }

    function sbNormalize(value) {
        return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    }

    function sbSetValue(input, value) {
        if (!input) return;
        input.value = String(value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function sbSetChecked(input, checked) {
        if (!input) return;
        input.checked = !!checked;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function sbShowMessage(title, message) {
        var prior = document.getElementById("clinsparkSegmentBuilderMessage");
        if (prior) prior.remove();
        var overlay = document.createElement("div");
        overlay.id = "clinsparkSegmentBuilderMessage";
        overlay.style.cssText = "position:fixed;inset:0;z-index:2000002;background:rgba(0,0,0,.66);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,Segoe UI,sans-serif;";
        var card = document.createElement("div");
        card.style.cssText = "box-sizing:border-box;width:min(440px,92vw);padding:24px;background:#181818;color:#eee;border:1px solid #444;border-radius:10px;box-shadow:0 14px 50px rgba(0,0,0,.5);display:flex;flex-direction:column;gap:14px;";
        var heading = document.createElement("div");
        heading.textContent = title || "Segment Builder";
        heading.style.cssText = "font-size:16px;font-weight:700;color:#ef6666;";
        var body = document.createElement("div");
        body.textContent = message;
        body.style.cssText = "font-size:14px;line-height:1.5;color:#ccc;";
        var ok = document.createElement("button");
        ok.type = "button";
        ok.textContent = "OK";
        ok.style.cssText = "align-self:flex-end;padding:8px 24px;border:0;border-radius:6px;background:#1a7abf;color:#fff;font-weight:600;cursor:pointer;";
        ok.addEventListener("click", function() { overlay.remove(); });
        card.appendChild(heading);
        card.appendChild(body);
        card.appendChild(ok);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
    }

    function sbParseBoolean(cell, archived) {
        if (!cell) return false;
        var checkbox = cell.querySelector("input[type='checkbox']");
        if (checkbox) return !!checkbox.checked;
        var text = sbNormalize(sbText(cell) + " " + Array.prototype.map.call(cell.querySelectorAll("[title],[data-original-title]"), function(el) {
            return el.getAttribute("title") || el.getAttribute("data-original-title") || "";
        }).join(" "));
        if (/\b(no|false|active|not archived|unchecked)\b/.test(text)) return false;
        if (/\b(yes|true|archived|enforced|checked)\b/.test(text)) return true;
        var icons = cell.querySelectorAll("i,span");
        for (var i = 0; i < icons.length; i++) {
            var cls = String(icons[i].className || "");
            if (archived && cls.indexOf("fa-archive") !== -1) return true;
            if (cls.indexOf("fa-check") !== -1 || cls.indexOf("fa-check-square") !== -1) return true;
            if (icons[i].getAttribute("aria-checked") === "true") return true;
        }
        return false;
    }

    function sbParseOffset(raw) {
        var text = String(raw || "");
        var result = { days: 0, hours: 0, minutes: 0, seconds: 0 };
        var units = [
            { key: "days", label: /\bdays?\s*:\s*(\d+)\b/i, value: /(\d+)\s*(?:days?|d)\b/i },
            { key: "hours", label: /\bhours?\s*:\s*(\d+)\b/i, value: /(\d+)\s*(?:hours?|hrs?|h)\b/i },
            { key: "minutes", label: /\bminutes?\s*:\s*(\d+)\b/i, value: /(\d+)\s*(?:minutes?|mins?|m)\b/i },
            { key: "seconds", label: /\bseconds?\s*:\s*(\d+)\b/i, value: /(\d+)\s*(?:seconds?|secs?|s)\b/i }
        ];
        for (var i = 0; i < units.length; i++) {
            var match = text.match(units[i].label) || text.match(units[i].value);
            if (match) result[units[i].key] = Number(match[1]);
        }
        var clock = text.match(/(?:^|\s)(\d{1,3})\s+(\d{1,2}):(\d{2}):(\d{2})(?:\s|$)/);
        if (clock) {
            result.days = Number(clock[1]);
            result.hours = Number(clock[2]);
            result.minutes = Number(clock[3]);
            result.seconds = Number(clock[4]);
        } else {
            var shortClock = text.match(/\b(\d{1,2}):(\d{2}):(\d{2})\b/);
            if (shortClock && !/\b(?:days?|d)\b/i.test(text)) {
                result.hours = Number(shortClock[1]);
                result.minutes = Number(shortClock[2]);
                result.seconds = Number(shortClock[3]);
            }
        }
        result.days = Math.min(SB_OFFSET_LIMITS.days, Math.max(0, result.days));
        result.hours = Math.min(SB_OFFSET_LIMITS.hours, Math.max(0, result.hours));
        result.minutes = Math.min(SB_OFFSET_LIMITS.minutes, Math.max(0, result.minutes));
        result.seconds = Math.min(SB_OFFSET_LIMITS.seconds, Math.max(0, result.seconds));
        return result;
    }

    function sbParseNewSegmentLine(raw) {
        var line = String(raw || "").trim();
        var emptyOffset = { days: 0, hours: 0, minutes: 0, seconds: 0 };
        var separator = line.lastIndexOf("=");
        if (separator < 0) return { name: line, offset: emptyOffset };

        var suffix = line.slice(separator + 1).replace(/\s+/g, "");
        if (!suffix || !/^(?:\d+[dhms])+$/i.test(suffix)) {
            return { name: line, offset: emptyOffset };
        }

        var name = line.slice(0, separator).trim();
        if (!name) return { error: "Add a segment name before the offset." };
        var offset = { days: 0, hours: 0, minutes: 0, seconds: 0 };
        var seen = Object.create(null);
        var tokenPattern = /(\d+)([dhms])/ig;
        var match;
        while ((match = tokenPattern.exec(suffix))) {
            var unit = match[2].toLowerCase();
            if (seen[unit]) return { error: "Each offset unit can appear only once per segment." };
            seen[unit] = true;
            var value = Number(match[1]);
            var key = unit === "d" ? "days" : unit === "h" ? "hours" : unit === "m" ? "minutes" : "seconds";
            if (!Number.isSafeInteger(value) || value > SB_OFFSET_LIMITS[key]) {
                return { error: key.charAt(0).toUpperCase() + key.slice(1) + " must be from 0 to " + SB_OFFSET_LIMITS[key] + "." };
            }
            offset[key] = value;
        }
        return { name: name, offset: offset };
    }

    function sbNameKey(name) {
        return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
    }

    function sbDuplicateNameList(segments) {
        var counts = Object.create(null);
        segments.forEach(function(item) {
            if (item.deleted) return;
            var key = sbNameKey(item.name);
            if (key) counts[key] = (counts[key] || 0) + 1;
        });
        var duplicates = [];
        var reported = Object.create(null);
        segments.forEach(function(item) {
            if (item.deleted) return;
            var key = sbNameKey(item.name);
            if (key && counts[key] > 1 && !reported[key]) {
                reported[key] = true;
                duplicates.push(String(item.name || "").trim());
            }
        });
        return duplicates;
    }

    function sbOffsetKey(offset) {
        return [offset.days, offset.hours, offset.minutes, offset.seconds].join(":");
    }

    function sbOffsetSeconds(offset) {
        return (((Number(offset.days) * 24) + Number(offset.hours)) * 60 + Number(offset.minutes)) * 60 + Number(offset.seconds);
    }

    function sbOffsetLabel(offset) {
        return offset.days + "d " + offset.hours + "h " + offset.minutes + "m " + offset.seconds + "s";
    }

    function sbCellIndex(headers, test) {
        for (var i = 0; i < headers.length; i++) {
            if (test(sbNormalize(sbText(headers[i])))) return i;
        }
        return -1;
    }

    function sbScanSegments() {
        var tables = Array.prototype.slice.call(document.querySelectorAll("table"));
        var selected = null;
        var headerCells = [];
        for (var ti = 0; ti < tables.length; ti++) {
            var headers = Array.prototype.slice.call(tables[ti].querySelectorAll("thead th"));
            var bodyRows = tables[ti].querySelectorAll("tbody tr");
            var hasSegmentActions = false;
            for (var ri = 0; ri < bodyRows.length && !hasSegmentActions; ri++) {
                hasSegmentActions = !!bodyRows[ri].querySelector('a[href*="/segment/"], a[onclick*="/segment/"]');
            }
            if (hasSegmentActions || headers.some(function(th) { return /\bsegment\b/i.test(sbText(th)); })) {
                selected = tables[ti];
                headerCells = headers;
                if (hasSegmentActions) break;
            }
        }
        if (!selected) throw new Error("Could not find the Segment table on this page.");

        var nameIndex = sbCellIndex(headerCells, function(value) { return value === "name" || value === "segment" || value.indexOf("segment name") !== -1; });
        var enforceIndex = sbCellIndex(headerCells, function(value) { return value.indexOf("enforce") !== -1 || value.indexOf("data collection order") !== -1; });
        var archivedIndex = sbCellIndex(headerCells, function(value) { return value.indexOf("archived") !== -1; });
        var offsetIndex = sbCellIndex(headerCells, function(value) { return value.indexOf("offset") !== -1 || value.indexOf("timepoint") !== -1; });
        var rows = selected.querySelectorAll("tbody tr");
        var segments = [];
        for (var r = 0; r < rows.length; r++) {
            var row = rows[r];
            var actionLink = row.querySelector('a[href*="/activityplans/update/segment/"], a[href*="/activityplans/delete/segment/"], a[href*="/redesignplan/archivesegment/"], a[onclick*="/segment/"]');
            var actionText = sbText(row.querySelector("td:last-child"));
            var identity = "";
            if (actionLink) identity = actionLink.getAttribute("href") || actionLink.getAttribute("onclick") || "";
            if (!identity) {
                var rowLinks = row.querySelectorAll("a[href]");
                for (var ai = 0; ai < rowLinks.length; ai++) {
                    var candidate = rowLinks[ai].getAttribute("href") || "";
                    if (/\/segment\/\d+/.test(candidate)) { identity = candidate; break; }
                }
            }
            var idMatch = identity.match(/\/segment\/(\d+)/);
            if (!idMatch) continue;
            var cells = row.cells;
            if (!cells || !cells.length) continue;
            if (nameIndex < 0) nameIndex = cells.length > 1 ? 1 : 0;
            var nameCell = cells[Math.min(nameIndex, cells.length - 1)];
            var nameLink = nameCell.querySelector("a");
            var name = sbText(nameLink || nameCell);
            if (!name) continue;
            var enforceCell = enforceIndex >= 0 && cells[enforceIndex] ? cells[enforceIndex] : null;
            var archivedCell = archivedIndex >= 0 && cells[archivedIndex] ? cells[archivedIndex] : null;
            var offsetCell = offsetIndex >= 0 && cells[offsetIndex] ? cells[offsetIndex] : null;
            var offsetRaw = sbText(offsetCell);
            var archiveAction = row.querySelector('a[href*="/redesignplan/archivesegment/"]');
            var offset = sbParseOffset(offsetRaw);
            var original = {
                name: name,
                enforce: sbParseBoolean(enforceCell, false),
                archived: sbParseBoolean(archivedCell, true),
                offset: offset
            };
            if (!archivedCell) {
                original.archived = !archiveAction && (/fa-archive|archived/i.test(row.innerHTML));
            }
            segments.push({
                key: "existing-" + idMatch[1],
                id: idMatch[1],
                existing: true,
                original: original,
                name: original.name,
                enforce: original.enforce,
                archived: original.archived,
                offset: { days: offset.days, hours: offset.hours, minutes: offset.minutes, seconds: offset.seconds },
                offsetRaw: offsetRaw,
                deleted: false
            });
        }
        return { table: selected, segments: segments };
    }

    function sbSameOffset(a, b) {
        return a.days === b.days && a.hours === b.hours && a.minutes === b.minutes && a.seconds === b.seconds;
    }

    function sbIsEdited(item) {
        return item.existing && (
            item.name !== item.original.name ||
            item.enforce !== item.original.enforce ||
            !sbSameOffset(item.offset, item.original.offset)
        );
    }

    function sbButton(label, background, handler) {
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.style.cssText = "padding:8px 14px;border:1px solid #555;border-radius:5px;background:" + background + ";color:#fff;font-size:13px;font-weight:600;cursor:pointer;";
        button.addEventListener("click", handler);
        return button;
    }

    function sbShowNewDialog(onAdd) {
        var backdrop = document.createElement("div");
        backdrop.style.cssText = "position:fixed;inset:0;z-index:1000001;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,Segoe UI,sans-serif;";
        var card = document.createElement("div");
        card.style.cssText = "width:min(500px,92vw);padding:18px;background:#181818;border:1px solid #444;border-radius:8px;color:#eee;box-shadow:0 12px 40px rgba(0,0,0,.55);";
        var title = document.createElement("div");
        title.textContent = "New Segments";
        title.style.cssText = "font-weight:700;margin-bottom:10px;";
        var help = document.createElement("div");
        help.textContent = "Enter one segment per line. Add an optional offset after '=' (for example: Period 1 Day 1=1d10h).";
        help.style.cssText = "font-size:12px;color:#aaa;margin-bottom:8px;";
        var textarea = document.createElement("textarea");
        textarea.maxLength = 5000;
        textarea.rows = 8;
        textarea.placeholder = "Segment name";
        textarea.style.cssText = "box-sizing:border-box;width:100%;resize:vertical;padding:9px;background:#222;color:#fff;border:1px solid #555;border-radius:4px;font:13px system-ui;";
        var error = document.createElement("div");
        error.style.cssText = "min-height:18px;margin-top:6px;color:#ff7777;font-size:12px;";
        var actions = document.createElement("div");
        actions.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:10px;";
        actions.appendChild(sbButton("Cancel", "#333", function() { backdrop.remove(); }));
        actions.appendChild(sbButton("Add", "#168a72", function() {
            var lines = textarea.value.split(/\r?\n/).map(function(line, index) {
                return { raw: line.trim(), number: index + 1 };
            }).filter(function(line) { return !!line.raw; });
            if (!lines.length) {
                error.textContent = "Enter at least one segment name.";
                return;
            }
            var segments = [];
            for (var i = 0; i < lines.length; i++) {
                var parsed = sbParseNewSegmentLine(lines[i].raw);
                if (parsed.error) {
                    error.textContent = "Line " + lines[i].number + ": " + parsed.error;
                    return;
                }
                if (!parsed.name || parsed.name.length > 200) {
                    error.textContent = "Line " + lines[i].number + ": segment names must contain 1 to 200 characters.";
                    return;
                }
                segments.push(parsed);
            }
            onAdd(segments);
            backdrop.remove();
        }));
        card.appendChild(title);
        card.appendChild(help);
        card.appendChild(textarea);
        card.appendChild(error);
        card.appendChild(actions);
        backdrop.appendChild(card);
        backdrop.addEventListener("mousedown", function(event) {
            if (event.target === backdrop) backdrop.remove();
        });
        document.body.appendChild(backdrop);
        textarea.focus();
    }

    function sbBuildEditor(segments) {
        var prior = document.getElementById(SB_PANEL_ID);
        if (prior) prior.remove();
        var state = { segments: segments, selectedKey: segments.length ? segments[0].key : null, search: "", sortByOffset: false };
        var backdrop = document.createElement("div");
        backdrop.id = SB_PANEL_ID;
        backdrop.style.cssText = "position:fixed;inset:0;z-index:999997;background:rgba(0,0,0,.78);display:flex;align-items:stretch;justify-content:center;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#eee;";
        var shell = document.createElement("div");
        shell.style.cssText = "position:relative;display:flex;flex-direction:column;width:100vw;height:100vh;max-width:100vw;max-height:100vh;box-sizing:border-box;background:#111;border:1px solid #444;box-shadow:0 12px 48px rgba(0,0,0,.55);";
        var header = document.createElement("div");
        header.style.cssText = "height:52px;box-sizing:border-box;flex:0 0 52px;display:flex;align-items:center;justify-content:space-between;padding:0 18px;border-bottom:1px solid #333;background:#1a1a1a;";
        var heading = document.createElement("div");
        heading.textContent = "Segment Builder";
        heading.style.cssText = "font-size:16px;font-weight:700;letter-spacing:.2px;";
        var close = sbButton("Close", "#333", function() { backdrop.remove(); });
        header.appendChild(heading);
        header.appendChild(close);

        var main = document.createElement("div");
        main.style.cssText = "display:flex;flex:1;min-height:0;gap:0;padding:12px;box-sizing:border-box;";
        var minPanelWidth = Math.max(140, Math.min(260, (window.innerWidth - 60) / 2));
        var listPanel = document.createElement("section");
        listPanel.style.cssText = "display:flex;flex-direction:column;flex:0 0 56%;min-width:" + minPanelWidth + "px;min-height:0;border:1px solid #444;border-radius:6px;background:#191919;overflow:hidden;";
        var listHeader = document.createElement("div");
        listHeader.style.cssText = "padding:10px 12px;border-bottom:1px solid #333;background:#222;font-size:13px;font-weight:700;";
        listHeader.textContent = "Segments";
        var listTools = document.createElement("div");
        listTools.style.cssText = "display:flex;gap:8px;padding:9px;border-bottom:1px solid #333;";
        var search = document.createElement("input");
        search.type = "search";
        search.placeholder = "Search segments...";
        search.style.cssText = "flex:1;min-width:0;padding:8px;border:1px solid #444;border-radius:4px;background:#222;color:#fff;font-size:13px;";
        search.addEventListener("input", function() { state.search = search.value; renderList(); });
        var deleteAllButton = sbButton("Delete All", "#8b3030", function() {
            if (!state.segments.length) return;
            var allDeleted = state.segments.every(function(item) { return !!item.deleted; });
            state.segments.forEach(function(item) { item.deleted = !allDeleted; });
            deleteAllButton.textContent = allDeleted ? "Delete All" : "Undo Delete All";
            renderAll();
        });
        var sortButton = sbButton("Sort by offset", "#315b78", function() {
            state.sortByOffset = !state.sortByOffset;
            sortButton.textContent = state.sortByOffset ? "Clear sort" : "Sort by offset";
            sortButton.title = state.sortByOffset ? "Restore the original segment order" : "Sort from lowest to highest offset";
            renderList();
        });
        sortButton.title = "Sort from lowest to highest offset";
        var newButton = sbButton("New", "#168a72", function() {
            if (!saveConfig(true)) return;
            sbShowNewDialog(function(newSegments) {
                newSegments.forEach(function(newSegment) {
                    SB_COUNTER += 1;
                    var item = {
                        key: "new-" + Date.now() + "-" + SB_COUNTER,
                        id: null, existing: false, name: newSegment.name, enforce: false, archived: false,
                        offset: newSegment.offset, deleted: false
                    };
                    state.segments.push(item);
                    state.selectedKey = item.key;
                });
                renderAll();
            });
        });
        listTools.appendChild(search);
        listTools.appendChild(deleteAllButton);
        listTools.appendChild(sortButton);
        listTools.appendChild(newButton);
        var listGridColumns = window.innerWidth < 1000
            ? "minmax(120px,1fr) 125px 118px 90px 28px"
            : "minmax(0,1fr) 150px 135px 100px 28px";
        var columnHeader = document.createElement("div");
        columnHeader.style.cssText = "position:sticky;top:-8px;z-index:1;display:grid;grid-template-columns:" + listGridColumns + ";gap:8px;min-width:" + (window.innerWidth < 1000 ? "540px" : "0") + ";box-sizing:border-box;padding:8px 10px 7px;background:#191919;border-bottom:1px solid #333;color:#858d98;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;";
        ["Segment", "Offset", "Enforce order", "Archived", ""].forEach(function(label, index) {
            var cell = document.createElement("div");
            cell.textContent = label;
            cell.style.textAlign = index === 0 ? "left" : "center";
            columnHeader.appendChild(cell);
        });
        var list = document.createElement("div");
        list.style.cssText = "flex:1;min-height:0;overflow:auto;padding:8px;";
        var duplicateNotice = document.createElement("div");
        duplicateNotice.style.cssText = "display:none;padding:8px 10px;border-bottom:1px solid #663b3b;background:#321f1f;color:#ffaaaa;font-size:11px;line-height:1.4;";
        listPanel.appendChild(listHeader);
        listPanel.appendChild(listTools);
        listPanel.appendChild(duplicateNotice);
        listPanel.appendChild(list);

        var divider = document.createElement("div");
        divider.title = "Drag to resize panels";
        divider.style.cssText = "width:7px;flex:0 0 7px;margin:0 5px;border-radius:4px;background:#333;cursor:col-resize;touch-action:none;";
        var configPanel = document.createElement("section");
        configPanel.style.cssText = "display:flex;flex:1 1 44%;min-width:" + minPanelWidth + "px;min-height:0;flex-direction:column;border:1px solid #444;border-radius:6px;background:#191919;overflow:hidden;";
        var configHeader = document.createElement("div");
        configHeader.style.cssText = "padding:10px 12px;border-bottom:1px solid #333;background:#222;font-size:13px;font-weight:700;";
        configHeader.textContent = "Configuration";
        var configBody = document.createElement("div");
        configBody.style.cssText = "flex:1;min-height:0;overflow:auto;padding:16px;";
        configPanel.appendChild(configHeader);
        configPanel.appendChild(configBody);

        divider.addEventListener("pointerdown", function(event) {
            event.preventDefault();
            divider.setPointerCapture(event.pointerId);
            var startX = event.clientX;
            var startWidth = listPanel.getBoundingClientRect().width;
            function move(moveEvent) {
                var total = main.getBoundingClientRect().width;
                var next = Math.max(minPanelWidth, Math.min(total - minPanelWidth - 17, startWidth + moveEvent.clientX - startX));
                listPanel.style.flex = "0 0 " + next + "px";
            }
            function stop() {
                divider.removeEventListener("pointermove", move);
                divider.removeEventListener("pointerup", stop);
                divider.removeEventListener("pointercancel", stop);
            }
            divider.addEventListener("pointermove", move);
            divider.addEventListener("pointerup", stop);
            divider.addEventListener("pointercancel", stop);
        });

        var footer = document.createElement("div");
        footer.style.cssText = "display:flex;justify-content:flex-end;gap:8px;flex:0 0 auto;padding:12px 16px;border-top:1px solid #333;background:#1a1a1a;";
        var cancelButton = sbButton("Cancel", "#333", function() { backdrop.remove(); });
        var confirmButton = sbButton("Confirm", "#1a7abf", function() {
            try {
                if (!saveConfig(true)) return;
                var issue = sbValidate(state.segments);
                if (issue) {
                    sbShowMessage("Check segments", issue);
                    return;
                }
                confirmButton.disabled = true;
                confirmButton.textContent = "Starting...";
                backdrop.remove();
                sbRunChanges(state.segments).catch(function(error) {
                    sbShowMessage("Segment Builder", error.message || String(error));
                });
            } catch (error) {
                sbShowMessage("Check configuration", error.message || String(error));
            }
        });
        footer.appendChild(cancelButton);
        footer.appendChild(confirmButton);
        main.appendChild(listPanel);
        main.appendChild(divider);
        main.appendChild(configPanel);
        shell.appendChild(header);
        shell.appendChild(main);
        shell.appendChild(footer);
        backdrop.appendChild(shell);
        document.body.appendChild(backdrop);

        function currentItem() {
            for (var i = 0; i < state.segments.length; i++) {
                if (state.segments[i].key === state.selectedKey) return state.segments[i];
            }
            return null;
        }

        function renderList() {
            var scrollTop = list.scrollTop;
            list.innerHTML = "";
            list.appendChild(columnHeader);
            updateDuplicateNotice();
            var query = sbNormalize(state.search);
            var visibleSegments = state.segments.map(function(item, index) {
                return { item: item, index: index };
            });
            if (state.sortByOffset) {
                visibleSegments.sort(function(a, b) {
                    return sbOffsetSeconds(a.item.offset) - sbOffsetSeconds(b.item.offset) || a.index - b.index;
                });
            }
            visibleSegments.forEach(function(entry) {
                var item = entry.item;
                var searchable = sbNormalize(item.name + " " + (item.enforce ? "yes" : "no") + " " + (item.archived ? "yes" : "no") + " " + sbOffsetLabel(item.offset));
                if (query && searchable.indexOf(query) === -1) return;
                var isDeleted = !!item.deleted;
                var border = isDeleted ? "#a855f7" : (item.existing && !sbIsEdited(item) ? "#111" : "#2eaa78");
                var card = document.createElement("div");
                card.style.cssText = "display:grid;grid-template-columns:" + listGridColumns + ";gap:8px;align-items:center;min-width:" + (window.innerWidth < 1000 ? "540px" : "0") + ";box-sizing:border-box;margin-bottom:7px;padding:8px 10px;border:2px solid " + border + ";border-radius:5px;background:" + (item.key === state.selectedKey ? "#292929" : "#202020") + ";cursor:pointer;";
                card.addEventListener("click", function() {
                    if (!saveConfig(true)) return;
                    state.selectedKey = item.key;
                    renderAll();
                });
                var details = document.createElement("div");
                details.style.cssText = "display:flex;align-items:center;gap:7px;min-width:0;overflow:hidden;";
                var name = document.createElement("div");
                name.textContent = item.name || "(Unnamed segment)";
                name.title = item.name || "";
                name.style.cssText = "min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:700;";
                if (isDeleted) {
                    var mark = document.createElement("div");
                    mark.textContent = "Marked for removal";
                    mark.style.cssText = "flex:0 0 auto;padding:2px 6px;border:1px solid #744a98;border-radius:10px;background:#261b30;color:#d6a7ff;font-size:9px;font-weight:700;white-space:nowrap;";
                    details.appendChild(name);
                    details.appendChild(mark);
                } else {
                    details.appendChild(name);
                }
                var offset = document.createElement("div");
                offset.textContent = sbOffsetLabel(item.offset);
                offset.title = "Days: " + item.offset.days + ", Hours: " + item.offset.hours + ", Minutes: " + item.offset.minutes + ", Seconds: " + item.offset.seconds;
                offset.style.cssText = "min-width:0;text-align:center;color:#d6dde7;font:11px/1.3 Consolas,Monaco,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;";

                function makeStatus(value, archived) {
                    var status = document.createElement("span");
                    status.textContent = value ? "Yes" : "No";
                    var color = archived
                        ? (value ? ["#f2c078", "#49351e", "#77542a"] : ["#aeb7c2", "#2b3037", "#434b55"])
                        : (value ? ["#77d6a3", "#1d3b2d", "#32674d"] : ["#aeb7c2", "#2b3037", "#434b55"]);
                    status.style.cssText = "justify-self:center;min-width:34px;padding:3px 8px;border:1px solid " + color[2] + ";border-radius:12px;background:" + color[1] + ";color:" + color[0] + ";font-size:10px;font-weight:700;text-align:center;";
                    return status;
                }
                var enforceStatus = makeStatus(item.enforce, false);
                var archivedStatus = makeStatus(item.archived, true);

                var remove = document.createElement("button");
                remove.type = "button";
                remove.textContent = "X";
                remove.title = item.existing ? (isDeleted ? "Undo removal" : "Mark for removal") : "Remove new segment";
                remove.style.cssText = "justify-self:end;width:26px;height:26px;padding:0;border:1px solid " + (isDeleted ? "#a855f7" : "#744") + ";border-radius:5px;background:#292222;color:#ffb1b1;font-size:12px;font-weight:700;cursor:pointer;";
                remove.addEventListener("click", function(event) {
                    event.stopPropagation();
                    if (!item.existing) {
                        state.segments = state.segments.filter(function(entry) { return entry.key !== item.key; });
                        if (state.selectedKey === item.key) state.selectedKey = state.segments.length ? state.segments[0].key : null;
                    } else {
                        item.deleted = !item.deleted;
                    }
                    renderAll();
                });
                card.appendChild(details);
                card.appendChild(offset);
                card.appendChild(enforceStatus);
                card.appendChild(archivedStatus);
                card.appendChild(remove);
                list.appendChild(card);
            });
            if (list.children.length === 1) {
                var empty = document.createElement("div");
                empty.textContent = state.segments.length ? "No segments match the search." : "No segments yet. Use New to add one.";
                empty.style.cssText = "padding:18px;text-align:center;color:#999;font-size:13px;";
                list.appendChild(empty);
            }
            list.scrollTop = scrollTop;
        }

        function updateDuplicateNotice() {
            var duplicates = sbDuplicateNameList(state.segments);
            if (!duplicates.length) {
                duplicateNotice.style.display = "none";
                duplicateNotice.textContent = "";
                deleteAllButton.textContent = state.segments.length && state.segments.every(function(item) { return !!item.deleted; })
                    ? "Undo Delete All"
                    : "Delete All";
                return;
            }
            duplicateNotice.style.display = "block";
            duplicateNotice.textContent = "Duplicate active segment names: " + duplicates.join(", ") + ". Rename or mark one for removal before confirming.";
        }

        function addConfigField(labelText, value, max, parent) {
            var wrap = document.createElement("label");
            wrap.style.cssText = "display:flex;flex-direction:column;gap:5px;min-width:0;color:#bbb;font-size:12px;";
            var text = document.createElement("span");
            text.textContent = labelText;
            var input = document.createElement("input");
            input.type = "number";
            input.inputMode = "numeric";
            input.min = "0";
            input.max = String(max);
            input.step = "1";
            input.value = String(value);
            input.style.cssText = "box-sizing:border-box;width:100%;padding:8px;border:1px solid #444;border-radius:4px;background:#222;color:#fff;font-size:13px;";
            wrap.appendChild(text);
            wrap.appendChild(input);
            parent.appendChild(wrap);
            return input;
        }

        function saveConfig(showError) {
            var item = currentItem();
            if (!item || item.deleted || !configInputs) return true;
            var name = configInputs.name.value.trim();
            if (!name || name.length > 200) {
                if (showError) sbShowMessage("Check configuration", "Enter a segment name of 1 to 200 characters.");
                return false;
            }
            var keys = ["days", "hours", "minutes", "seconds"];
            var limits = SB_OFFSET_LIMITS;
            var offset = {};
            for (var i = 0; i < keys.length; i++) {
                var key = keys[i];
                var raw = configInputs.offset[key].value.trim();
                var value = Number(raw);
                if (!raw || !Number.isInteger(value) || value < 0 || value > limits[key]) {
                    if (showError) sbShowMessage("Check configuration", key.charAt(0).toUpperCase() + key.slice(1) + " must be a whole number from 0 to " + limits[key] + ".");
                    return false;
                }
                offset[key] = value;
            }
            item.name = name;
            item.enforce = configInputs.enforce.checked;
            item.offset = offset;
            return true;
        }

        function renderConfig() {
            configBody.innerHTML = "";
            var item = currentItem();
            if (!item) {
                var blank = document.createElement("div");
                blank.textContent = "Select a segment to configure it.";
                blank.style.cssText = "color:#999;font-size:13px;padding:8px;";
                configBody.appendChild(blank);
                return;
            }
            configHeader.textContent = item.existing
                ? (item.deleted ? "Existing Segment - Marked for Removal" : "Existing Segment")
                : (item.deleted ? "New Segment - Marked for Removal" : "New Segment");
            if (item.deleted) {
                var deletedInfo = document.createElement("div");
                deletedInfo.textContent = item.existing
                    ? "This segment is marked for removal. Use its X button to undo the selection."
                    : "This new segment will not be created. Use Delete All to restore marked segments, or X to remove it from the list.";
                deletedInfo.style.cssText = "padding:12px;border:1px solid #744a98;border-radius:5px;background:#261b30;color:#d6a7ff;font-size:13px;line-height:1.5;";
                configBody.appendChild(deletedInfo);
                configInputs = null;
                return;
            }
            configInputs = { name: null, enforce: null, offset: {} };
            var nameLabel = document.createElement("label");
            nameLabel.textContent = "Segment name";
            nameLabel.style.cssText = "display:flex;flex-direction:column;gap:6px;color:#bbb;font-size:12px;margin-bottom:16px;";
            var nameInput = document.createElement("input");
            nameInput.type = "text";
            nameInput.maxLength = 200;
            nameInput.value = item.name;
            nameInput.style.cssText = "box-sizing:border-box;width:100%;padding:9px;border:1px solid #444;border-radius:4px;background:#222;color:#fff;font-size:13px;";
            nameInput.addEventListener("input", function() {
                item.name = nameInput.value;
                updateDuplicateNotice();
            });
            nameLabel.appendChild(nameInput);
            configBody.appendChild(nameLabel);
            configInputs.name = nameInput;

            var enforceLabel = document.createElement("label");
            enforceLabel.style.cssText = "display:flex;align-items:center;gap:9px;margin:0 0 18px;color:#ddd;font-size:13px;cursor:pointer;";
            var enforceInput = document.createElement("input");
            enforceInput.type = "checkbox";
            enforceInput.checked = !!item.enforce;
            enforceInput.style.cssText = "width:16px;height:16px;accent-color:#2eaa78;";
            var enforceText = document.createElement("span");
            enforceText.textContent = "Enforce Data Collection Order";
            enforceLabel.appendChild(enforceInput);
            enforceLabel.appendChild(enforceText);
            configBody.appendChild(enforceLabel);
            configInputs.enforce = enforceInput;

            var offsetTitle = document.createElement("div");
            offsetTitle.textContent = "Offset from the first segment";
            offsetTitle.style.cssText = "color:#ddd;font-size:13px;font-weight:700;margin-bottom:9px;";
            configBody.appendChild(offsetTitle);
            var offsetGrid = document.createElement("div");
            offsetGrid.style.cssText = "display:grid;grid-template-columns:repeat(2,minmax(90px,1fr));gap:10px;max-width:430px;";
            configInputs.offset.days = addConfigField("Days (0-999)", item.offset.days, SB_OFFSET_LIMITS.days, offsetGrid);
            configInputs.offset.hours = addConfigField("Hours (0-99)", item.offset.hours, SB_OFFSET_LIMITS.hours, offsetGrid);
            configInputs.offset.minutes = addConfigField("Minutes (0-99)", item.offset.minutes, SB_OFFSET_LIMITS.minutes, offsetGrid);
            configInputs.offset.seconds = addConfigField("Seconds (0-99)", item.offset.seconds, SB_OFFSET_LIMITS.seconds, offsetGrid);
            configBody.appendChild(offsetGrid);

            var actionRow = document.createElement("div");
            actionRow.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:20px;";
            var saveButton = sbButton("Save", "#168a72", function() {
                if (!saveConfig(true)) return;
                renderAll();
            });
            var status = document.createElement("div");
            status.textContent = item.archived ? "Archived segment" : (item.existing ? "Existing segment" : "New segment");
            status.style.cssText = "color:#999;font-size:12px;";
            actionRow.appendChild(saveButton);
            actionRow.appendChild(status);
            configBody.appendChild(actionRow);
        }

        function renderAll() {
            renderList();
            renderConfig();
        }

        var configInputs = null;
        renderAll();
    }

    function sbValidate(segments) {
        var offsets = Object.create(null);
        for (var i = 0; i < segments.length; i++) {
            var item = segments[i];
            if (item.deleted) continue;
            var offset = item.offset;
            var key = sbOffsetKey(offset);
            if (offsets[key]) {
                return "Two active segments have the same offset (" + sbOffsetLabel(offset) + "). Change one offset or mark one of those segments for removal.";
            }
            offsets[key] = true;
            if (!item.name || !item.name.trim() || item.name.length > 200) {
                return "Every segment needs a name of 1 to 200 characters.";
            }
            if (!Number.isInteger(offset.days) || offset.days < 0 || offset.days > SB_OFFSET_LIMITS.days ||
                !Number.isInteger(offset.hours) || offset.hours < 0 || offset.hours > SB_OFFSET_LIMITS.hours ||
                !Number.isInteger(offset.minutes) || offset.minutes < 0 || offset.minutes > SB_OFFSET_LIMITS.minutes ||
                !Number.isInteger(offset.seconds) || offset.seconds < 0 || offset.seconds > SB_OFFSET_LIMITS.seconds) {
                return "Offsets must use whole numbers within the allowed ranges.";
            }
        }
        var duplicateNames = sbDuplicateNameList(segments);
        if (duplicateNames.length) {
            return "Segment names must be unique. Resolve duplicates: " + duplicateNames.join(", ") + ".";
        }
        return "";
    }

    function sbFindSaveButton(root) {
        if (root) {
            var action = root.querySelector("#actionButton");
            if (action && sbVisible(action) && !action.disabled) return action;
        }
        var buttons = document.querySelectorAll("#actionButton, button, input[type='submit']");
        for (var i = 0; i < buttons.length; i++) {
            var label = sbNormalize(buttons[i].textContent || buttons[i].value);
            if ((buttons[i].id === "actionButton" || label === "save" || label === "update") && sbVisible(buttons[i]) && !buttons[i].disabled) return buttons[i];
        }
        return null;
    }

    function sbSaveTimeoutError() {
        var error = new Error("ClinSpark save did not finish within 2.5 minutes.");
        error.code = "SB_SAVE_TIMEOUT";
        return error;
    }

    async function sbSaveModal(root) {
        var save = sbFindSaveButton(root);
        if (!save) throw new Error("The modal Save button was not found.");
        save.click();
        var end = SB_ACTIVE_TASK_DEADLINE || (Date.now() + SB_SAVE_WAIT);
        while (Date.now() < end) {
            if (!root.isConnected || !sbVisible(root)) return;
            var error = root.querySelector(".alert-danger, .has-error .help-block");
            if (error && sbVisible(error) && sbText(error)) throw new Error(sbText(error));
            await sbSleep(300);
        }
        throw sbSaveTimeoutError();
    }

    async function sbCancelModal(root) {
        if (!root) return false;
        var cancel = root.querySelector(".modal-footer [data-dismiss='modal']") ||
            root.querySelector("[data-dismiss='modal']");
        if (!cancel || cancel.disabled) return false;
        cancel.click();
        var end = Date.now() + 5000;
        while (Date.now() < end) {
            if (!root.isConnected || !sbVisible(root)) return true;
            await sbSleep(100);
        }
        return !root.isConnected || !sbVisible(root);
    }

    function sbRowById(id) {
        var anchors = document.querySelectorAll('a[href*="/segment/' + String(id) + '"], a[onclick*="/segment/' + String(id) + '"]');
        for (var i = 0; i < anchors.length; i++) {
            var row = anchors[i].closest("tr");
            if (row) return row;
        }
        return null;
    }

    function sbRowAction(row) {
        if (!row) throw new Error("The segment row could not be found.");
        var toggle = row.querySelector("button.dropdown-toggle, a.dropdown-toggle");
        if (toggle) toggle.click();
    }

    function sbGetRowActionLink(row, actionName) {
        var links = row.querySelectorAll("a");
        for (var i = 0; i < links.length; i++) {
            var label = sbNormalize(sbText(links[i]));
            var parent = links[i].closest("li");
            var disabled = !!(parent && parent.classList.contains("disabled")) ||
                links[i].getAttribute("href") === "javascript:void(0)" ||
                links[i].getAttribute("aria-disabled") === "true";
            if (label === actionName && !disabled) return links[i];
        }
        return null;
    }

    async function sbProcessDelete(item) {
        var row = sbRowById(item.id);
        if (!row) throw new Error("The segment was not found in the table.");
        sbRowAction(row);
        await sbSleep(100);
        var deleteLink = sbGetRowActionLink(row, "delete");
        if (deleteLink) {
            deleteLink.click();
            var confirmButton = await sbWaitFor(function() {
                var buttons = document.querySelectorAll('button[data-bb-handler="confirm"]');
                for (var i = 0; i < buttons.length; i++) if (sbVisible(buttons[i])) return buttons[i];
                return null;
            }, "the delete confirmation");
            confirmButton.click();
            return;
        }
        var archiveLink = sbGetRowActionLink(row, "archive");
        if (!archiveLink) throw new Error("Delete is unavailable and there is no Archive action for this segment.");
        archiveLink.click();
        var reasonInput = await sbWaitFor(function() {
            var input = document.querySelector("#ajaxModal #reasonForChange, .modal #reasonForChange, #reasonForChange");
            return input && sbVisible(input) ? input : null;
        }, "the archive form");
        sbSetValue(reasonInput, "Archiving segment");
        var archiveModal = reasonInput.closest(".modal") || reasonInput.closest("#ajaxModal") || reasonInput.parentElement;
        await sbSaveModal(archiveModal);
    }

    async function sbProcessEdit(item) {
        var row = sbRowById(item.id);
        if (!row) throw new Error("The segment was not found in the table.");
        sbRowAction(row);
        await sbSleep(100);
        var editLink = row.querySelector('a[href*="/activityplans/update/segment/' + String(item.id) + '"]');
        if (!editLink) throw new Error("The Edit action is not available for this segment.");
        editLink.click();
        var nameInput = await sbWaitFor(function() {
            var input = document.querySelector("#ajaxModal #name, .modal #name, #name");
            return input && sbVisible(input) ? input : null;
        }, "the segment edit form");
        var modal = nameInput.closest(".modal") || nameInput.closest("#ajaxModal") || nameInput.form || nameInput.parentElement;
        var enforce = modal.querySelector("#enforceDataCollectionOrder");
        if (!enforce) throw new Error("The enforce-order field was not found.");
        var offsetChanged = !item.original || !item.original.offset ||
            !sbSameOffset(item.offset, item.original.offset);
        var offsetFields = ["days", "hours", "minutes", "seconds"];
        var offsetInputs = [];
        if (offsetChanged) {
            for (var i = 0; i < offsetFields.length; i++) {
                var field = offsetFields[i];
                var input = modal.querySelector('[name="offset.' + field + '"]');
                if (!input) {
                    var modalClosed = await sbCancelModal(modal);
                    throw new Error("Offset controls are not available in the Update Segment modal, so the offset change was not saved." +
                        (modalClosed ? "" : " Close the edit modal before continuing."));
                }
                offsetInputs.push(input);
            }
        }
        sbSetValue(nameInput, item.name);
        sbSetChecked(enforce, item.enforce);
        if (offsetChanged) {
            for (var oi = 0; oi < offsetFields.length; oi++) {
                var offsetField = offsetFields[oi];
                if (offsetInputs[oi].type === "number") offsetInputs[oi].max = String(SB_OFFSET_LIMITS[offsetField]);
                sbSetValue(offsetInputs[oi], item.offset[offsetField]);
            }
        }
        var reason = modal.querySelector("#reasonForChange");
        if (reason) sbSetValue(reason, "Updating segment");
        await sbSaveModal(modal);
    }

    async function sbProcessCreate(item) {
        var addButton = document.getElementById("addSegmentButton");
        if (!addButton || addButton.disabled || addButton.hasAttribute("disabled")) {
            throw new Error("The Add button is unavailable. The activity plan may be locked.");
        }
        addButton.click();
        var nameInput = await sbWaitFor(function() {
            var input = document.querySelector("#ajaxModal #name, .modal #name, #name");
            return input && sbVisible(input) ? input : null;
        }, "the new segment form");
        var modal = nameInput.closest(".modal") || nameInput.closest("#ajaxModal") || nameInput.form || nameInput.parentElement;
        var enforce = modal.querySelector("#enforceDataCollectionOrder");
        if (!enforce) throw new Error("The enforce-order field was not found.");
        sbSetValue(nameInput, item.name);
        sbSetChecked(enforce, item.enforce);
        var fields = ["days", "hours", "minutes", "seconds"];
        for (var i = 0; i < fields.length; i++) {
            var input = modal.querySelector('[name="offset.' + fields[i] + '"]');
            if (!input) throw new Error("The " + fields[i] + " offset field was not found.");
            if (input.type === "number") input.max = String(SB_OFFSET_LIMITS[fields[i]]);
            sbSetValue(input, item.offset[fields[i]]);
        }
        await sbSaveModal(modal);
    }

    function sbSaveRun(run) {
        try { sessionStorage.setItem(SB_RUN_KEY, JSON.stringify(run)); } catch (e) {}
    }

    function sbLoadRun() {
        try {
            var raw = sessionStorage.getItem(SB_RUN_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function sbCreateTasks(segments) {
        var tasks = [];
        // Remove old names first, then rename existing segments before creating new ones.
        segments.forEach(function(item) {
            if (item.existing && item.deleted && !item.archived) tasks.push({ type: "delete", item: item, status: "Pending", error: "", automaticRetries: 0 });
        });
        segments.forEach(function(item) {
            if (item.existing && !item.deleted && sbIsEdited(item)) tasks.push({ type: "edit", item: item, status: "Pending", error: "", automaticRetries: 0 });
        });
        segments.forEach(function(item) {
            if (!item.existing && !item.deleted) tasks.push({ type: "create", item: item, status: "Pending", error: "", automaticRetries: 0 });
        });
        return tasks;
    }

    function sbTaskLabel(task) {
        var action = task.type === "delete" ? "Remove" : (task.type === "edit" ? "Update" : "Create");
        return action + ": " + (task.item.name || "(Unnamed segment)");
    }

    function sbCreatePrerequisiteError(task, tasks) {
        if (task.type !== "create") return "";
        var requestedName = sbNameKey(task.item.name);
        for (var i = 0; i < tasks.length; i++) {
            var prerequisite = tasks[i];
            var releasedName = "";
            if (prerequisite.type === "delete") {
                releasedName = sbNameKey(prerequisite.item.name);
            } else if (prerequisite.type === "edit" && prerequisite.item.original) {
                releasedName = sbNameKey(prerequisite.item.original.name);
            }
            if (releasedName === requestedName && prerequisite.status !== "Completed") {
                return "Not attempted because the existing segment name has not been released by its preceding removal or update.";
            }
        }
        return "";
    }

    function sbReadProgressPosition() {
        try {
            var position = JSON.parse(localStorage.getItem(SB_PROGRESS_POSITION_KEY) || "null");
            if (position && Number.isFinite(position.left) && Number.isFinite(position.top)) return position;
        } catch (e) {}
        return null;
    }

    function sbSaveProgressPosition(panel) {
        try {
            var rect = panel.getBoundingClientRect();
            localStorage.setItem(SB_PROGRESS_POSITION_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
        } catch (e) {}
    }

    function sbStartFreshFromRun(run, progressPanel) {
        var savedRun = sbLoadRun();
        var runIsFinished = run && Array.isArray(run.tasks) &&
            !SB_RUN_ACTIVE && Number(run.currentIndex) >= run.tasks.length &&
            run.tasks.some(function(task) { return task.status === "Failed"; });
        var savedRunMatches = !savedRun || !!(run && Array.isArray(savedRun.tasks) &&
            savedRun.startedAt === run.startedAt &&
            Number(savedRun.currentIndex) === Number(run.currentIndex) &&
            savedRun.tasks.length === run.tasks.length &&
            Number(savedRun.currentIndex) >= savedRun.tasks.length &&
            savedRun.tasks.some(function(task) { return task.status === "Failed"; }));
        if (!runIsFinished || !savedRunMatches) {
            sbShowMessage("Segment Builder", "This failed run is still active or has changed. Wait for it to finish, then try again.");
            return;
        }
        try {
            sessionStorage.removeItem(SB_RUN_KEY);
            if (sessionStorage.getItem(SB_RUN_KEY) !== null) {
                throw new Error("The saved run could not be cleared.");
            }
        } catch (error) {
            sbShowMessage("Segment Builder", "Could not clear the saved failed run. No new run was started.");
            return;
        }
        var editor = document.getElementById(SB_PANEL_ID);
        if (editor) editor.remove();
        if (progressPanel && progressPanel.parentNode) progressPanel.remove();
        SB_ACTIVE_TASK_DEADLINE = 0;
        sbStart();
    }

    function sbShowProgress(run) {
        var old = document.getElementById(SB_PROGRESS_ID);
        if (old) old.remove();
        var panel = document.createElement("div");
        panel.id = SB_PROGRESS_ID;
        panel.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:999999;width:min(440px,calc(100vw - 32px));max-height:48vh;display:flex;flex-direction:column;overflow:hidden;background:#171717;color:#eee;border:1px solid #444;border-radius:8px;box-shadow:0 10px 36px rgba(0,0,0,.55);font:12px system-ui,-apple-system,Segoe UI,sans-serif;";
        var heading = document.createElement("div");
        heading.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 9px 7px 12px;background:#222;border-bottom:1px solid #333;font-weight:700;cursor:move;touch-action:none;user-select:none;";
        var headingText = document.createElement("span");
        headingText.textContent = "Segment Builder - Progress";
        var closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.textContent = "X";
        closeButton.title = "Hide status panel; the saved run remains";
        closeButton.setAttribute("aria-label", "Close status panel");
        closeButton.style.cssText = "flex:0 0 auto;width:24px;height:24px;padding:0;border:1px solid #555;border-radius:4px;background:#333;color:#eee;font-size:12px;font-weight:700;cursor:pointer;";
        closeButton.addEventListener("click", function(event) {
            event.stopPropagation();
            panel.remove();
        });
        heading.appendChild(headingText);
        heading.appendChild(closeButton);
        var summary = document.createElement("div");
        summary.style.cssText = "display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:8px;border-bottom:1px solid #333;text-align:center;color:#ddd;font-size:11px;";
        var list = document.createElement("div");
        list.style.cssText = "min-height:70px;overflow:auto;padding:7px;";
        var footer = document.createElement("div");
        footer.style.cssText = "display:none;justify-content:flex-end;gap:8px;padding:8px;border-top:1px solid #333;background:#1d1d1d;";
        var retryButton = sbButton("Retry Failed Save", "#a85722", function() {
            if (!SB_RUN_ACTIVE) {
                sbRetryFailed(run, progressHandle).catch(function(error) {
                    sbShowMessage("Segment Builder", error.message || String(error));
                });
            }
        });
        retryButton.style.cssText += "min-height:32px;";
        var startFreshButton = sbButton("Start Fresh", "#385b6a", function() {
            sbStartFreshFromRun(run, panel);
        });
        startFreshButton.style.cssText += "min-height:32px;";
        startFreshButton.title = "Clear this run's local status and start a new selection; no server changes are undone.";
        footer.appendChild(retryButton);
        footer.appendChild(startFreshButton);
        panel.appendChild(heading);
        panel.appendChild(summary);
        panel.appendChild(list);
        panel.appendChild(footer);
        document.body.appendChild(panel);

        var savedPosition = sbReadProgressPosition();
        if (savedPosition) {
            panel.style.left = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, savedPosition.left)) + "px";
            panel.style.top = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, savedPosition.top)) + "px";
            panel.style.right = "auto";
            panel.style.bottom = "auto";
        }

        heading.addEventListener("pointerdown", function(event) {
            if (event.target === closeButton || closeButton.contains(event.target) || event.button !== 0) return;
            event.preventDefault();
            var rect = panel.getBoundingClientRect();
            var startX = event.clientX;
            var startY = event.clientY;
            var startLeft = rect.left;
            var startTop = rect.top;
            panel.style.left = startLeft + "px";
            panel.style.top = startTop + "px";
            panel.style.right = "auto";
            panel.style.bottom = "auto";
            if (heading.setPointerCapture) heading.setPointerCapture(event.pointerId);
            function move(moveEvent) {
                var maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
                var maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
                panel.style.left = Math.max(0, Math.min(maxLeft, startLeft + moveEvent.clientX - startX)) + "px";
                panel.style.top = Math.max(0, Math.min(maxTop, startTop + moveEvent.clientY - startY)) + "px";
            }
            function stop() {
                heading.removeEventListener("pointermove", move);
                heading.removeEventListener("pointerup", stop);
                heading.removeEventListener("pointercancel", stop);
                sbSaveProgressPosition(panel);
            }
            heading.addEventListener("pointermove", move);
            heading.addEventListener("pointerup", stop);
            heading.addEventListener("pointercancel", stop);
        });

        function update() {
            var scrollTop = list.scrollTop;
            var total = run.tasks.length;
            var completed = 0;
            var failed = 0;
            run.tasks.forEach(function(task) {
                if (task.status === "Completed") completed++;
                if (task.status === "Failed") failed++;
            });
            var finishedWithFailures = failed > 0 && !SB_RUN_ACTIVE && Number(run.currentIndex) >= total;
            footer.style.display = finishedWithFailures ? "flex" : "none";
            retryButton.disabled = !finishedWithFailures;
            startFreshButton.disabled = !finishedWithFailures;
            retryButton.textContent = "Retry Failed Save" + (failed > 1 ? " (" + failed + ")" : "");
            var elapsed = Math.max(0, Math.floor(((run.finishedAt || Date.now()) - run.startedAt) / 1000));
            var duration = Math.floor(elapsed / 60) + "m " + (elapsed % 60) + "s";
            summary.innerHTML = "";
            [
                ["Total", total],
                ["Completed", completed],
                ["Failed", failed],
                ["Time", duration]
            ].forEach(function(pair) {
                var cell = document.createElement("div");
                var label = document.createElement("div");
                label.textContent = pair[0];
                label.style.cssText = "color:#999;margin-bottom:3px;";
                var value = document.createElement("strong");
                value.textContent = String(pair[1]);
                cell.appendChild(label);
                cell.appendChild(value);
                summary.appendChild(cell);
            });
            list.innerHTML = "";
            run.tasks.forEach(function(task) {
                var row = document.createElement("div");
                row.style.cssText = "display:flex;align-items:flex-start;gap:8px;padding:7px 5px;border-bottom:1px solid #292929;";
                var status = document.createElement("strong");
                status.textContent = task.status;
                status.style.cssText = "flex:0 0 76px;color:" + (task.status === "Completed" ? "#4ade80" : task.status === "Failed" ? "#ff7777" : "#f0c66e") + ";";
                var labelText = document.createElement("div");
                labelText.style.cssText = "min-width:0;overflow-wrap:anywhere;color:#ddd;";
                labelText.textContent = sbTaskLabel(task) + (task.error ? " - " + task.error : "");
                row.appendChild(status);
                row.appendChild(labelText);
                list.appendChild(row);
            });
            if (!total) {
                var empty = document.createElement("div");
                empty.textContent = "No changes to apply.";
                empty.style.cssText = "padding:12px;color:#aaa;";
                list.appendChild(empty);
            }
            list.scrollTop = scrollTop;
        }
        var progressHandle = { element: panel, update: update };
        update();
        return progressHandle;
    }

    async function sbRunChanges(segments) {
        var tasks = sbCreateTasks(segments);
        var run = {
            startedAt: Date.now(),
            finishedAt: 0,
            currentIndex: 0,
            inFlight: -1,
            initialIds: segments.filter(function(item) { return item.existing; }).map(function(item) { return item.id; }),
            tasks: tasks
        };
        var progress = sbShowProgress(run);
        if (!tasks.length) {
            run.finishedAt = Date.now();
            progress.update();
            return;
        }
        sbSaveRun(run);
        await sbRunQueue(run, progress);
    }

    async function sbRunQueue(run, progress) {
        if (SB_RUN_ACTIVE) return;
        if (!progress) progress = sbShowProgress(run);
        SB_RUN_ACTIVE = true;
        var timer = window.setInterval(progress.update, 1000);
        try {
            if (run.inFlight >= 0 && run.inFlight < run.tasks.length) {
                var inFlightIndex = run.inFlight;
                var inflight = run.tasks[inFlightIndex];
                if (await sbTaskLooksApplied(inflight, run.initialIds || [])) {
                    inflight.status = "Completed";
                    inflight.error = "";
                    run.currentIndex = Math.max(run.currentIndex, inFlightIndex + 1);
                } else {
                    run.currentIndex = Math.min(run.currentIndex, inFlightIndex);
                }
                run.inFlight = -1;
                sbSaveRun(run);
                progress.update();
            }
            while (run.currentIndex < run.tasks.length) {
                var index = run.currentIndex;
                var task = run.tasks[index];
                if (task.status === "Completed") {
                    run.currentIndex = index + 1;
                    continue;
                }
                var prerequisiteError = sbCreatePrerequisiteError(task, run.tasks);
                if (prerequisiteError) {
                    task.status = "Failed";
                    task.error = prerequisiteError;
                    run.currentIndex = index + 1;
                    run.inFlight = -1;
                    sbSaveRun(run);
                    progress.update();
                    continue;
                }
                run.inFlight = index;
                task.status = "Pending";
                task.error = "";
                sbSaveRun(run);
                progress.update();
                SB_ACTIVE_TASK_DEADLINE = Date.now() + SB_SAVE_WAIT;
                var shouldRefresh = false;
                try {
                    await sbWaitForServerIdle();
                    if (!await sbTaskLooksApplied(task, run.initialIds || [])) {
                        if (task.type === "delete") await sbProcessDelete(task.item);
                        else if (task.type === "edit") await sbProcessEdit(task.item);
                        else await sbProcessCreate(task.item);
                        await sbWaitForTaskApplied(task, run.initialIds || []);
                    }
                    task.status = "Completed";
                } catch (error) {
                    if (await sbTaskLooksApplied(task, run.initialIds || [])) {
                        task.status = "Completed";
                        task.error = "";
                    } else if (error && error.code === "SB_SAVE_TIMEOUT" && Number(task.automaticRetries || 0) < 1) {
                        task.automaticRetries = Number(task.automaticRetries || 0) + 1;
                        task.status = "Retrying";
                        task.error = "Save timed out; refreshing before one automatic retry.";
                        run.currentIndex = index;
                        run.inFlight = index;
                        shouldRefresh = true;
                    } else {
                        task.status = "Failed";
                        task.error = String(error && error.message ? error.message : error);
                        run.currentIndex = index + 1;
                        run.inFlight = -1;
                        if (Number(task.automaticRetries || 0) > 0 && !task.refreshedAfterRetryFailure) {
                            task.refreshedAfterRetryFailure = true;
                            shouldRefresh = true;
                        }
                    }
                } finally {
                    SB_ACTIVE_TASK_DEADLINE = 0;
                }
                sbSaveRun(run);
                progress.update();
                if (shouldRefresh) {
                    window.location.reload();
                    return;
                }
                if (task.status === "Completed") {
                    run.currentIndex = index + 1;
                    run.inFlight = -1;
                    sbSaveRun(run);
                }
            }
        } finally {
            window.clearInterval(timer);
            SB_ACTIVE_TASK_DEADLINE = 0;
            SB_RUN_ACTIVE = false;
            progress.update();
        }
        run.finishedAt = Date.now();
        run.inFlight = -1;
        progress.update();
        if (run.tasks.some(function(task) { return task.status === "Failed"; })) {
            sbSaveRun(run);
        } else {
            try { sessionStorage.removeItem(SB_RUN_KEY); } catch (e) {}
        }
        progress.update();
    }

    function sbOnSegmentPage() {
        return SB_HOSTS.indexOf(location.hostname) !== -1 &&
            /^\/secure\/crfdesign\/activityplans\/list\/segment\/\d+\/?$/.test(location.pathname);
    }

    function sbIsServerProcessing() {
        var busyElements = document.querySelectorAll('[aria-busy="true"], .fa-spinner.fa-spin, .spinner, .blockUI, .loading');
        for (var i = 0; i < busyElements.length; i++) {
            if (busyElements[i].closest("#" + SB_PROGRESS_ID) || busyElements[i].closest("#" + SB_PANEL_ID)) continue;
            if (sbVisible(busyElements[i])) return true;
        }
        var dialogs = document.querySelectorAll(".modal, [role='dialog'], #ajaxModal");
        for (var j = 0; j < dialogs.length; j++) {
            if (!sbVisible(dialogs[j])) continue;
            if (/processing\s+(?:update|request)|please wait|loading/i.test(sbText(dialogs[j]))) return true;
        }
        return false;
    }

    async function sbWaitForServerIdle() {
        var end = SB_ACTIVE_TASK_DEADLINE || (Date.now() + SB_SAVE_WAIT);
        while (sbIsServerProcessing()) {
            if (Date.now() >= end) throw sbSaveTimeoutError();
            await sbSleep(500);
        }
    }

    async function sbTaskLooksApplied(task, initialIds) {
        if (sbIsServerProcessing()) return false;
        if (task.type === "delete") {
            if (!sbRowById(task.item.id)) return true;
            try {
                var deleteScan = sbScanSegments();
                for (var di = 0; di < deleteScan.segments.length; di++) {
                    if (deleteScan.segments[di].id === task.item.id && deleteScan.segments[di].archived) return true;
                }
            } catch (e) {}
            return false;
        }
        var scan;
        try { scan = sbScanSegments(); } catch (e) { return false; }
        if (task.type === "edit") {
            for (var i = 0; i < scan.segments.length; i++) {
                var existing = scan.segments[i];
                if (existing.id === task.item.id) {
                    return existing.name === task.item.name &&
                        existing.enforce === task.item.enforce &&
                        sbSameOffset(existing.offset, task.item.offset);
                }
            }
            return false;
        }
        for (var j = 0; j < scan.segments.length; j++) {
            var created = scan.segments[j];
            if (initialIds.indexOf(created.id) === -1 &&
                created.name === task.item.name &&
                created.enforce === task.item.enforce &&
                sbSameOffset(created.offset, task.item.offset)) return true;
        }
        return false;
    }

    async function sbWaitForTaskApplied(task, initialIds) {
        var end = SB_ACTIVE_TASK_DEADLINE || (Date.now() + SB_SAVE_WAIT);
        while (Date.now() < end) {
            if (await sbTaskLooksApplied(task, initialIds)) return;
            await sbSleep(500);
        }
        throw sbSaveTimeoutError();
    }

    async function sbRetryFailed(run, progress) {
        if (SB_RUN_ACTIVE || !run || !Array.isArray(run.tasks)) return;
        var firstRetryIndex = -1;
        run.tasks.forEach(function(task, index) {
            if (task.status === "Completed") return;
            if (task.status === "Failed" || task.status === "Pending" || task.status === "Retrying") {
                if (firstRetryIndex < 0) firstRetryIndex = index;
                task.status = "Pending";
                task.error = "";
                task.automaticRetries = 0;
                task.refreshedAfterRetryFailure = false;
            }
        });
        if (firstRetryIndex < 0) return;
        run.currentIndex = firstRetryIndex;
        run.inFlight = -1;
        run.finishedAt = 0;
        sbSaveRun(run);
        progress.update();
        await sbRunQueue(run, progress);
    }

    async function sbResumeRun() {
        if (!sbOnSegmentPage()) return;
        var run = sbLoadRun();
        if (!run || !Array.isArray(run.tasks)) return;
        if (run.currentIndex >= run.tasks.length) {
            if (run.tasks.some(function(task) { return task.status === "Failed"; })) {
                sbShowProgress(run);
            } else {
                try { sessionStorage.removeItem(SB_RUN_KEY); } catch (e) {}
            }
            return;
        }
        await sbWaitFor(function() {
            return document.getElementById("addSegmentButton") && document.querySelector("table tbody");
        }, "the Segment table");
        await sbSleep(900);
        var progress = sbShowProgress(run);
        await sbRunQueue(run, progress);
    }

    function sbStart() {
        if (!sbOnSegmentPage()) {
            sbShowMessage("Segment Builder", "Open a segment page before using Segment Builder.");
            return;
        }
        if (document.getElementById(SB_PANEL_ID)) return;
        var pendingRun = sbLoadRun();
        if (pendingRun && Array.isArray(pendingRun.tasks)) {
            if (SB_RUN_ACTIVE || pendingRun.currentIndex < pendingRun.tasks.length) {
                sbShowMessage("Segment Builder", "A segment update is already in progress in this tab.");
                return;
            }
            if (pendingRun.tasks.some(function(task) { return task.status === "Failed"; })) {
                sbShowProgress(pendingRun);
                return;
            }
            try { sessionStorage.removeItem(SB_RUN_KEY); } catch (e) {}
        }
        var addButton = document.getElementById("addSegmentButton");
        if (!addButton) {
            sbShowMessage("Segment Builder", "Could not find the Add button on this page.");
            return;
        }
        if (addButton.disabled || addButton.hasAttribute("disabled")) {
            sbShowMessage("Segment Builder", "Activity plan is locked");
            return;
        }
        var scan;
        try {
            scan = sbScanSegments();
        } catch (error) {
            sbShowMessage("Segment Builder", error.message || String(error));
            return;
        }
        sbBuildEditor(scan.segments);
    }

    window.SegmentBuilder = { run: sbStart };
    window.setTimeout(function() { sbResumeRun().catch(function(error) {
        sbShowMessage("Segment Builder", String(error && error.message ? error.message : error));
    }); }, 700);
})();
