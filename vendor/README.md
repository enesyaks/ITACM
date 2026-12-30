# ExcelJS runtime

The npm release of @andreeewill/exceljs 6.0.2 bundles Archiver with a pinned vulnerable minimatch. npm overrides cannot replace bundled dependencies. This runtime archive retains the original server code, browser bundle, types and MIT license. The manifest omits upstream packaging hooks and bundled dependencies so npm installs Archiver from the root lockfile.

To reproduce it, run `bash scripts/repack-exceljs.sh` with npm 11.17.0. The script checks the original npm archive against its SHA-512 digest before extraction. Verify the result with `git diff --exit-code -- vendor/*.tgz`, then run `npm ci`, `npm ls minimatch`, `npm audit` and `npm test`.

Track upstream releases manually while this file dependency is in use. Return to the registry package once the bundled dependency is fixed, then remove the repack script, archive, scoped override and Docker copy step.
