# ClinSpark Extension

ClinSpark Extension packages the production, Test, CRC fallback, and validation automators into one Chrome Manifest V3 extension. Test Automator remains the primary test-site script; CRC loads after it and stays inactive while Test is active.

## Included Automators

| Automator | Runs on |
| --- | --- |
| ClinSpark Automator | `https://cenexel.clinspark.com/*` |
| ClinSpark Test Automator | `https://cenexeltest.clinspark.com/*` (primary) |
| ClinSpark CRC Automator | `https://cenexeltest.clinspark.com/*` |
| ClinSpark Val Automator | `https://cenexel-val.clinspark.com/*` |

## Major Features

### CRF Design and Library

- **PLAP Builder**: Full-screen procedure log activity plan builder with drag-and-drop rows, existing-form editing, clearer Existing visibility filtering, auto-population, reference activity support, time offsets including Reference Activity-based Timepoint Offset inference for randomization plans (with Time Relative to Segment normalized by subtracting that offset), safe preservation of untouched blank Pre/Post-Window fields, example-time recalculation, Apply Time Calculation with Tab/Shift+Tab cycling through visible inline HH:MM fields, segment-scoped Paste SE/Undo SE for copied Study Events list items, retries for failed existing-form updates with a Continue option, modal-detection retries, and retry controls for failed and pending adds that preserve completed items.
- **Copy Mapping**: Source, staged-copy, and configuration panes resize smoothly with bounded drag movement, and validated widths persist between uses.
- **Import Mapping**: Export eligibility mappings as versioned JSON, paste and validate mappings from another session, review duplicate warnings, remove staged items or only the detected duplicates, and import with per-item retry/skip/stop controls. Check Item matching prefers unique exact item-code matches—including INC/EXC identifiers—over fuzzy name scores.
- Import Mapping also supports new studies with no existing eligibility rows; the source panel explains that JSON can be pasted from another study.
- Import Mapping shows scan progress immediately and continues promptly when the current study has no source rows.
- **Theme support**: Import Mapping's JSON editor maintains readable contrast against ClinSpark's global form styles and uses translucent surfaces in Glassmorphism mode.
- **Segment Builder**: Full-screen, resizable segment editor for production and Test segment pages. It supports offset limits of 0-999 days and 0-99 hours/minutes/seconds, unique-name validation, bulk removal, inline offsets on new-segment lines, name-only edits when an existing segment has no offset controls, resumable progress, retrying failed saves, and a draggable progress panel with a Start Fresh action after a failed run.
- **Code List Formatter**: Converts pasted newline-separated values into `value=value` rows and copies the formatted result.
- **Import From Library**: Side-by-side import tool with cached library scans, duplicate import copies for the same source form, per-copy form names, item group/item renames, item inclusion settings, lock-on-save, confirmation warnings, progress tracking, and cancel/resume cleanup. Save processing waits for ClinSpark's loading indicator; after three minutes without confirmation, the item is marked To be Reviewed and the page refreshes to resume at the next form.
- **Form Preview**: Study Library preview tool that renders selected unlocked library forms in a read-only collection-style modal so builders can inspect layout, item groups, prompts, data types, decoded codelist values, formats, role restrictions, file-upload controls, and help text before locking or mapping.
- **Activity Plan Removal**: Scheduled activity removal workflow with filtered Select All, archive indicators, disabled selection for already archived rows, delete fallback to archive, and reason-for-change automation.
- **Archive/Update Forms**: Batch archive and rename support for study library forms.
- **Edit Forms**: Production-only batch form editor for form name, description, usage flags, barcode verification, ICF requirement, lock state, and form usage. Form rows show red Lock/green Unlock indicators; double-clicking one stages that form's Locked? checkbox and selects its changes. Multiple lock changes can be staged and applied together with Confirm. Includes full-screen mode, resizable panels, reset controls, and safe edit/lock sequencing.
- **Import I/E and Clear Mapping**: Maps inclusion/exclusion items to activity plan forms/items, shows expected eligibility defaults, and supports selective mapping cleanup.
- **INC/EXC Cleaner**: Select a text-based PDF or Word `.docx` protocol through a responsive, high-contrast charcoal file picker with selected-file feedback and accessible status messages. Extract inclusion and exclusion criteria in document order, filter repeated PDF headers/footers, retain population labels and source IDs, and give nested lettered items inherited IDs (for example, `MC3a` or `MC5ga`). Copy either complete section with `INC #...:` or `EXC #...:` labels. Files are read locally and are not uploaded or logged. Image-only scanned PDFs are reported as unreadable because OCR is not included.
- **Set Visibility Condition**: Auto-populates and saves visibility conditions with refresh handling and animated loading states.
- **Copy Activity Forms**, **Search Methods**, **Item Method Forms**, **Parse Study Event**, **Parse Forms**, **Edit Study Events List**, and **Edit Item Reference** support common builder review and maintenance tasks.

### Study Setup, Subjects, and Testing

The CRC Automator is intended as a fallback for the Test study page at `https://cenexeltest.clinspark.com/secure/administration/studies/show`. It retains Pull Barcode, Pull Lab Barcode, Form Preview, Add New Subject, Pull ICF Barcode, and Run Form, along with Clear Logs and Hide Logs. Across all automators, Pull Lab Barcode fills a blank Audit field on the same item with `Data clarification` after the barcode is verified, preserves any existing Audit value, and locates the item-specific `*_auditRecord` control even when it is rendered in a separate `collectMeta` table. Logs start hidden unless the user has explicitly saved them as visible. It keeps the docked panel, settings, and Help Guide. Its multi-page URL match supports workflows that navigate away from the study page. Test loads first and takes precedence. For a CRC-only build, leave the CRC entry in the manifest and remove the Test entry.

Test and validation automators include setup and data collection helpers such as Run Study Setup, Add New Subject, Run ICF Consent, Run Form, Collect All, barcode tools, mapping utilities, and library builders.

### Data Collection and Navigation

The automators include barcode helpers, form/event navigation, adverse event navigation where available, DTS report download, Print Barcodes, Auto-Resaver, cohort eligibility checks, and subject eligibility checks.

### Panel Controls

The production, Test, and CRC panels retain the docked-panel controls. CRC exposes only its requested tools, with logs, settings, and Help Guide. Test takes precedence when both test-site scripts are configured.

## Local Installation

1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project folder.
5. Visit one of the supported ClinSpark environments. The matching automator content script will run at `document_idle`.

## Publishing Updates

Chrome Web Store users receive extension updates automatically after a new package is approved and published, as long as:

1. The extension is uploaded to the same Chrome Web Store listing.
2. The `version` in `manifest.json` is increased before upload.
3. The extension is distributed through Chrome Web Store, not only by manually loading an unpacked folder.

When a userscript changes, update the corresponding `.js` file, bump `manifest.json`, package the extension, and upload the new ZIP to the existing Chrome Web Store item.

## Files

- `manifest.json`: Chrome extension manifest.
- `ClinSpark Automator.js`: Production ClinSpark content script.
- `ClinSpark Test Automator.js`: Primary Test-site content script.
- `ClinSpark CRC Automator.js`: Restricted Test-site fallback content script.
- `ClinSpark Segment Builder.js`: Shared production and Test segment editor workflow.
- `ClinSpark Val Automator.js`: Validation ClinSpark content script.
- `INC-EXC Cleaner.js`: Shared local document parsing and criteria extraction UI.
- `vendor/pdfjs/`: Bundled PDF.js 5.4.394 runtime, worker, and license.
- `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`: Extension icons.
- `PRIVACY_POLICY.md`: Privacy policy for publication.
- `NOTES.txt`: Chrome Web Store publication notes and permission justifications.
- `FEATURE_IDEAS.md`: Future automation ideas for eSource builders.

## Permissions

The extension requests access only to these ClinSpark hosts:

- `https://cenexel.clinspark.com/*`
- `https://cenexeltest.clinspark.com/*`
- `https://cenexel-val.clinspark.com/*`

No broad host patterns are requested.

## Focused Tests

Run the INC/EXC Cleaner parser and automator-registration checks with:

```sh
node --test tests/inc-exc-cleaner.test.js
```
