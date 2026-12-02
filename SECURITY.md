# Security policy

## Reporting a vulnerability

Please report security problems privately by email to **amoghworkofficial@gmail.com**. Do not open a public issue for a vulnerability.

Include what you found, how to reproduce it, and the Wardkey version (`chrome://extensions`). I aim to reply within a few days.

## Scope

In scope: anything that could expose a setup key or code, fill a code the user did not confirm, bypass the PIN limit or re-authentication, or make Wardkey's prompt spoofable or clickable by a web page.

Out of scope: an attacker who already controls the computer or an unlocked browser session (see the known limits in [docs/security.md](docs/security.md)).

## Status

Wardkey has had no independent audit. See the [security model](docs/security.md) for what it does and does not defend against.
