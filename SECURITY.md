# Security Policy

BeeReady by Formula L takes the security of our learners, staff tooling, and exam content seriously.

## Reporting a Vulnerability

Please **do not** report security vulnerabilities in public GitHub issues, pull requests, or community chat.

Send reports privately to:

- **Email:** `info@formulal.cc` (subject prefix: `[Security]`)
- **GitHub:** [Private vulnerability reporting](https://github.com/mygogocash/beeready/security/advisories/new) (when enabled on this repository)

Please include:

1. Affected URL, endpoint, file, or component.
2. Steps to reproduce or a minimal proof of concept.
3. Expected impact (data exposure, authentication bypass, payment tampering, etc.).
4. Any suggested remediation (optional).

## Scope

In scope:

- Production web app and API (`https://beeready.ing` and `/api/*`).
- Staff admin application (`apps/admin`).
- Auth, session management, billing/PromptPay verification, answer-key isolation, and PDPA account deletion/export flows.
- Repository CI/CD workflows (`.github/`).

Out of scope:

- Automated high-volume scanning, denial-of-service (DoS), or load attacks against live services.
- Phishing, social engineering, or physical attacks against Formula L staff or learners.
- Accessing, modifying, or exfiltrating other users' personal data. Use only accounts you own when testing.
- Vulnerabilities already fixed on `main` or requiring unrealistic physical access to a victim's unlocked device.

## Response Targets

- **Acknowledgement:** within 3 business days.
- **Triage & status update:** within 7 business days.
- **Remediation:** prioritized by severity; we coordinate disclosure after a fix is deployed.

## Supported Versions

Only the latest deployed code on `main` (`https://beeready.ing`) receives security fixes.

## Safe Harbor

Good-faith security research conducted within the scope above, without accessing other users' data or disrupting service availability, will not be pursued as unauthorized access by Formula L Co., Ltd.
