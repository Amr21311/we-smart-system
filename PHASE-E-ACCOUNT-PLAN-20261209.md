# WE Sales Hub — Phase E Plan: Individual Employee Accounts, Branch Roles, Slow Hashing, Revocable Sessions

**Date:** 2026-12-09 · **Status:** PLAN ONLY — no account-model change is implemented. Amr must approve the model before any switch (Master Prompt Phase E). Phase 9 implemented only the non-breaking prerequisite: token v2 `jti` + KV denylist + logout revocation (see WE-SMART-3.0-PHASE9-REPORT-20261209.md).

## 1. Current model (today)

- Two shared credentials, env-held hashes: admin (`ADMIN_EMAIL` + `ADMIN_PW_HASH_V2`, username may be the email local-part) and viewer (username `we` + `VIEWER_PW_HASH`). Verification: `sha256('wesmart-salt-v1:' + pw)` hex, `timingSafeEqual`.
- Session: HMAC token `base64url(role.exp).sig`, 12h, roles `{admin, viewer}`. Stored in `sessionStorage`; every server decision re-verifies the signature.
- Identity in data: role strings only (`actor`, `updated_by`, `reviewed_by`, `resolved_by`, feedback `role`) — never a person. Feedback reporter is role-only **by deliberate design** (candor + no-PII rule).
- Lockout: KV 5 fails per IP+account → 15 min. Storage: Upstash KV with Blob/memory fallbacks (Phase 9 H1 fix makes production fail closed without KV).
- Two copies (main Vercel + Space) run the same auth code with separately set passwords.

## 2. Target model

### 2.1 Accounts store (KV)

`we:users` hash — field = normalized username → JSON:

```json
{
  "id": "u_<random>",
  "username": "amr.a210758",
  "display_name": "عمرو عبد البديع",
  "branch": "aswan-main",
  "role": "admin | branch_admin | viewer | auditor",
  "pw_hash": "scrypt$v1$32768$8$1$<saltB64>$<hashB64>",
  "pw_version": 1,
  "token_version": 1,
  "status": "active | disabled | must_change",
  "created_at": "...", "updated_at": "...", "last_login_at": "..."
}
```

Login path: single-field `HGET` (never `HGETALL`). ~3–4 KV ops per login (user fetch, lockout, denylist on authed requests). Branch-scale user counts fit the Upstash free tier.

### 2.2 Password hashing (slow, versioned)

- `node:crypto` **scrypt**: `N=32768, r=8, p=1, keylen=64, maxmem=64MB`, 16-byte random salt per password. Stored versioned (`scrypt$v1$...`) so parameters can be raised later; rehash-on-login when stored params are below current policy.
- Verify with `timingSafeEqual`. Run the lockout check **before** scrypt (CPU-DoS blunt). Verify unknown usernames against a fixed dummy hash (timing equalization).
- Expected cost ~100–300 ms per login on Vercel Node — acceptable.
- Argon2id is preferable in principle but needs a native/WASM dependency — avoided in this deployment model. PBKDF2-HMAC-SHA256 @600k is the fallback if scrypt memory limits bite on cold starts.
- Passwords are **never trimmed**; reject leading/trailing-space passwords at set time.

### 2.3 Sessions (revocable)

- Token v2 payload: `{sub, role, branch, jti, tv, iat, exp}` HMAC-SHA256 (same secret discipline). Phase 9 already shipped `jti` + denylist on the role-only payload, so the revocation plumbing exists.
- **Denylist:** on logout / password change / disable, write `sess:deny:<jti>` with `EX = exp − now`. `denyUnlessAuthed` checks it: fail-closed on KV error for admin routes, fail-open-with-log for viewer reads (decision for Amr; default proposed: fail-closed for admin, fail-open for viewer reads with audit alarm).
- **Revoke-all:** bump user `token_version`; tokens carry `tv`; mismatch → 401.
- TTLs: viewer 12h; admin 4h + silent refresh, or step-up re-auth for destructive ops (forms-delete, conflict resolve, publish-direct). Decision for Amr; default proposed: admin 4h + step-up on destructive ops.

### 2.4 Roles & branch scoping

| Role | Can |
|---|---|
| `admin` (Amr) | Everything: KB edits/publish, conflict resolution, forms, accounts management, audit |
| `branch_admin` | Branch-scoped: view all, propose fact edits (Draft→Pending only, Amr publishes), resolve nothing, manage own-branch accounts (create/reset, not promote to admin) |
| `viewer` (employee) | Read systems/packages, assistant, search, targets (own device), submit feedback |
| `auditor` (optional) | Read-only incl. audit log + health center, no mutations |

Enforcement is server-side per route (capability checks replacing exact-role checks). UI gating stays display-only. Branch scoping applies to account management and (optionally) audit views — **not** to KB content, which is company-wide.

### 2.5 Attribution & privacy decisions (Amr to confirm)

1. `updated_by` / `reviewed_by` / `resolved_by` / audit `actor` become user IDs. Viewer-visible projections currently expose `updated_by` — decide: show employee display name (transparency) or role label (privacy). **Proposed default:** role label to viewers, real ID admin-only (map at projection time).
2. Feedback reporter: **keep role-only** (preserves candor of the AI-error center). Optional admin-only reporter field if Amr wants follow-up ability — explicit decision required.
3. Shared branch devices: targets live in per-browser localStorage today. With accounts, decide whether targets become per-user-namespaced in localStorage (proposed: yes, `wesmart.<userId>.*`, with one-time migration prompt). Logout already clears token + SW data cache.

### 2.6 Account lifecycle (no email infrastructure exists)

- Admin creates account → temporary password delivered out-of-band (in person / WhatsApp from Amr) → `status: must_change` → forced change on first login.
- Reset: admin-issued temporary password (same flow). No self-service email reset.
- Disable: status flip + `token_version` bump (instant revoke-all).
- Lockout: per-account progressive delay (not hard lock) to avoid DoS-by-lockout against named employees; admin unlock from accounts screen.
- Bootstrap: first admin account created from existing `ADMIN_EMAIL`; Amr sets its password via a one-time env-seeded hash or setup flow — **never via chat**. Env-hash admin stays as break-glass until the account admin is proven, then env login is disabled.

## 3. What breaks on switch (must change in lockstep)

| Surface | Change |
|---|---|
| Token format + client parser | v2 JSON payload; `js/auth.js` `getSession()` updated; old tokens invalidated at cutover (rotate `AUTH_SECRET` or reject v1 after grace) |
| Every `denyUnlessAuthed(...,'admin')` | Capability checks per route |
| Attribution fields | User IDs; viewer projections mapped per §2.5 |
| Audit log | Actor becomes per-person; client audit POST already removed in Phase 9 (M6) — prerequisite satisfied |
| Login UX + training | Shared `we` login replaced by per-employee usernames (te.eg email local-part or BSS operator ID); employee briefing needed |
| Space copy | Accounts must exist in both copies or Space becomes the weak copy. Preferred: one shared KV account store; fallback: Space viewer-only mirror with its own provisioning |
| Targets/BSS | No server-side per-user data today; Phase E is auth-only unless Amr wants server-side target storage (new data-protection surface — separate decision) |

## 4. Cutover sequence

1. **Prerequisites (Phase 9, done or in flight):** H1 fail-closed storage, M5 per-account throttling, M6 audit integrity, token `jti` + denylist.
2. Ship v2 token + `we:users` store + accounts admin screen behind **dual-accept** (v1 shared logins still work, audit-flagged as legacy).
3. **Pilot:** 5–10 employees (aligns with Master Prompt Phase G pilot), `must_change` temp passwords.
4. Migrate attribution projections; per-user localStorage target namespacing.
5. Rotate `AUTH_SECRET`, disable shared `we` + env hashes (break-glass removed only after pilot proves stable ≥2 weeks).
6. Port to Space (shared store or mirrored provisioning).
7. **Regression:** extend `tests/security-test.js` with per-user cases (disabled user, revoked jti, tv bump, must-change gate, branch-role 403s, dummy-hash timing), re-run the 177-probe live matrix, gate PASS, Gold unchanged.

## 5. Rollback

Dual-accept window keeps the shared logins working until step 5; rollback before step 5 = flip a flag (`ACCOUNTS_ENABLED=0`) and v1 logins resume. After step 5, rollback = re-enable env hashes from Vercel env (values retained by Amr) + `AUTH_SECRET` restore. No data migration is destructive: attribution fields keep accepting role strings for legacy records.

## 6. Decisions needed from Amr before implementation

1. Role set: include `branch_admin` and `auditor`, or admin+viewer only for v1?
2. Viewer-visible attribution: employee name or role label?
3. Feedback reporter: stay role-only (proposed) or store admin-only reporter ID?
4. Admin session: 4h + step-up (proposed) or keep 12h?
5. Username form: te.eg email local-part (proposed) or BSS operator ID?
6. Space copy: shared account store (proposed) or separate provisioning?
7. Per-user target namespacing on shared devices: yes (proposed) or later?

*No part of this plan is implemented until Amr approves the model. Phase 9 shipped only the compatible prerequisites (jti/denylist/logout revocation, fail-closed storage, audit integrity, per-account throttling groundwork).*
