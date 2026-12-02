# Wardkey: Chrome Web Store upload pack

Everything for the store submission is in this folder. Work through it top to bottom.

| File | Where it goes in the Developer Dashboard |
|---|---|
| `wardkey-1.2.0.zip` | Package → Upload new package |
| `screenshot-1.png` … `screenshot-5.png` (1280×800) | Store listing → Screenshots, in this order |
| `promo-small.png` (440×280) | Store listing → Small promo tile |
| `promo-marquee.png` (1400×560) | Store listing → Marquee promo tile (optional) |
| The 128×128 icon | Already inside the zip (`icons/icon128.png`) |

## 1. Put the privacy policy online (GitHub Pages)

1. On GitHub (github.com/amoghbakshii), create a **new public repository** named `wardkey`.
2. Upload the project folder to it: everything except `node_modules/` and `dist/` (the `.gitignore` already leaves those out if you use git).
3. In the repository: **Settings → Pages → Build and deployment**. Choose **Deploy from a branch**, branch `main`, folder `/docs`, and click **Save**.
4. Wait a minute, then open **https://amoghbakshii.github.io/wardkey/privacy.html**. That is your privacy policy URL.

If you name the repository something else, the URL becomes `https://amoghbakshii.github.io/<name>/privacy.html`.

## 2. Create the store item

1. Open https://chrome.google.com/webstore/devconsole and sign in with the Google account you want as the publisher.
2. Pay the one-time $5 registration fee, and verify your contact email.
3. Click **New item** and upload `wardkey-1.2.0.zip`.

## 3. Store listing tab (copy and paste)

**Description:**

```
Wardkey is an authenticator for your browser. It keeps your two-factor (TOTP) codes and fills them into sign-in pages, so you don't have to reach for your phone.

• A tab appears beside a site's code field. One click fills the code.
• Open a site's two-factor setup page and Wardkey offers to add the account. Or press the shortcut and drag a box over any QR code.
• Enter your master password once when Chrome starts, then unlock with a 6-digit PIN, or Touch ID / Windows Hello where supported. Every fill asks you to confirm first, in a prompt the website cannot read or press.
• Name your accounts, so two logins on one site are easy to tell apart.
• Locks itself after a few minutes, and whenever your computer locks.

Private by design: your setup keys are encrypted with your master password (AES-256) and never leave your computer. No account, no server, no tracking. Codes are made locally to the TOTP standard (RFC 6238), so they match Google Authenticator, Microsoft Authenticator and others.

Keep your master password safe: there is no reset.

Questions: amoghworkofficial@gmail.com
```

- **Category:** Productivity → Tools (or Privacy & Security, if offered)
- **Language:** English
- **Screenshots:** `screenshot-1.png` to `screenshot-5.png`
- **Small promo tile:** `promo-small.png`
- **Marquee promo tile:** `promo-marquee.png`
- **Official URL / Homepage URL:** https://github.com/amoghbakshii/wardkey
- **Support URL:** https://github.com/amoghbakshii/wardkey/issues (or leave the email)

## 4. Privacy practices tab (copy and paste)

**Single purpose description:**

```
Store two-factor authentication accounts and fill their one-time codes into websites.
```

**Permission justifications:**

| Permission | Paste this |
|---|---|
| storage | Saves the encrypted vault and settings on this computer. |
| alarms | Locks the vault after the auto-lock time the user chose. |
| idle | Locks the vault when the computer locks. |
| scripting | Adds the code-filling script to tabs that were already open when Wardkey was installed or updated, and to the active tab when the user starts the QR snip tool. |
| Host permission | Two-factor code fields and setup QR codes can be on any website. The script finds code fields, and reading a setup QR code needs a screenshot of the visible tab (captureVisibleTab), which requires this permission. Screenshots are processed in memory and never stored or sent. |
| Remote code | No, I am not using remote code. All code is included in the package. |

**Data usage, tick these two:**
- Authentication information
- Website content

**Tick all three certifications:**
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://amoghbakshii.github.io/wardkey/privacy.html

## 5. Distribution tab

- **Visibility:** Public (or Unlisted to test with a few people first)
- **Regions:** All regions
- **Pricing:** Free

## 6. Submit

Click **Submit for review**. Extensions that can read all sites get an in-depth review, so expect a few days, sometimes a couple of weeks. Google emails you if they need changes.

## Before you press submit

- [ ] You ran the manual checklist in `../STORE.md` on a clean Chrome profile.
- [ ] You checked the name: "Wardkey" is also used by wardkey.app. If the store or a trademark search shows a clash, rename before publishing (manifest `name`, the listing and the images).
- [ ] The privacy policy URL opens.
