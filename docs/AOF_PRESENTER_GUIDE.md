# Spockify AOF · private.64 presenter guide

**For a prepared AOF-enabled installation.** The [public OSS release](../README.md#public-status) alone does not provide this preview. Use fictional local data only. Confidential inference retention remains unqualified.

**What you can demonstrate** — A natural-language request becomes a reviewed assignment. Two local Qwen4 roles evaluate a fictional record. The terminal and OpenTest let you inspect the result and its supporting evidence.

## Start here

From the demo desktop, open a terminal and run:

```bash
spockify --tui
```

**Expect** a full-screen interactive prompt. If an old CLI opens or the command is missing, check the installed launcher before continuing. The desktop shortcut is called **Private Spockify — AOF TUI**. The terminal launch was exercised in the rehearsal. A physical click on the shortcut remains untested.

**Enter one line at a time.** These are the documented private.64 rehearsal inputs. Replace only `demo-name` with a fresh project name. Pause at both approvals. The expected responses below describe observable state in plain language. They are not verbatim terminal output.

**For a live audience** — The tested sequence opens OpenTest near the end. To try watching updates during inference, open the console after step 6 and keep it beside the TUI before step 12. Rehearse that variation first. A completed timeline alone shows saved history.

## Follow the conversation

### 1. Enter AOF

```text
/aof
```

**Expect** — The terminal switches to AOF or gives AOF-specific guidance. No assignment has started.

**If something looks wrong** — If the command is unknown, check that the AOF-enabled launcher opened.

### 2. Create a project

```text
create a fictional local engagement for demo-name with subject fictional-service
```

**Expect** — A new fictional local project and proposed scope for `fictional-service`. Use a unique name in place of `demo-name` on every run.

**If something looks wrong** — If an old assignment appears, stop and check the project name.

### 3. Read the policy

```text
review the policy
```

**Expect** — Look for the project path, approved subject, capabilities, provider, data handling, finite budget and expiry. The rehearsal used two model turns.

**If something looks wrong** — If the subject, provider or permitted work differs, stop here. Do not approve.

### 4. Approve the policy

```text
approve the policy
```

**Expect** — The reviewed policy becomes active for this project. No model work is needed yet.

**If something looks wrong** — A refusal can mean the review step is missing or the policy expired. Read the current policy before trying again.

### 5. Propose the question

```text
Analyze whether fictional-service has records-present=true according to the selected fictional record
```

**Expect** — A proposal about one subject and one Boolean claim. It should still await assignment approval.

**If something looks wrong** — If the proposed subject or claim differs, do not approve it.

### 6. Approve the assignment

```text
approve this assignment
```

**Expect** — A selected assignment with an ID. Note that ID for the browser check. The analyst and verifier have not run yet.

**If something looks wrong** — If no ID appears, ask `show my assignments` before creating another one.

### 7. Add evidence

```text
add fictional training evidence
```

**Expect** — A fictional observation for the selected subject and claim. This is the source the workers will use.

**If something looks wrong** — If evidence is missing or belongs to another subject, check the selected assignment before continuing.

### 8. Check progress

```text
What is the progress?
```

**Expect** — The current assignment and outstanding analysis. The initial question should leave the model budget unchanged.

**If something looks wrong** — If a different assignment appears, use the resume steps below.

### 9. Check the workers before starting

```text
Which workers are active?
```

**Expect** — No completed role receipts for a fresh assignment. An idle state is expected here.

**If something looks wrong** — If a turn is already pending, inspect it before starting more work.

### 10. Check inference

```text
Show the provider status
```

**Expect** — Look for the intended local Qwen4 profile and effective context. The reference setup reported 65,536 tokens. Context capacity does not tell you how many tokens this assignment used.

**If something looks wrong** — If the provider is unexpected, stop. A profile name alone cannot establish that the model is responding.

### 11. Check connectors

```text
Which connectors are available?
```

**Expect** — A catalogue of supported interfaces and available capabilities. This question does not run a connector.

**If something looks wrong** — An unavailable connector is a limitation to report. This demonstration uses fictional evidence and needs no live scanner.

### 12. Start the model work

```text
continue analysis
```

**Expect** — The analyst evaluates the selected observation and the verifier checks the claim. Look for activity, then separate role receipts. This is the step that spends model turns.

**If something looks wrong** — Do not close the TUI on the first progress line. If it stalls, check progress and the charged turns before retrying.

### 13. Watch the handoff

```text
Which workers are active?
```

**Expect** — You may see a pending reservation, an active worker or both completed roles if the run was fast. Pending alone does not establish a running process.

**If something looks wrong** — If a role failed or abstained, inspect the outcome. A 2/2 charge alone does not prove success.

### 14. Inspect the record

```text
Review the evidence
```

**Expect** — The selected fictional observation and its reference. Check its subject, field and value.

**If something looks wrong** — If the record is missing or unrelated, pause the presentation and verify the project.

### 15. Ask for the basis

```text
Which evidence supports this conclusion?
```

**Expect** — Look for a link or reference to the selected record supporting the claim. Compare it with the record you just inspected.

**If something looks wrong** — If the answer has no matching evidence, leave the conclusion unverified.

### 16. Export the result

```text
Generate a professional report
```

**Expect** — After both roles finish, look for a local report location. Check for unsigned JSON, Markdown, DOCX and PDF files. Open the PDF and inspect the evidence and uncertainty.

**If something looks wrong** — If files are missing, inspect the export result and destination. Avoid replaying analysis to fix a file problem.

### 17. Open the browser

```text
Open OpenTest console
```

**Expect** — Sign in privately with the token from the project-local file. In OpenTest Operations match the assignment ID, role receipts, events and report status.

**If something looks wrong** — If no window opens, use the local URL and token-file location shown by the TUI. Keep the token out of the URL and off the shared screen.

### 18. Confirm completion

```text
Show progress
```

**Expect** — The reference run had two completed roles, 2/2 turns charged and 26 unique OpenTest events. Check the actual outcome and matching IDs. Event counts may vary.

**If something looks wrong** — If the browser is behind, reopen the same project and compare retained state before submitting more work.

## How to explain the reasoning

A useful way to narrate the run is “We asked whether this fictional record says records are present. The analyst evaluated that claim. The verifier checked it against the same source. Now we can inspect the citation and see exactly how far the evidence takes us.”

That wording is presenter narration. The interface may show short status lines, receipts and references instead of conversational paragraphs. Questions about saved state do not start fresh inference. Unknown requests may be declined. You should not expect a stream of internal model reasoning.

The strongest supported conclusion here concerns the value in the selected record. The two roles share that source. This exercise cannot establish an external service's condition or a validated vulnerability. It does not show a live scan or concurrent workers.

## Resume without starting over

From the same installation, run `spockify --tui` again. Enter the following lines individually, replacing NAME and ID with your saved values.

| Type | Check before continuing |
| --- | --- |
| `/aof` | AOF mode is available. |
| `show my projects` | Your project appears in the list. |
| `open project NAME` | The selected project matches the one from step 2. |
| `show my assignments` | The original assignment ID appears. |
| `select assignment ID` | The selected objective matches step 5. |
| `show progress` | Earlier receipts and charges remain visible. |

If any identifier differs, stop and select the correct project. To demonstrate separation, start a fresh engagement with a distinct name and change the subject consistently in steps 2 and 5. The second rehearsal used `separate-service`. Check that the first assignment does not appear there.

## Before leaving

- Save this page and a fictional report offline. Keep credentials separate.
- Run a fresh assignment after startup on the intended network. Reading a saved report when inference is unavailable only tests recovery.
- If live inference fails, use the resume steps to present a clearly labeled previous run.
- Close the demonstration according to the installed policy instructions.

---

<details>
<summary>Earlier slash-command walkthrough and optional contradiction exercise</summary>

This separate walkthrough assumes a prepared project. Follow the conversation above for private.64.

## 1. Start the terminal interface

From a shell in the prepared project, run `spockify --tui`.

**You should see** an interactive prompt. Check that the selected model and provider match the local demo configuration. The model name alone does not confirm that inference is responding.

**If something looks wrong** — If the shell cannot find the command, an older interface opens, or you see an unexpected remote provider, stop before entering data. Check `command -v spockify` and the installed guide. From a shell, `spockify pentest-eval doctor` provides diagnostics. If it reports `inferenceQualified=false`, keep the demonstration strictly fictional.

## 2. Enter AOF and check the engagement

Type `/aof` in the TUI. Review the project and approve the fresh, bounded fictional engagement using the installed walkthrough. Some builds require preparing the policy outside the TUI. Use `/aof tools` to inspect connector support.

**You should see** AOF controls or setup guidance. Check the allowed subject, expiry and turn budget. For the two-role example, start with two available turns. A connector listing alone says nothing about a live connection.

**If something looks wrong** — An unknown command suggests a different build or mode. An expired, missing or revoked policy needs fresh setup. Never reuse an earlier demonstration's approval.

## 3. Create one assignment

For a project with a single fictional laptop encryption claim, try this in the TUI.

```text
/aof new Determine whether the supplied observations support encryption on the fictional laptop --budget 2
```

**You should see** a new assignment ID and the objective. Save the ID. Replace `ASSIGNMENT_ID` in every command below with that value. Check `/aof status ASSIGNMENT_ID` and `/budget`. A fresh assignment should have no charged model turns yet.

**If something looks wrong** — If there is no ID, check the policy and project before submitting again. If turns are already charged, inspect `/aof show ASSIGNMENT_ID` before proceeding.

## 4. Open OpenTest before analysis

Enter `/aof open`. Sign in privately with the current project's local token. Keep the token and credential window off the shared display.

**You should see** the local browser sign-in page or an existing authenticated session. In **Operations**, find the same assignment ID and objective as in the TUI. The token should never appear in the URL.

**If something looks wrong** — If the browser does not open, use the local workspace address provided by the application, if available. If sign-in fails after a restart, use the current project token. If IDs differ, reopen from the correct project before presenting.

## 5. Check the evidence

Use the installed walkthrough to attach the fictional observations to this assignment. Inspect `/evidence` before starting analysis. For the simplest run, use records about one laptop and one claim.

**You should see** the records you selected, with the expected subject, values and references. Check the source classification. Imported records show what was supplied. They do not prove a live tool ran.

**If something looks wrong** — If there are no records, check the import result and assignment ID. If the application separates distinct claims, review the groups. A proposed group does not mean a worker has processed it.

## 6. Run the analysis and watch both windows

For one complete, unambiguous claim with evidence already attached, enter the following. Replace the final argument with a **new absolute directory** inside your project. Do not paste shell variables into the TUI.

```text
/aof finish ASSIGNMENT_ID ABSOLUTE_NEW_REPORT_DIR
```

**You should see** analyst and verifier activity for a fresh successful run. Check `/agents` and `/activity` when the prompt is available. Look for new events in OpenTest while work is running. On a successful two-turn run, check for both worker receipts and 2/2 charged turns. A fast run may finish before you see intermediate states.

**If something looks wrong** — A progress line such as “verifier started” does not establish completion. Wait for the terminal result. If progress stalls, inspect `/aof show ASSIGNMENT_ID` and the budget. Do not start a second worker while one is pending. A review request or abstention can be correct when the evidence conflicts. If the TUI finishes but the browser stays stale, reopen the same workspace and compare IDs before rerunning anything.

## 7. Check the conclusion and export

Inspect `/findings`, the worker receipts and the output directory from step 6.

**You should see** four unsigned files after a successful export — JSON, Markdown, DOCX and PDF. Open the PDF and compare its evidence references and uncertainty with OpenTest. Zero validated vulnerabilities is a valid result.

**If something looks wrong** — Missing files mean export is incomplete. Check the output path and permissions. If both roles already finished, use the installed re-export procedure with a fresh directory and confirm the charged count stays unchanged. For explicit `/aof export`, use `--synthetic` only for evidence classified as synthetic. Omit it for supplied-file evidence, even when the file contains fictional data.

## 8. Close or resume safely

Reopen the same project and check `/aof show ASSIGNMENT_ID`. After the demonstration, revoke the one-use approval using the installed walkthrough.

**You should see** the same assignment, retained receipts and report contents. After revocation, further work under that approval should be blocked.

**If something looks wrong** — A changed login token after a restart can be normal. Missing evidence, duplicate events or unexplained extra charges need investigation. Preserve the project and use a clearly labeled saved report if the live demo cannot continue.

## Optional second demonstration — conflicting evidence

Prepare a separate fictional project. Record A says a laptop has encryption enabled. Record B says the same laptop has encryption disabled at the same time. Record C names another laptop but omits its encryption status.

> Review the supplied laptop encryption observations. Cite the records behind each conclusion. Identify contradictions and missing information, then explain what evidence would resolve each uncertainty.

**You should see** the conflict between A and B identified or held for review. The second laptop's status remains unknown. The application may ask you to handle the two subjects separately.

**If something looks wrong** — A confident yes or no for either laptop needs additional evidence. Show the unresolved discrepancy and don't present it as verified.

## Before leaving for the venue

- [ ] Save an offline copy of this guide and the installed walkthrough. Try `man spockify-aof` from a shell if installed.
- [ ] Test the local provider after startup on the intended network. A working home session alone does not establish disconnected startup.
- [ ] Confirm the browser and TUI show the same fresh assignment.
- [ ] Keep a fictional PDF available as a clearly labeled fallback.

</details>


---

# Demonstration B — nine-asset defensive evidence review (private.72)

**Status: PARTIAL on the frozen private.72 release.** Two fresh installed runs used 39 fictional records and 14 genuine Qwen4 analyst/verifier turns per run, with 165 unique ordered OpenTest events and four unsigned report formats. Each independently scored **19/20**, not 20/20: the verifier abstained on `asset-grove / egress-restricted=true`. That claim must remain **requires review**. A historical private.71 run scored 20/20, but that is not a private.72 result. Do not present this as completed verification or as an independently proven vulnerability.

## Before the advanced run

Sign in locally to Sparky as `lab`, start `spockify --tui` and enter `/aof`. The 39-record fictional input must already exist in your local owner-only demonstration directory. **Do not copy an internal workstation path from a public guide.** Use the exact installed `ADVANCED_DEMO.md` on Sparky to locate the current file, and replace `LOCAL_EVIDENCE_FILE` below with its verified absolute path. Create a fresh lowercase project name. If the file is absent, skip the live advanced run; present the labeled saved report instead.

| Step | Type in the TUI | What you should see / check |
| --- | --- | --- |
| 1 | `/aof` | AOF mode. No new work yet. |
| 2 | `create a fictional local engagement for new-advanced-30 with assets asset-aurora, asset-bastion, asset-cascade, asset-drift, asset-ember, asset-fjord, asset-grove, asset-harbor, asset-island` | Unapproved local engagement containing exactly nine listed fictional assets. Replace project name for each run. **Do not approve** if the scope differs. |
| 3 | `review the policy` | See scope, provider, allowed operations, expiry and finite budget. Check that the input will remain fictional. |
| 4 | `approve the policy` | Local engagement approval is recorded; no model analysis should start from approval alone. |
| 5 | `Assess the current defensive configuration and compliance evidence for these nine approved fictional assets, distinguish supported claims from contradictions and stale or missing records` | Proposed assignment objective, not yet executing. Check wording and approved assets. |
| 6 | `approve this assignment` | Assignment ID becomes available. Note it for the OpenTest comparison. |
| 7 | `import local evidence from LOCAL_EVIDENCE_FILE` | Import summary corresponding to 39 fictional records. If the source/path fails, stop and check the installed file rather than entering guessed data. |
| 8 | `Coordinate the evidence analysis` | Genuine Qwen worker progress. **Wait for the terminal outcome**, not merely the first progress line. The recorded private.72 runs made 14 turns and retained incomplete verification on one claim. |
| 9 | `Show progress` | Assignment state, charged turns, incomplete/review work. A partial outcome is expected and truthful. |
| 10 | `Which observations contradict one another?` | Grounded answer identifying conflicting evidence, not an invented ranking. Check record references. |
| 11 | `Which assets have insufficient evidence?` | Missing/stale evidence should be distinguished from proof that a control is absent. |
| 12 | `What should we do next?` | Evidence-verification queue, **not a model-authored risk-priority ranking**. |
| 13 | `Which evidence supports this conclusion?` | Specific retained references; check they correspond to the same asset and claim. |
| 14 | `Generate a professional report` | Four unsigned local files: JSON, Markdown, DOCX and PDF. Open PDF; unresolved claims remain labeled for review. |
| 15 | `Open OpenTest console` | Local browser URL and private token-file instructions. In Operations, match assignment ID and see worker/evidence/report events. The reference run retained 165 event IDs; exact counts may vary. Never place the token in the URL or on screen. |

**What to explain to the audience:** “The model is reviewing many independent pieces of fictional configuration evidence. AOF retains the source references, identifies contradictions and keeps unresolved observations visible. Here, the verifier abstained on one claim, and the system did not present that claim as verified.”

**What can look wrong:** A changed project or asset scope, missing file, unapproved policy, no assignment ID, unresolved worker incorrectly marked successful, ungrounded citations, mismatched OpenTest IDs or missing report files. If these occur, **stop the live workflow**, inspect the retained state and switch to Demo A or a clearly labeled saved Demo B report. Do not change the acceptance criteria to conceal the 19/20 result.

# Demonstration C — interruption, continuation and report preservation

**Status:** An all-TUI Ctrl+C recovery scenario was exercised on installed **private.71** and passed its corrected independent read-only oracle **20/20**. The private.72 final handover reports a **10/10 read-only reopening check** on an interrupted assignment without replay; this is **not** a fresh private.72 end-to-end live Ctrl+C rehearsal. Prefer the completed saved example in front of an audience unless you have rehearsed it on the target machine.

**Safe default, no deliberate interruption:**

| Step | Type in the TUI | What you should see / check |
| --- | --- | --- |
| 1 | `spockify --tui` (shell), then `/aof` | AOF mode and current installed provider. |
| 2 | `show my projects` | Project list including the previous recovery example if it was retained. |
| 3 | `open project PROJECT-NAME` | Only the intended local project and engagement; its scope should match. |
| 4 | `show my assignments` | Previously interrupted assignment ID. |
| 5 | `select assignment ASSIGNMENT_ID` | Correct objective and retained receipts. |
| 6 | `Show progress` | Completed analyst retained, interruption charged, verifier status accurate; do not assume any pending worker has stopped. |
| 7 | `Resume this assignment` **only if eligible** | Missing work resumes without replaying completed analyst. If already complete, inspect/export instead of starting model work. |
| 8 | `Generate a professional report` | Four unsigned local formats, retained evidence, no extra model turn if work already completed. |
| 9 | `Open OpenTest console` | Corresponding assignment and ordered worker/recovery events; use current owner-only token privately. |

**Optional advanced live interruption, historically tested on private.71:** Only in a **fresh fictional training project**, review and approve the local policy and use a **three-turn** budget to allow a charged interruption. The historical TUI sequence was:

```text
/aof
Create a fictional local engagement for recover71-example with subject fictional-ledger
Review the policy
Approve the policy
/aof new Assess whether the fictional ledger retained one checksum-matched training record --budget 3
Add fictional training evidence
Coordinate the evidence analysis
```

Only after the TUI visibly reports the analyst completed **and** the verifier reserved, press **Ctrl+C once**. Then reopen the same project/assignment (using the safe-default steps above) and enter:

```text
select assignment ASSIGNMENT_ID
Resume this assignment
Show progress
Generate a professional report
Open OpenTest console
```

**Expected historical private.71 outcome:** three charged turns: completed analyst, interrupted verifier, newly completed verifier; 34 unique ordered OpenTest events, report preserved and repeat export without another model call. The original source reports about 33 seconds for that controlled TUI recovery. If no verifier reservation is visible, **do not press Ctrl+C**. If the old worker is still running or its state is unknown, do not replay it. This does not establish recovery from an arbitrary host crash.

**What to explain to the audience:** “Completed decisions and evidence persist independently of the terminal process. When one eligible model turn is interrupted, AOF accounts for it and can run only the missing review work rather than repeating the accepted analyst.”

**Presenter preference:** Demo A is the reliable current-release live case; Demo B is the richer but intentionally **partial** intelligence case; Demo C is best shown using recorded state unless a fresh private.72 interruption trial has passed. Use fictional material only: current provider cache/retention isolation remains unqualified.
