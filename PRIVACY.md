# Wardkey privacy policy

Last updated: 28 November 2026

Wardkey is a browser extension that stores your two-factor authentication (2FA) accounts and fills their one-time codes into websites.

## What Wardkey stores

- **Your 2FA accounts:** the setup keys, plus the names you give them and the websites they belong to, stored only in your browser's extension storage on this computer. The setup keys are encrypted (AES-256-GCM) with a key made from your master password.
- **A list of account names:** the account names, usernames or email addresses and websites are also kept unencrypted on this computer, so Wardkey can show the right account beside a code field while it is locked. This list never contains setup keys or codes.
- **Your PIN and Touch ID / Windows Hello setup:** these hold sealed copies of the vault key. The PIN itself is never stored, and the copy it opens is kept only in memory. A sealed record that needs your master password remembers your PIN between browser restarts.
- **Settings:** auto-lock time, confirmation preference.

## What Wardkey does not do

- It does not send any data anywhere. It has no server, no account and no analytics, and it makes no network requests.
- It does not sell, share or transfer data to anyone.
- It does not use data for advertising, credit or any purpose other than filling your codes.

## How Wardkey reads web pages

- It looks for a code field on HTTPS pages so it can offer to fill it.
- It reads a page for a QR code only when the page talks about authenticator setup, or when you use the snip tool. To read the QR code it takes a screenshot of the visible tab. The screenshot stays in memory for a moment and is never saved or sent.

## Your control

- You can remove any account in Settings.
- Removing the extension deletes all of its stored data.
- There is no recovery: if you forget your master password, the vault cannot be opened, by you or by anyone else.

## Contact

Questions about this policy or Wardkey: amoghworkofficial@gmail.com
