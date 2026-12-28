# Security Policy

## Supported Versions

Security fixes are applied to the latest commit on the `main` branch.

| Branch | Supported |
| --- | --- |
| `main` | Yes |

## Security Architecture Highlights

- **OpenClaw local-only automation:** HTTP and WebSocket endpoints accept loopback socket addresses (`127.0.0.1` / `::1`) only unless `OPENCLAW_ALLOW_REMOTE=true` is explicitly set. `Host` and `Origin` headers are never trusted to grant local privilege.
- **Fail-closed token gating:** OpenClaw endpoints return `503` when `OPENCLAW_TOKEN` is unset and compare tokens using `crypto.timingSafeEqual`. WebSocket clients authenticate via header or first-frame message rather than URL query parameters.
- **Production secret validation:** In `NODE_ENV=production`, the backend refuses to boot without `DATABASE_URL`, GitHub OAuth credentials, and strong (`>= 32` char, non-default) `JWT_SECRET` and `REFRESH_TOKEN_SECRET` values.
- **Single-use OAuth exchange codes:** GitHub OAuth callbacks redirect with a short-lived one-time code exchanged via `POST /api/v1/auth/exchange` instead of placing JWTs in redirect URLs.
- **Input & URL hardening:** External repository/issue URLs are restricted to `http:` and `https:`, node mutation endpoints use explicit field allowlists, and owner-only actions enforce ownership checks.

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities.

Instead, report vulnerabilities privately using **GitHub Security Advisories**:
1. Go to the **Security** tab of `https://github.com/Smith2912/cognicraft`.
2. Select **Report a vulnerability** and provide reproduction steps, impact, and affected files.

You should receive an acknowledgment as soon as possible with next steps and remediation timeline.
