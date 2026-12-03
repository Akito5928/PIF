# PIF format

A PIF file is **an ordinary PDF 1.4 document**. Nothing here requires a special reader to see the pictures.

## Document structure

```
1 Catalog        /Pages 2 0 R  /Metadata <xmp>
2 Pages          /Kids [...]   /Count n            one Page per GIF frame
  Page           /MediaBox [0 0 W H] /CropBox [0 0 W H]
                 /Resources << /XObject << /Im0 N 0 R >> /ProcSet [/PDF /ImageC] >>
                 /Contents C 0 R
                 /Dur <seconds>                    e.g. 0.1, 0.05, 2.5
                 /Trans << /Type /Trans /S /R >>   instant replace, no baked-in effect
                 /Group << /S /Transparency /CS /DeviceRGB >>
  Content        q  W 0 0 H 0 0 cm  /Im0 Do  Q
  Image XObject  DeviceRGB, 8 bit
                 PNG-style:  /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns w >>
                 JPEG:       /Filter /DCTDecode
                 transparent frames: /SMask -> DeviceGray image (Flate, predictor 15)
  XMP stream     /Type /Metadata /Subtype /XML  (uncompressed)
  Info           /Title (<file name> (PIF))  /Creator (PIF Web)  /Producer (PIF Core)  /CreationDate
```

* Page size is `pixels x 0.75` points (96 dpi basis), the same for every page. Resizing happens before encoding, so the image never has to be scaled by the viewer.
* No JavaScript, attachments, launch actions, movies, rich media or sound. The validator rejects any of them.
* `/Author` is never written. Local paths never appear: only the base file name is stored.
* Identical consecutive or repeated frames reuse one image and one content stream; every frame still has its own page.

## XMP metadata

Namespace `https://akitopdf.dev/ns/pif/1.0/` (prefix `pif`).

| Field | Type | Meaning |
|---|---|---|
| `format` | text | `AkitoPDF/PIF` |
| `version` | text | `1.0` |
| `generator`, `sourceFormat` | text | `PIF Web`, `image/gif` |
| `frameCount` | int | equals the number of pages |
| `canvasWidth`, `canvasHeight` | int | GIF logical screen size, 1..16384 |
| `pageWidthPt`, `pageHeightPt` | number | page size of the output |
| `loopMode` | text | `infinite` or `finite` |
| `loopTotalPlays` | int | finite only; counts the first play, so never 0 |
| `durationsMs` | Seq of int | one entry per frame, 1..3,600,000 |
| `imageFormats` | Seq of text | `png` / `jpeg` per frame (optional) |
| `originalFileName`, `creationTimestamp` | text | optional |

Loop mapping from the GIF: no loop extension → `finite`, 1 play; count 0 → `infinite`; count n → `finite`, n + 1 plays.

## Validation

The Viewer never trusts the metadata. It must have the right namespace, version `1.0`, `frameCount` equal to the real
page count, one positive duration per frame, a sane canvas size and a valid loop model; the packet must be under
256 KB and must not contain a `DOCTYPE` or `ENTITY` declaration. Anything else is reported as *invalid* and the file is
shown as an ordinary PDF with 100 ms pages. Missing metadata gives the notice *"PIF metadata was not found. A default
preview timing is being used."* pif-core runs the equivalent checks on its own output before returning it.

## Reading a PIF file without PIF

Any PDF library works: iterate pages, read `/Dur`, and (if wanted) parse the XMP packet. The XMP is stored uncompressed
near the end of the file, so `strings`-style tools can find it.
