# Replacing the LGPL jschardet library

Spockify includes the unmodified jschardet 3.1.4 library under LGPL-2.1-or-later.
Its complete preferred JavaScript source, LICENSE, CONTRIBUTORS, package.json
build recipe, build scripts and unminified bundle are included at:

`resources/app/node_modules.asar.unpacked/jschardet/`

These are the files from the exact npm package pinned by Code OSS's lockfile.
They are separately licensed, not covered by Spockify's MIT declaration.
You may modify and replace this library for your own use and debug those changes
under its applicable license. Retain its license and attribution when distributing.

Work on your own writable copy of the desktop. For an AppImage, run
`./Spockify-IDE-1.1.0-x86_64.AppImage --appimage-extract` and use
`squashfs-root/AppRun`; its application root is
`squashfs-root/usr/share/spockify-ide`. For Debian, copy the installed
`/usr/share/spockify-ide` directory to a writable test directory and launch the
copied `spockify-ide` executable on a host supporting user-namespace sandboxing.
Do not disable the Electron sandbox. Use isolated `--user-data-dir` and
`--extensions-dir` directories for testing.

The encoding loader consumes `dist/jschardet.min.js` in the library directory
above. Despite its filename, that entrypoint accepts the unminified UMD bundle:
copy `dist/jschardet.js` to `dist/jschardet.min.js` to test an unminified replacement.
No ASAR repack or application-source modification is necessary: this library is
deliberately unpacked and remains replaceable independently of the editor.

To rebuild edits to `src/`, use Node.js and install the development dependencies
declared in the supplied package.json in a separate writable library copy.
`npm run dist-dev` invokes Browserify 17 and produces `dist/jschardet.js` from
`index.js` and `src/`. Copy that output to the desktop's library
`dist/jschardet.min.js`, then restart the test editor. Minification is optional;
the supplied `npm run dist` recipe additionally uses Java and the declared
Closure Compiler version. Build tools are acquired separately, not licensed as
part of the LGPL library. No service credentials are required.

For functional testing enable the editor's `files.autoGuessEncoding`, then open
a test file containing a known non-UTF-8 encoding. Restore the original bundle
or reinstall the original package to undo the local replacement. Repacking or
signing a modified application is a separate distribution task; its bytes will
no longer match Spockify's original release checksums or qualification statement.
