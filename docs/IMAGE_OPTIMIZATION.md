# Image optimization

Library: `sharp` (declared as an **optional** dependency: `npm install` tries it; if the host cannot install the binary the site still works, only without optimization). `npm run check-env` is unaffected; the server logs one warning if sharp is missing.

## On upload (`POST /api/admin/uploads/product-image`, owner/admin)
1. Multer memory upload, size cap `MAX_UPLOAD_MB`; type decided by **magic bytes** (JPEG/PNG/WebP only; SVG/GIF/HTML/PHP with fake extension or wrong mime are rejected, tested).
2. Dimension guard from the file header (no full decode): >12000 px a side or >40 MP rejected - works even without sharp (decompression-bomb protection, tested).
3. Server-generated random filename (client filename and path are ignored, tested with `../../`).
4. With sharp: the original is **re-encoded** (EXIF orientation applied, max 2400 px, quality 82; metadata/EXIF/GPS/ICC dropped; any bytes appended after the image - e.g. a PHP/HTML payload - disappear). Corrupt images => HTTP 415 with a generic Persian message.
5. In the background (single-thread queue, request does not wait): AVIF + WebP variants at 320/640/1024 px (never upscaled; the largest is capped by the image width). A dot-file manifest `.manifest-<name>.json` (not served statically) records them.
6. API: `publicProduct.imageSet = { base, widths, formats, width, height }` once ready. Frontend `Shop.picture()` renders `<picture>` with AVIF/WebP `srcset` + `<img width height loading=lazy decoding=async>` (fallback = original `<img>` when no variants). The product page main image uses `fetchpriority=high`.
7. Deleting an image deletes its variants and manifest.

## Existing images
`npm run images:backfill` (server stopped) creates variants for already-uploaded product images, **leaving originals untouched**; idempotent (tested: second run does nothing).

## Measured (this sandbox, real sharp 0.35.4, synthetic flat-colour 3000x2000 JPEG - real photos will be slower/larger)
Upload request sync part ~270-340 ms; background generation of 6 variants ~1.0-1.2 s; 35 KB -> 11 KB re-encoded, WebP 640 ~1 KB (flat colour exaggerates savings). Not a benchmark of real product photos.

## Not done
Gallery thumbnails/other pages still use the original `<img>` (variants exist for every upload but only the main product image, cards and home tiles use `<picture>`); no CDN/immutable-hash URLs for pages; fonts unchanged.
