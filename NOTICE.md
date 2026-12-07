# Source and Third-Party Notices

EdgeHarbor is the renamed continuation of the MHDLabs fork of byJoey/cfnew-node. The repository contains both EdgeHarbor-authored material and inherited CFnew code/data. These components do not all share one license.

## License scope

- **EdgeHarbor-authored contributions:** GNU General Public License, version 3 only (GPL-3.0-only), as stated in the repository root LICENSE.
- **Inherited CFnew source and data:** retain the original CFnew source-use and attribution license reproduced in [LICENSES/CFNEW-SOURCE-LICENSE.txt](LICENSES/CFNEW-SOURCE-LICENSE.txt). The root GPL file does not relicense those materials.
- **Third-party dependencies and assets:** retain their own licenses and notices.

Do not describe every file in this repository as GPL-3.0-only unless its copyright holder has authorized that licensing. When redistributing a combined or derivative work, preserve all applicable license texts and attribution, identify substantive changes, and verify that the intended combination and distribution comply with every applicable license. If compatibility is unclear, obtain permission from the relevant rights holder or legal advice before distribution.

## Inherited source

- Original node project: https://github.com/byJoey/cfnew-node
- Related panel/data source: https://github.com/byJoey/cfnew-panel
- Initial fork baseline: commit bda4de5cf4dade56f9a95e471c976c6a5c9b64e2.
- server.js and preferred.js in the initial baseline are inherited CFnew implementation.
- preferred-catalog.json is a snapshot of CFnew preferred endpoint data.

Renaming the repository, refactoring, language conversion, AI-assisted rewriting, or replacing parts of the implementation does not erase obligations attached to inherited material. Clearly mark substantial changes and preserve source attribution.

## Direct dependency in the initial baseline

- ws 8.23.1 — MIT license, as recorded in package-lock.json.

## Future dependencies and bundled artifacts

Before adding or shipping a dependency, binary, font, icon set, template, or other third-party asset:

1. Verify the exact source and license.
2. Record the dependency/version and license here or in a focused third-party notice file.
3. Keep required copyright and license text.
4. Do not bundle assets with unclear redistribution rights.

Do not copy source code, CSS, images, fonts, or branded assets from WhitePanel-UI. It is a visual reference only; see docs/REFERENCES.md.


The inherited CFnew prototype files that were part of the original fork are archived under `legacy/` and are not loaded by the EdgeHarbor application entry point. They remain subject to the inherited source-license terms above.
