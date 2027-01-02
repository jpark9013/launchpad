## This is a browser extension

- Manifest V3, for Chrome, Edge and Firefox from the same files. Firefox needs `browser_specific_settings.gecko` with an `id` and `data_collection_permissions`. If there's a background part, name the same file in `background.service_worker` and in `background.scripts`, since Firefox runs the second, and set `minimum_chrome_version` and `strict_min_version` to 121 or newer.
- Plain HTML, CSS and JavaScript modules with no build step, unless it's large enough to need one. Then use WXT (wxt.dev), and the README says which folder to load.
- Ask for the least: `activeTab` with `scripting` when it acts on a click, named sites in `host_permissions` when it must act by itself, and `<all_urls>` only when the request can't work without it. Put in the README why each permission is there.
- The background worker is stopped after about 30 seconds without work. Keep state in `chrome.storage`, register listeners at the top level, and use `chrome.alarms` instead of long timers.
- Code from the internet may not run in it: no remote scripts, no `eval`, no inline scripts or `onclick` attributes.
- A content script shares the page with the site. Put what it draws in a shadow root, expect the page to change under it (one MutationObserver, as narrow as possible, disconnected when it isn't needed), and treat everything read from a page as untrusted: `textContent`, never `innerHTML`.
- Icons of 16, 32, 48 and 128 pixels as PNG, drawn for it. The popup is at most 800 by 600 pixels, follows light and dark, and works by keyboard.
- To try it: `chrome://extensions`, Developer mode, Load unpacked, this folder. In Firefox: `about:debugging`, This Firefox, Load Temporary Add-on.
