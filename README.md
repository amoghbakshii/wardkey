<div align="center">

<img src="docs/assets/banner.svg" alt="Wardkey: your code, filled in one click" width="100%">

<br>

**A private two-factor authenticator that lives in Chrome and fills your codes for you.**

<br>

[Features](#features) · [Screenshots](#screenshots) · [Privacy and security](#privacy-and-security) · [Get started](#get-started) · [Roadmap](#roadmap)

</div>

<br>

## Why Wardkey

Two-factor codes slow you down. You stop, find your phone, read six digits and type them back.

Wardkey keeps your codes in the browser where you are signing in. A small tab appears beside the code box with the right account. One click, one confirmation, filled.

Everything stays on your computer. There is no server, no account and no tracking.

<br>

## Features

<table>
<tr>
<td width="50%" valign="top">

### One-click fill
A tab appears beside a site's code field and offers the account that belongs to that website.

</td>
<td width="50%" valign="top">

### Adds from the QR code
Open a site's two-factor setup page and Wardkey offers to save the account. Or drag a box over any QR code.

</td>
</tr>
<tr>
<td valign="top">

### Quick unlock
Enter your master password once when Chrome starts, then unlock with a 6-digit PIN, Touch ID or Windows Hello.

</td>
<td valign="top">

### You confirm every fill
Nothing fills until you say so, in a prompt the website cannot read or press.

</td>
</tr>
<tr>
<td valign="top">

### Matched to the right site
Each account is tied to the exact website it was set up on, so look-alike domains never get a code.

</td>
<td valign="top">

### Named accounts
Two logins on one site are easy to tell apart. Give each one a name.

</td>
</tr>
</table>

<br>

## Screenshots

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

## Privacy and security

- **Encrypted on your computer.** Your setup keys are protected with strong encryption and a master password only you know.
- **Nothing leaves your machine.** No server, no account, no analytics, no network requests.
- **Locks itself** after a few minutes, and whenever your computer locks.
- **Built to resist hostile pages.** Websites cannot read your keys, press Wardkey's buttons or fake a code request.

Wardkey has not had an independent security review yet. Read more in the [security notes](docs/security.md) and the [privacy policy](PRIVACY.md). Found a problem? See [SECURITY.md](SECURITY.md).

<br>

## Get started

> Wardkey is being prepared for the Chrome Web Store. Until it is listed, you can load it from this repository.

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the Wardkey key in the toolbar, set a master password, then a PIN.

**Remember your master password.** There is no reset. If it is lost, nobody can open the vault.

<br>

## Roadmap

- [x] Encrypted local vault with PIN, Touch ID and Windows Hello
- [x] QR detection and snip tool
- [x] Per-fill confirmation and exact-website matching
- [ ] Encrypted backup and export
- [ ] Import from Google Authenticator
- [ ] Independent security review

<br>

<div align="center">

**Built by [Amogh Bakshi](https://github.com/amoghbakshii)** · [amoghworkofficial@gmail.com](mailto:amoghworkofficial@gmail.com)

</div>
