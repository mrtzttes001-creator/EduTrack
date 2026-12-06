# Security Policy — EduTrack

## Supported versions

Security fixes are applied to the latest code on the `main` branch. Older downloaded APKs and older live-update bundles may not contain the latest protections.

## Reporting a vulnerability

Please do not publish exploitable details, credentials, student information, or proof-of-concept payloads in a public issue.

Use GitHub's private vulnerability reporting / Security Advisories for this repository when the feature is available. Otherwise, contact the repository maintainer privately through the maintainer's GitHub profile and include:

- The affected file, component, or workflow.
- The impact and the conditions required to reproduce it.
- A minimal, non-destructive reproduction.
- Any suggested mitigation.

Do not include passwords, Firebase ID tokens, refresh tokens, signing keys, student records, or other personal data in a report.

## Security design notes

- Firebase Authentication identifies users; Firestore Security Rules enforce ownership and administrative access.
- Client-side role checks are for presentation only. They are not a security boundary.
- Firebase web configuration values such as the web API key are public client identifiers, not server-side secrets. Access control must remain enforced by Firebase Security Rules and provider-side restrictions.
- Private release signing material and service-account credentials must only be stored as protected GitHub Actions secrets and must never be committed.
- GitHub Pages does not provide configurable response headers through this repository. The application adds a browser Content Security Policy as defense in depth; HTTP-only controls such as HSTS and `frame-ancestors` require a hosting/CDN layer that can set response headers.

## Security checks

The repository's automated checks include dependency auditing, CodeQL analysis, and Dependabot update proposals. A clean automated scan does not prove that the whole application is free of vulnerabilities; Firebase Rules and deployed provider settings must also be reviewed.
