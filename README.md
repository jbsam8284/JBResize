# JB Resize

Online forms often ask for a photo and a signature of an exact size: so many pixels or centimetres, and a file between, say, 20 and 50 KB. JB Resize makes a picture fit. Crop it, set the size and the KB range, and it finds the best quality that fits. Signatures photographed on paper get white paper and dark ink. Everything happens in the browser: nothing is uploaded, there is no server, no database and no sign-in, and after the first visit it works with no internet at all.

Live at https://jbsam8284.github.io/JBResize/

## What it does

- Photo or signature: choose a picture from the gallery or the camera, or drop it on the page (JPG, PNG, WebP, and HEIC where the browser can open it).
- Crop: a box you drag and resize, kept to the shape of the size you chose. Turn the picture a quarter at a time. "Find the signature" puts the box around the ink and leaves out marks further away.
- Size: exact width and height in pixels, cm, mm or inches, with a DPI (dots per inch) that turns centimetres into pixels and is written into the file. Or "Any size", which keeps the shape and makes the picture smaller only as far as the file size needs, with an optional longest side.
- File size: smallest and largest KB. JB Resize tries quality levels and keeps the best one that stays under the largest size. A KB is counted both as 1,000 and 1,024 bytes, so the file is inside the range whichever way the form counts. The exact number of bytes is shown.
- If the file is still under the smallest size at the best quality, it says so; "Add filler to reach the minimum size" adds empty space inside the JPG without changing the picture.
- Signatures: white paper and dark ink, even with a shadow across the paper; strength slider; keep the ink's colour, or make it black or blue.
- Photos: a brightness slider.
- JPG or PNG. Save, or share on phones that allow it. File names say the size, such as `photo_200x230_38KB.jpg`.
- Common sizes to start from (examples only, not the rules of any exam or office): photo 200 × 230 px, 20–50 KB; photo 3.5 × 4.5 cm, 20–100 KB; square photo 600 × 600 px, 50–200 KB; signature 140 × 60 px, 10–20 KB; signature 3.5 × 1.5 cm, 10–30 KB; any size under 100, 50 or 20 KB.
- Two samples, an invented person and an invented signature on shadowed paper, to try it.
- Installs as an app on phones and computers and works offline. Light and dark themes.

## Files

- `index.html` the page
- `js/engine.js` sizes, the file-size search, signature cleaning, finding the signature, and writing the DPI into JPG and PNG files (no page code; can be tested on its own with Node)
- `js/app.js` screens, the crop box, making and saving the file
- `css/app.css` the styles
- `samples/` the two invented sample pictures
- `sw.js` offline support; `manifest.webmanifest` and `icons/` for installing

## Putting it on GitHub Pages

1. Upload everything in this folder to a repository, keeping the folders as they are. Include the empty `.nojekyll` file.
2. In the repository's Settings, open Pages, choose "Deploy from a branch", pick the main branch and the root folder, and save.
3. After a minute the app is live at `https://<your-user-name>.github.io/<repository-name>/`.

To try it on a computer first, run `python3 -m http.server` in this folder and open `http://localhost:8000/`.

## After changing any file

Open `sw.js` and change `VERSION` (for example from `v1` to `v2`). Installed copies then pick up the new files the next time they open with internet.

## Methods

- Cropping and shrinking: the crop is first drawn at up to 1,600 pixels on its longest side, cleaned there, then halved step by step and drawn at the final size, which keeps fine lines smooth.
- File size: the JPG is saved at quality 100%; if that is too big, at 5%; then the range between is halved nine times, keeping the highest quality at or under the largest size. With "Any size", quality stays at 60% or more and the picture is shrunk until the file fits.
- Signatures: the paper's brightness is measured in small blocks across the picture (the brightest tenth of each block), smoothed, and each pixel is compared with the paper around it. Pixels close to the paper become white, darker ones become ink, with a soft edge between. The signature is found as the largest patch of ink together with ink near it.
- DPI: written in the JPG's JFIF header and in the PNG's pHYs block.
- Filler: JPG comment blocks of spaces, placed after the header. Picture viewers and form checkers ignore them.

JB Resize changes only the copy it saves; the original picture is never changed.
