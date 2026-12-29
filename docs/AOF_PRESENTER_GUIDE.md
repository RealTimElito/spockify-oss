# Spockify AOF · Presenter guide

**Preview workflow for an AOF-enabled installation.** This guide describes a local demonstration with fictional evidence. The [public Spockify release](../README.md#public-status) and the OpenTest pre-alpha alone do not provide this full setup.

## Start the demo

1. On the demonstration machine, open a terminal in the prepared local demo project. Keep the terminal and browser side by side.
2. Run `spockify --tui`. Check the selected local provider. If the launcher opens an unexpected application or provider, stop and check the installation.
3. Enter `/aof`. Check the project and engagement. Use the installed walkthrough to prepare the fictional evidence and approve the bounded session if prompted. Some builds require setup outside the TUI.
4. Enter `/aof open` and sign in privately to the project's OpenTest workspace. Keep the credential window off the shared display. In **Operations**, check that the assignment belongs to the project you opened.
5. Submit the objective below using the assignment input. If OpenTest requires an assignment first, open it as soon as the assignment is created.

## Example assignment

Prepare three fictional observations in the supported evidence format. Record A says a laptop has encryption enabled. Record B says the same laptop has encryption disabled at the same time. Record C names another laptop but omits its encryption status.

> Review the supplied laptop encryption observations. Cite the records behind each conclusion. Identify contradictions and missing information, then explain what evidence would resolve each uncertainty.

Use a fresh project for a repeat demonstration. If the application separates the claims, show the proposed groups and follow the available controls. A proposed group does not mean a worker has processed it.

## What to show on screen

| In the terminal | In OpenTest |
| --- | --- |
| Identify the current assignment and worker status. | Match the assignment and watch for new events while it runs. |
| Inspect the analyst and verifier results. | Follow the references back to the original observations. |
| Check whether any work remains incomplete. | Compare the evidence, uncertainty and report with the worker results. |

**What a good answer looks like.** A and B conflict. C leaves the second laptop's status unknown. Neither laptop has a conclusively established status from these records alone. Ask the audience what additional evidence would settle the disagreement.

For a second run, add a newer, clearly dated fictional observation to a fresh copy. Compare what changed and whether the report preserves the historical disagreement.

## Useful controls

| Command | Purpose |
| --- | --- |
| `spockify --tui` | Start the interactive terminal |
| `/aof` | Enter assignment mode |
| `/aof tools` | Check available connectors and supported operations |
| `/aof open` | Open the project workspace |
| `/aof export /absolute/path/to/new-report --synthetic` | Export fictional results to a new directory. Replace the example path first. |
| `man spockify-aof` | Read the local manual from a shell, if installed |

Check the installed help for version-specific controls. Try “Which records disagree?” if conversational status queries are supported. Otherwise inspect the retained evidence directly. Distinguish imported evidence from live tool activity and analyst agreement from independent verification.

## Before presenting

- [ ] Save an offline copy of this guide and the installed walkthrough.
- [ ] Test from the intended desktop and network after startup. Check that the local provider works without the development machine.
- [ ] Run a fresh fictional assignment and confirm that the browser shows the same assignment during execution.
- [ ] Open the exported PDF and check its evidence references. Label all demo reports as synthetic and unsigned.
- [ ] Keep an earlier fictional report available as a clearly labeled fallback.

If the workspace disconnects, reopen it from the same project and check the retained assignment before starting more work. If the model is unavailable, inspect the saved report and label the walkthrough as a replay. Use fictional data throughout.
