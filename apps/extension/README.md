# Akashic Records Companion (browser extension)

Chrome and Edge, Manifest V3. Shows your Continue Reading list and lets you update a chapter by
hand. Design and rules: [docs/extension-design.md](../../docs/extension-design.md).

## Build and load

```powershell
npm run build:extension
```

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge) and turn on Developer mode.
2. Choose **Load unpacked** and select `apps/extension/dist`.
3. Start the API (`npm run dev:api`) and the website (`npm run dev:web`).
4. On the website open **Extensions**, create a connection code, and paste it in the extension popup.

`AKASHIC_API_ORIGIN` (default `http://localhost:4000`) sets the one server the extension may talk
to; it becomes the only host permission. `AKASHIC_WEB_ORIGIN` (default `http://localhost:5173`) is
only used for a link in the popup.

## Permissions

`storage` and the API origin. Nothing else: no tabs, history, cookies, or access to other sites.
The extension keeps only a device token and your display name.
