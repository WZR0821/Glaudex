# Distribution contents

Each public release includes a disk image for Apple Silicon, a disk image for Intel, a source ZIP and a SHA-256 manifest. The release ZIP comes from the tagged Git tree. It excludes installed dependencies, application data, local keys, logs, personal handoff notes and compiled helpers. Build the native helpers after installing dependencies.

## Private development handoff

The separate `npm run package:handoff` command builds a local working bundle. It includes the Electron sources, Swift helper, native module, assets, development and QA scripts, tests, cloud protocol and Worker sources, package metadata and locally available handoff notes. It includes a file manifest and omits the build archive and installed dependencies. The script expects local handoff files that are deliberately excluded from Git. Keep this bundle private.

Use `npm ci`, `npm run build:native` and `npm start` to restore a development environment. Follow the [maintenance guide](DEVELOPMENT_MAINTENANCE.md) for release builds.
