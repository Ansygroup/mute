---
name: security-review
description: Reviews frontend and web application security risks including secrets exposure, unsafe rendering, dependency risks, forms, authentication boundaries, and third-party scripts. Use before production deployment and when adding integrations.
---

# Security Review

## Review

- Search for secrets, tokens, private keys, and credentials in source and build output.
- Confirm server-only secrets are not exposed to client bundles.
- Review dependencies, lockfiles, known vulnerabilities, and package provenance.
- Avoid unsafe HTML injection; sanitize untrusted HTML when rendering is unavoidable.
- Validate and authorize sensitive operations on the server.
- Protect forms and APIs against abuse using appropriate server-side controls.
- Configure secure cookies and session handling through the chosen backend/auth provider.
- Apply a suitable Content Security Policy and security headers.
- Review external scripts, embeds, analytics, and supply-chain exposure.
- Avoid leaking personal or confidential data in logs and analytics.
- Ensure error messages do not expose stack traces or secrets.

## Rules

Never run unknown install scripts or copy-paste unreviewed shell commands from repositories. Inspect license and maintenance status before adopting code. Do not claim a formal penetration test unless one was actually performed.

## Output

List findings by severity, affected asset, evidence, remediation, and residual risk.
