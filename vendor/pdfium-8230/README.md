# PDFium `chromium/8230`, WebAssembly

The engine that draws the preview of a PDF of a chat (`src/modules/chats/lib/pdfPreview.worker.mjs`), taken unchanged from the
release `chromium/8230` of <https://github.com/bblanchon/pdfium-binaries> (owner decision, 2026-12-23), which builds it from
<https://pdfium.googlesource.com/pdfium/> at revision `2be387ab2df44893ceeafda0a692c20c48bad941` with V8 and XFA off.

| File | sha256 |
|---|---|
| `pdfium-wasm.tgz` (the release asset, 2,816,476 bytes) | `d745eed8ab8e8c966936a92f63c7f575d60e291abb52291ebbee6c860c465560` |
| `pdfium.wasm` | `0b09d2540ec690555cd83614f15423cb6a650a1377cc5e140d3db72ad320d2cb` |
| `pdfium.js` | `726eed167c406c228ec8ec7f5892dfa0c87f802b165b0bcd8df06e9a054a0e9b` |

`src/modules/chats/lib/__tests__/drawPdfPreview.test.ts` fails when either of the two files differs from this table.

It replaces the `chromium/8046` build inside `@hyzyla/pdfium` 3.0.1, which lacks the fixes of CVE-2026-147964 and
CVE-2026-153142. The wrapper library stays; only its engine comes from here.

## Following updates

No tool of this repository watches the release. Watch the releases of `bblanchon/pdfium-binaries` on GitHub (Watch → Custom →
Releases) and the PDFium entries of the Chrome release notes (<https://chromereleases.googleblog.com/>). To update:

1. Download `pdfium-wasm.tgz` of the new release and compare its sha256 with the digest GitHub shows for the asset.
2. Replace `pdfium.wasm`, `pdfium.js`, `LICENSE`, `VERSION` and `licenses/` in a folder named after the new branch.
3. Update this table, the folder name in the Worker, `next.config.ts` and the test.

`LICENSE` and `licenses/` are the archive's notices; two of them were changed only in form (`freetype.txt` re-encoded to
UTF-8, `libjpeg_turbo.md` renamed to `.txt`).
