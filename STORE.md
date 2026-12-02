# Chrome Web Store submission

Everything to paste into the Developer Dashboard, plus the steps.

## Steps

1. Run `npm run package`. It checks the files, runs the tests and writes `dist/wardkey-<version>.zip`.
2. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), pay the one-time $5 registration fee and verify your email.
3. **New item** and upload the zip.
4. Fill in the sections below, then **Submit for review**. Broad host access means an in-depth review; expect a few days or longer.

## Before you submit (only you can do these)

- [ ] Decide the final name. "Wardkey" is used by another product (wardkey.app); search the store and check trademarks first.
- [x] Support email: amoghworkofficial@gmail.com. Privacy page: docs/privacy.html, published with GitHub Pages (see store/README.md).
- [x] Screenshots and promo tiles: in store/ (rebuild with `node dev/serve.js` running, then `node tools/shots.js`).
- [ ] Load the zip unpacked once on a clean Chrome profile and walk through the checklist at the end.

## Store listing

**Name:** Wardkey

**Summary (132 max):** Two-factor codes that fill themselves in. Codes are made on your computer; nothing is sent anywhere.

**Category:** Productivity (or Privacy & Security)

**Description:**

Wardkey is an authenticator for your browser. It keeps your two-factor (TOTP) codes and fills them into sign-in pages, so you don't have to reach for your phone.

- A tab appears beside a site's code field. One click fills the code.
- Open a site's two-factor setup page and Wardkey offers to add the account. Or press the shortcut and drag a box over any QR code.
- Unlock with a 6-digit PIN, or Touch ID / Windows Hello where supported. Every fill can ask you to confirm first.
- Name your accounts, so two logins on one site are easy to tell apart.
- Locks itself after a few minutes and when your computer locks.

Private by design: your setup keys are encrypted with your master password (AES-256) and never leave your computer. No account, no server, no tracking. Codes are made locally to the TOTP standard (RFC 6238), so they match Google Authenticator and others.

Keep your master password safe: there is no reset.

## Privacy practices tab

**Single purpose:** Store two-factor authentication accounts and fill their one-time codes into websites.

**Permission justifications:**

- **storage:** Saves the encrypted vault and settings on this computer.
- **alarms:** Locks the vault after the auto-lock time the user chose.
- **idle:** Locks the vault when the computer locks.
- **scripting:** Adds the code-filling script to tabs that were already open when Wardkey was installed or updated, and to the active tab when the user starts the QR snip tool.
- **Host permission (all sites):** Two-factor code fields and setup QR codes can be on any website. The script finds code fields, and reading a setup QR code needs a screenshot of the visible tab (captureVisibleTab), which requires this permission. Screenshots are processed in memory and never stored or sent.
- **Remote code:** No. All code is in the package.

**Data usage, tick:** "Authentication information" (the 2FA setup keys and codes) and "Website content" (reading QR codes on setup pages).

**Certify:** not sold to third parties; not used for purposes unrelated to the single purpose; not used for creditworthiness or lending.

**Privacy policy URL:** https://amoghbakshii.github.io/wardkey/privacy.html

## Manual test checklist (real Chrome, clean profile)

- [ ] First run: master password, then PIN, then the optional Touch ID step.
- [ ] Lock, then unlock with the PIN; a wrong PIN shows tries left; 5 wrong PINs fall back to the master password.
- [ ] A site's 2FA setup page shows the add card; renaming before adding works.
- [ ] Snip shortcut (Cmd+Shift+2 / Alt+Shift+Q): drag a box over a QR code; Esc cancels.
- [ ] Code field on an https site: the tab appears; Fill opens the PIN prompt; the PIN fills the code, locked or unlocked.
- [ ] The same field on plain http (not localhost): no tab.
- [ ] Rename an account in Settings; the new name shows in the list and on the tab.
- [ ] Auto-lock, and locking the computer, both lock Wardkey.
- [ ] Reload the extension with a tab open: the tab keeps working without reloading the page.
