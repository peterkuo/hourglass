# Walnut Hourglass (`hourglass`)

A tactile, full-screen blown borosilicate glass, American black walnut, and polished brass desk hourglass for phones, tablets, and desktop browsers. Built around a pure physical-object experience—zero digital countdown numbers, sliders, or buttons cluttering the stage.

- **Authentic optics & volume conservation**: Double-wall borosilicate glass (thickened at the pinched waist, crystal-clear through the center) houses fine quartz sand whose levels are solved from exact cross-sectional volume integration `V(h) = ∫ π r_inner(y)² dy` with an upper funnel crater and lower 32° angle-of-repose sand cone.
- **Natural 3D flip**: Swipe up or down anywhere (or double-tap the hourglass / press `F` or `Space`) to turn the hourglass 180° in 3D; flipping partway strictly conserves the exact sand volume in each bulb.
- **Quiet settings inside `?`**: Choose `1 min`, `3 min` (default), `5 min`, `15 min`, or `30 min`, import a real desk photo as the backdrop (with optical glass refraction, shadow catching, depth-of-field blur, and lockable framing), toggle the soft sand whisper & completion chime (`M`), switch among 18 languages, or save a standalone offline HTML copy (`Ctrl+S` / `⌘S`).

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/hourglass/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, fragments, user input and actions. Local previews, offline launches and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy. Use **? → Check for updates and install** in the installed app to upgrade it. If sand is actively flowing, the update takes effect next time you open the app. Both modes can use their last complete copy offline. Clearing site data can remove cached versions.

To keep a version, download its offline HTML before updating. The saved file stays on that version even when connected to the internet. Keep the old file and download a new copy after updating the website.

With the page focused, use Ctrl+S, ⌘S or **? → Download offline HTML**. Open the saved file in a browser with JavaScript enabled. Download it again for updates.

For iPhone and iPad, use Safari’s Share menu and Add to Home Screen. For Android phones and tablets, open Chrome’s menu and choose Install or Add to Home screen. Launch once online to cache the app.

Automatic uses the browser’s primary language or English if unsupported. Choose from 18 languages. Only language, sand duration, sound preferences, and optional custom backdrop photos are saved locally in your browser.

## Version history

Open Help (?) and expand **Version history** while online. The three most recent older releases appear first. Choose **Open** to try a fixed version in a separate tab or **Download** to keep its standalone HTML. Each release has separate preferences. Your current tab and installed version stay in place.

On an authorized release, `node tools/publish.mjs` archives the previous published build and keeps the preview number. Verify the previous deployment first. To backfill a reviewed release, run `node tools/history.mjs <full-commit-id>` with its confirmed Git ID on the history of `origin/main`. Check the resulting `history/index.json`, matching HTML, license and isolated storage. Exclude unsafe versions in `tools/blocked-versions.json` and remove their files and index entries.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root.

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/state-test.mjs
node tools/preview.mjs
```

Open [the preview](http://127.0.0.1:4173/). Fill all 18 localized display names in `tools/directory-names.json` before publishing.

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md) · [Product Story](docs/PRODUCT-STORY.md)
