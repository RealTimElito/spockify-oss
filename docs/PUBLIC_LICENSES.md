# Public distribution licenses

The root LICENSE grants MIT rights only for the listed first-party coding
components, excluding embedded third-party material. Each listed package ships
its own complete MIT notice using the established “Spockify contributors” holder.
The original desktop scripts, injected overlay bootstrap and product configuration
are also explicitly MIT-scoped; vendor, upstream and generated bundles are excluded.
The Marketplace publisher name does not establish corporate copyright ownership.
No trademark license is granted.

A bounded independent technical audit checked public manifests, candidate package
contents, and accepted source history. Shadow-workspace's five original files
matched the Tim Eriksson initial import; no derived implementation or conflicting
notice was found. The owner authorized its MIT declaration and equivalent verified
first-party public coding components. Existing MIT declarations in the other eight
coding packages were retained and their missing full license texts supplied.
This audit is not a legal opinion or a blanket ownership claim over the repository.

| Distributed material | Applicable notice and obligation |
| --- | --- |
| First-party extension and listed runtime packages | MIT; retain complete package LICENSE |
| Embedded KaTeX 0.16.22 | Khan Academy and other contributors MIT; retain media/chat/katex/LICENSE |
| CLI pentest skill library (817 components) | Each original Apache-2.0 LICENSE and attribution retained; 816 notices name mukul975 and one names dakshverma23 |
| npm runtime dependencies | Preserve their individual license files and notices; inventory in release CycloneDX SBOM |
| Code OSS and Remote SSH | Preserve upstream licenses and third-party notices when building the desktop distribution |
| Electron and AppImage runtime | Preserve upstream redistribution notices in desktop packaging |
| jschardet 3.1.4 | LGPL-2.1-or-later; complete preferred sources/build recipe and replaceable bundle under node_modules.asar.unpacked; see shipped LGPL-LIBRARY-REPLACEMENT.md |
| OpenTest public tree | Separately scoped Apache-2.0 under packages/opentest/LICENSE |
| Open WebUI upstream | Its LICENSE, LICENSE_NOTICE and LICENSE_HISTORY govern; not relicensed MIT by this release |
| Model weights | Governed by their upstream terms; not covered by the Spockify MIT grant |

The release SBOM inventories npm runtime components and embedded KaTeX and skill
assets, including notice hashes. It is an inventory, not proof that every external
license obligation has been discharged. Desktop notice preservation and actual
artifact contents require separate verification before publication.

Desktop inventory includes package manifests and notice hashes inside ASAR
archives as well as unpacked files. The restricted `@vscode/copilot-api` library
and its upstream agent-host integration are excluded from this public desktop;
Spockify's extension and coding harness remain independent of that integration.

The audit does not authorize or disclose private AOF, OpenTest V3, Engineering
Director, customer-specific implementations, or components with unresolved
ownership. Paths outside the explicit MIT scope keep their existing terms; absence
of a declaration must not be interpreted as permission to relicense them.

The 1.1.1 maintenance audit also checked the original installation helper
history and newly authored diagnostic implementation. The root notice explicitly
lists the covered helpers, configuration, diagnostic tests and installation
documentation. No conflicting embedded notices were found in that bounded review.
The local Compose kit includes the complete notice and a path mapping; this does
not grant rights to every kit component or qualify Docker image distribution.
Images, downloaded applications, dependencies and model weights keep their terms.
