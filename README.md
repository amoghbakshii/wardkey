# Wardkey

A Chrome extension that handles two-factor codes for you. Codes are worked out in the browser; nothing is sent anywhere.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder in this project.
4. Click the Wardkey key in the toolbar. Set a master password, then a 6-digit PIN.

Pages that were already open before loading need a refresh before the in-page tab and auto-detect work on them. Snip (Cmd+Shift+2 on Mac, Alt+Shift+Q elsewhere) works on them straight away.

## What it does

- **Fills codes.** On a page asking for a 2FA code, a tab appears beside the field with the matching account. Click it and a small window asks for your PIN, or Touch ID / Windows Hello if you set that up. Pass it and the code is filled in. If no account matches the site, the tab offers a list; picking one links that site to the account for next time.
- **Unlocks with a PIN.** Six digits unlock the vault in the popup and in the confirmation window. The master password stays as the backup.
- **Confirms before it fills or adds.** Fills and adds from a page always ask first, and the page never sees the digits while that is on. Turn it off under Settings, "Confirm before filling a page".
- **Notices setup QR codes.** On a page that mentions authenticator setup and shows a square image, Wardkey reads a screenshot of the tab and offers to add the account.
- **Snip.** Press Cmd+Shift+2 on Mac (Alt+Shift+Q on Windows and Linux), drag a box over a QR code, and it is added. Change the shortcut at `chrome://extensions/shortcuts`.
- **Popup.** All accounts under one dial, search, click to copy, add by setup key, remove accounts, auto-lock time, lock now.

## Layout

| Path | What it is |
| --- | --- |
| `extension/` | The folder Chrome loads. Nothing else is needed at run time. |
| `extension/lib/totp.js` | Code generation (RFC 6238) and `otpauth://` links |
| `extension/lib/vault.js` | PBKDF2-SHA256 (600,000 rounds) and AES-256-GCM |
| `extension/lib/gate.js` | The confirmation gate: holds a page's fill or add until the user passes the window |
| `extension/lib/match.js` | Which field is a code field, which site an account belongs to |
| `extension/lib/core.js` | The vault: every read and write of secrets goes through here |
| `extension/background.js` | Service worker: screenshots, QR reading, shortcut, auto-lock |
| `extension/content/content.js` | In-page tab, detect card and snip, inside a closed shadow root |
| `extension/popup/` | The popup, the confirmation window (`verify.html`), and the PIN pad and sensor code they share (`shared.js`) |
| `test/` | Tests for code generation, QR reading, encryption and the vault |
| `dev/` | A harness that runs the real popup and page script in a normal tab |
| `index.html` | The original interactive design prototype |

## Tests

```bash
npm install
```

```bash
npm test
```

## Looking at the UI without loading the extension

```bash
node dev/serve.js
```

Then open `http://localhost:4173`. The harness stubs Chrome's APIs, so screenshots are faked there: a snip only "reads" when the box covers the QR on the page.

## Security notes

- Secrets are stored only as AES-GCM ciphertext in `chrome.storage.local`. The key is derived from the master password and kept in `chrome.storage.session`, which lives in memory and is cleared when the browser closes or the vault locks.
- **The PIN is a shortcut, not the key.** Six digits are too few to protect anything on disk, so the PIN-openable copy of the vault key lives only in memory (`chrome.storage.session`). After Chrome starts, or the extension is reloaded or updated, the master password is needed once; then the PIN works. On disk only `pinseal` remains: the PIN's key sealed under the master key. Wrong PINs are limited to 5, counted one request at a time. Vaults from before 1.2.0 keep their on-disk PIN copy until the master password is first entered, so nobody is locked out by updating.
- **Touch ID / Windows Hello** uses a passkey with the WebAuthn PRF extension. The sensor returns a secret that seals another copy of the vault key. Nothing stored on disk can open the vault without the sensor. It runs in the confirmation window, never in a web page. If a computer or Chrome version does not support PRF, the option is hidden or fails cleanly and the PIN keeps working.
- The PIN / Touch ID prompt opens as a panel inside the page: Wardkey's own page in a frame (`popup/verify.html`, web-accessible only for this). The page cannot read or script it (different origin), and keys typed into it never reach the page. Only if the panel cannot be shown does a small window open instead. A page could draw a fake panel to collect the PIN, but a PIN alone is useless without this computer's browser profile. With "Every time" switched on, each fill or add from a page needs its own confirmation. The window names the account from the vault, never from what the page sent, and the result is delivered only to the exact page (document) that asked, so a tab that navigated away gets nothing.
- Pages on plain `http://` (except localhost) and embedded frames get nothing: no tab, no codes, no adding.
- An account added on a website is tied to that exact address (`urls`): a subdomain is a different website, and only a leading `www.` is ignored. Picking an account from "Other" on a new address remembers it; addresses can be edited in Settings → Edit. Accounts saved by older versions match by their domain until first used, then settle on that address (shared hosting such as github.io is treated per subdomain). Accounts added by key are offered nowhere until picked once; names are never guessed from. Saving a new address is always confirmed, and the prompt says so. A lookalike domain never gets a code.
- Storage is locked to Wardkey's own pages (`setAccessLevel: TRUSTED_CONTEXTS`), so even a compromised page script cannot read the sealed vault. Pages also cannot detect Wardkey through its fonts (`use_dynamic_url`), and page scripts cannot press Wardkey's buttons (only real clicks count).
- The vault also locks when the computer locks (`idle` permission).
- Limits against abuse from a page: setup codes parked at once (20), screenshot reads (one per 0.8 s per tab), confirmation windows (two per 3 s per tab), input sizes (2 KB links, 128-character keys).
- Account names, labels and sites are also stored unencrypted (`index` in `chrome.storage.local`) so the right account can be listed beside a code field while locked, and one confirmation on Fill is enough. Setup keys are only ever stored encrypted.
- Every fill or add from a page asks for the PIN or fingerprint, locked or unlocked (Settings → "Ask for PIN before filling", on by default). Pages never see the digits before that. When locked, the one prompt both unlocks and fills.
- Changing the PIN, adding a sensor, loosening settings, removing an account or changing its websites asks for the PIN or master password again (good for 2 minutes).
- Settings obeyed while unlocked are the copy inside the encrypted vault; a clock set backwards locks the vault. Messages are processed one at a time.
- Master passwords need 10 characters and may not be common or digit-only; they can be changed in Settings (which switches the sensor off).
- Known limits: account names are readable on disk; a hijacked web-page process could read account names (not codes); a website can imitate Wardkey's panel; nothing protects an unlocked vault from malware or someone with full control of the computer.
- There is no password reset. A forgotten master password means the vault cannot be opened.
- Pages never receive a secret. The page script gets finished codes only, and only the popup can create, unlock, list, add by key, remove or change settings.
- A screenshot is taken only when a page mentions authenticator setup and shows a square image, or when you snip. It is decoded in memory and discarded.
- Trade-off: with confirmation turned off, the page script can ask for the code of any account when you pick it from the "choose an account" list. That is what makes linking a new site one click, and it means the extension trusts its own page script.

## Not in this version

- Sync across devices, and import from Google Authenticator
- Backup and export
- Clearing a copied code from the clipboard after a while
- Code fields inside embedded frames (only the top page is watched)
- Counter-based (HOTP) codes

## Release

`npm run package` checks the files, runs the tests and writes `dist/wardkey-<version>.zip`. See STORE.md for the listing text, permission justifications and the manual checklist, and PRIVACY.md for the privacy policy.

## Updating without losing accounts

Replace the files inside the same `extension` folder, then press the reload button on the Wardkey card at `chrome://extensions`. Do not click Remove, and do not load it from a different folder: both start with an empty vault.
