<div align="center">

<img src="docs/assets/banner.svg" alt="Wardkey: your code, filled in one click" width="100%">

<br>

**A local-first two-factor authenticator that lives in Chrome and fills your codes for you.**<br>
Encrypted on your machine. No server, no account, no network requests.

<br>

[Features](#features) · [How it works](#how-it-works) · [Security](#security) · [Install](#install) · [Develop](#develop) · [Roadmap](#roadmap)

<br>

<table>
<tr>
<td align="center"><b>AES-256-GCM</b><br><sub>vault encryption</sub></td>
<td align="center"><b>600,000</b><br><sub>PBKDF2 rounds</sub></td>
<td align="center"><b>RFC 6238</b><br><sub>TOTP, built from scratch</sub></td>
<td align="center"><b>0</b><br><sub>network requests</sub></td>
<td align="center"><b>61</b><br><sub>automated tests</sub></td>
</tr>
</table>

</div>

<br>

## Why Wardkey

Authenticator apps make you stop, find your phone, read six digits and type them back. Browser password managers fill codes, but they put them behind someone else's account and cloud.

Wardkey keeps the codes in the browser where you are signing in, and keeps everything else on your computer. A small tab appears beside the code box with the right account. One click, one confirmation, filled.

<br>

## Features

<table>
<tr>
<td width="50%" valign="top">

### One-click fill
A tab appears beside a site's code field, showing the account that belongs to that exact website. Click it, confirm, done.

</td>
<td width="50%" valign="top">

### Adds itself from the QR code
Open a site's two-factor setup page and Wardkey offers to save the account. Or press the snip shortcut and drag a box over any QR code.

</td>
</tr>
<tr>
<td valign="top">

### PIN, Touch ID or Windows Hello
Enter your master password once when Chrome starts, then unlock with a 6-digit PIN or your fingerprint. Wrong PINs are capped at five.

</td>
<td valign="top">

### Confirmation on every fill
Nothing fills until you say so, in a prompt the website cannot read, script or click. The prompt names the account from your vault, never from what the page claims.

</td>
</tr>
<tr>
<td valign="top">

### Exact-address matching
Each account is tied to the website it was set up on. A subdomain is a different site, and a look-alike domain never gets a code.

</td>
<td valign="top">

### Named accounts
Two logins on one site are easy to tell apart. Give each a name and a label, and edit its websites later.

</td>
</tr>
</table>

<br>

## A look inside

<table>
<tr>
<td width="50%"><img src="docs/assets/shot-1.png" alt="The code chip beside a verification field"><br><sub><b>Fill.</b> The matching account, right beside the code box.</sub></td>
<td width="50%"><img src="docs/assets/shot-2.png" alt="Offer to add an account from a setup QR code"><br><sub><b>Add.</b> Spots a setup QR code and offers to save it.</sub></td>
</tr>
<tr>
<td><img src="docs/assets/shot-3.png" alt="The popup listing every account with a live countdown"><br><sub><b>All codes.</b> Every account under one live countdown.</sub></td>
<td><img src="docs/assets/shot-4.png" alt="The confirmation panel asking for a PIN"><br><sub><b>Confirm.</b> A PIN or fingerprint prompt the page cannot touch.</sub></td>
</tr>
</table>

<br>

## How it works

```mermaid
flowchart LR
    P["Website page"] -->|"asks for a code"| C["Content script<br/>closed shadow root"]
    C -->|"fill request"| G["Confirmation gate"]
    G -->|"PIN, Touch ID or Hello"| V["Vault core<br/>one request at a time"]
    V -->|"decrypts in memory"| T["TOTP engine<br/>RFC 6238"]
    T -->|"finished code only"| C
    S[("chrome.storage<br/>AES-256-GCM")] <--> V
```

The page script only ever receives a **finished code**. Setup keys never leave the vault, and only Wardkey's own popup can create, unlock, list, add, remove or change settings.

<details>
<summary><b>Project layout</b></summary>

<br>

| Path | What it is |
| --- | --- |
| `extension/` | The folder Chrome loads. Nothing else is needed at run time. |
| `extension/lib/totp.js` | Code generation (RFC 6238) and `otpauth://` links |
| `extension/lib/vault.js` | PBKDF2-SHA256 (600,000 rounds) and AES-256-GCM |
| `extension/lib/core.js` | The vault: every read and write of secrets goes through here |
| `extension/lib/gate.js` | Holds a page's fill or add until the user passes the confirmation |
| `extension/lib/match.js` | Which field is a code field, which website an account belongs to |
| `extension/background.js` | Service worker: screenshots, QR reading, shortcut, auto-lock |
| `extension/content/content.js` | The in-page tab, add card and snip, inside a closed shadow root |
| `extension/popup/` | The popup, the confirmation panel, and the PIN pad and sensor code they share |
| `test/` | Tests for code generation, QR reading, encryption, the PIN and the gate |
| `dev/` | A harness that runs the real popup and page script in an ordinary tab |
| `tools/` | Packaging, icon and store-image scripts |
| `docs/` | Privacy policy and the full security model |
| `store/` | Chrome Web Store listing text and images |

</details>

<br>

## Security

Wardkey is built on the assumption that a web page is hostile and that a copied browser profile is a real threat.

| Threat | Defence |
| --- | --- |
| Someone copies your profile files and brute-forces the PIN | No PIN-openable key is kept on disk. It lives only in memory, and wrong PINs are capped at five. |
| A page fakes, hides or clicks the confirmation | The prompt is Wardkey's own page in a frame the site cannot read or script. Only real, trusted clicks count, and the host page is checked for hiding tricks. |
| A look-alike domain asks for a code | Accounts match the exact address only. Names are never guessed from. Saving a new address is always confirmed and warned. |
| Parallel guesses or racing saves | Every request is handled one at a time. |
| Tampered settings or a clock set backwards | Settings are read from inside the encrypted vault, and a backwards clock locks it. |
| A quick change at an unlocked browser | Removing an account, changing a PIN or loosening a setting asks for your PIN or password again. |
| A weak master password | Ten characters minimum, with common and digit-only passwords rejected. |

Everything is local: the vault is AES-256-GCM ciphertext under a PBKDF2-SHA256 key (600,000 rounds), and Wardkey makes no network requests. Touch ID and Windows Hello use a WebAuthn passkey with the PRF extension, so nothing on disk can open the vault without the sensor.

**Honest limits.** Account names and emails are stored unencrypted so the right account can show while locked. A hijacked page process could read account names, though not codes. Nothing protects an unlocked vault from malware or someone with full control of the computer. There is no password reset. Wardkey has not had an independent security review.

Read the full write-up in **[docs/security.md](docs/security.md)**, or report a problem through **[SECURITY.md](SECURITY.md)**.

<br>

## Install

> Wardkey is being prepared for the Chrome Web Store. Until it is listed, load it from source.

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the Wardkey key in the toolbar, set a master password, then a 6-digit PIN.

Pages that were already open need a refresh before the in-page tab appears. The snip shortcut (<kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>2</kbd> on Mac, <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>Q</kbd> elsewhere) works straight away, and can be changed at `chrome://extensions/shortcuts`.

**Updating.** Replace the files inside the same `extension` folder and press the reload button on the Wardkey card. Don't click *Remove* and don't load a different folder: both start with an empty vault. After a reload you enter the master password once, then the PIN works again.

**Remember your master password.** There is no reset. If it is lost, the vault cannot be opened by anyone.

<br>

## Develop

```bash
npm install     # fonts and the QR library
npm test        # 61 tests across TOTP, QR, vault, PIN and gate
npm run package # checks, tests, then writes dist/wardkey-<version>.zip
node dev/serve.js   # the real UI in an ordinary tab at http://localhost:4173
```

The dev harness stubs Chrome's APIs, so screenshots are simulated there: a snip only "reads" when the box covers the QR on the page.

**Built with** Chrome Manifest V3 · plain JavaScript · Web Crypto · WebAuthn PRF · [jsQR](https://github.com/cozmo/jsQR) · [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)

<br>

## Roadmap

- [x] Encrypted local vault, PIN, Touch ID and Windows Hello
- [x] QR detection and snip
- [x] Exact-address matching and per-fill confirmation
- [x] Self-run penetration test and fixes (1.2.0)
- [ ] Encrypted backup and export
- [ ] Import from Google Authenticator
- [ ] Clear a copied code from the clipboard after a while
- [ ] Code fields inside embedded frames
- [ ] Counter-based (HOTP) codes
- [ ] Independent security review

<br>

## Privacy

Wardkey has no server, no account and no analytics, and it never sends data anywhere. It reads a page for a QR code only on authenticator setup pages or when you snip, and the screenshot is processed in memory then discarded. See the [privacy policy](PRIVACY.md).

<br>

<div align="center">

**Built by [Amogh Bakshi](https://github.com/amoghbakshii)** · [amoghworkofficial@gmail.com](mailto:amoghworkofficial@gmail.com)

<sub>Security Product Engineer · Mumbai, India</sub>

</div>
