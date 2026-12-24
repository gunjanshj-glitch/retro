# Brand files: read before changing

- `logo-full.png` is the owner's logo as they uploaded it (white letters). Replace it only with a new upload from the owner.
- `logo-ink.png` is what the website shows. It is `logo-full.png` with the white letters turned black, and nothing else changed.
  If `logo-full.png` changes, remake `logo-ink.png` from it the same way.
- `source/` holds older artwork. Do not use it for the website logo.

`tests/unit/brand-logo.test.ts` checks that the plane in `logo-ink.png` matches the one in `logo-full.png`.
