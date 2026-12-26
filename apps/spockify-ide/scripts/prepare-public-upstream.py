#!/usr/bin/env python3
"""Apply distribution exclusions to the pinned MIT-licensed Code OSS integration."""
import argparse
from pathlib import Path


def replace_once(path, old, new):
    text = path.read_text()
    if text.count(old) != 1:
        raise ValueError('Pinned upstream changed: ' + str(path))
    path.write_text(text.replace(old, new))


def prepare(root):
    # Do not distribute the restricted API library or leave a reachable import.
    # Spockify's coding extension/harness does not use this upstream host.
    enablement = root/'src/vs/platform/agentHost/browser/agentHostEnablementService.ts'
    replace_once(enablement, "import { isWeb } from '../../../base/common/platform.js';\n", '')
    replace_once(enablement,
        '@IConfigurationService configurationService: IConfigurationService,',
        '@IConfigurationService _configurationService: IConfigurationService,')
    replace_once(enablement,
        'this.enabled = !isWeb && (configurationService.getValue<boolean>(agentHostEnabledSettingId) ?? false);',
        'this.enabled = false; // Spockify: upstream Copilot agent host is not distributed.')
    for leaf in ('agentHostMain.ts', 'agentHostServerMain.ts'):
        path = root/'src/vs/platform/agentHost/node'/leaf
        original = path.read_text()
        if "from './shared/copilotApiService.js'" not in original:
            raise ValueError('Pinned host entrypoint changed: ' + leaf)
        notice = original[:original.index('*/') + 2]
        path.write_text(notice + '\n\n// Public Spockify distribution: upstream host excluded.\n'
            'export {};\nthrow new Error("Upstream Copilot agent host is not included in Spockify. Use the Spockify coding extension.");\n')

    ignore = root/'build/.moduleignore'
    for line in ('jschardet/index.js', 'jschardet/src/**', 'jschardet/dist/jschardet.js'):
        replace_once(ignore, line + '\n', '')
    with ignore.open('a') as output:
        output.write('\n# Restricted library: not part of the public distribution.\n@vscode/copilot-api/**\n')
    # Keep the LGPL library and its preferred sources replaceable as real files.
    gulp = root/'build/gulpfile.vscode.ts'
    # The upstream post-package hook requires the excluded platform package.
    # Remove that integration rather than recreating the restricted host payload.
    replace_once(gulp, ', prepareBuiltInCopilotRipgrepShim }', ' }')
    text = gulp.read_text()
    start = text.index('function prepareCopilotRipgrepShimTask(')
    end = text.index('\nconst buildRoot =', start)
    replace_once(gulp, text[start:end], '')
    replace_once(gulp,
        '\t\t\tprepareCopilotRipgrepShimTask(platform, arch, destinationFolderName)\n',
        '\t\t\t// Spockify excludes the upstream Copilot host and its packaging shim.\n')
    replace_once(gulp,
        "\t\t\t.pipe(createAsar(path.join(process.cwd(), 'node_modules'), [",
        "\t\t\t.pipe(filter(['**', '!**/@vscode/copilot-api/**', '!**/@github/copilot*/**']))\n"
        "\t\t\t.pipe(createAsar(path.join(process.cwd(), 'node_modules'), [")
    replace_once(gulp, "\t\t\t\t'**/*.node',", "\t\t\t\t'**/*.node',\n\t\t\t\t'**/jschardet/**',")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    prepare(parser.parse_args().source)
