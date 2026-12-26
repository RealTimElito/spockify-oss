#!/usr/bin/env node
/**
 * Patch vendor/code-oss build/lib/copilot.ts so prepareBuiltInCopilotRipgrepShim
 * no-ops when @github/copilot/sdk is missing.
 *
 * Spockify strips extensions/copilot after gulp; OSS packaging must not require
 * the proprietary Copilot SDK. Applied from bootstrap-shell.sh before gulp.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const target = path.join(root, 'apps/spockify-ide/vendor/code-oss/build/lib/copilot.ts');

if (!fs.existsSync(target)) {
	console.error(`Missing ${target} (run fetch-code-oss.sh first)`);
	process.exit(1);
}

const src = fs.readFileSync(target, 'utf8');

if (src.includes('Skipping ripgrep shim (Copilot SDK absent')) {
	console.log(`Already patched → ${target}`);
	process.exit(0);
}

const needle = `	if (!fs.existsSync(copilotSdkBase)) {
		throw new Error(\`[prepareBuiltInCopilotRipgrepShim] Copilot SDK directory not found at \${copilotSdkBase}\`);
	}`;

const replacement = `	if (!fs.existsSync(builtInCopilotExtensionDir) || !fs.existsSync(copilotSdkBase)) {
		console.log(\`[prepareBuiltInCopilotRipgrepShim] Skipping ripgrep shim (Copilot SDK absent at \${copilotSdkBase})\`);
		return;
	}`;

if (!src.includes(needle)) {
	console.error('Could not find prepareBuiltInCopilotRipgrepShim throw site in copilot.ts');
	console.error('Upstream may have changed; update skip-copilot-ripgrep-shim.mjs');
	process.exit(1);
}

const next = src
	.replace(
		` * Failures throw to fail the build because built-in packaging must guarantee
 * this artifact is present.`,
		` * When the built-in Copilot extension or its SDK is absent (OSS / Spockify
 * builds that strip Copilot), this is a no-op. Failures after the SDK is
 * present still throw so Microsoft builds keep a hard guarantee.`
	)
	.replace(needle, replacement);

if (next === src) {
	console.error('Patch produced no changes');
	process.exit(1);
}

fs.writeFileSync(target, next);
console.log(`Patched prepareBuiltInCopilotRipgrepShim no-op → ${target}`);
