# Meeting Notes 96

Original privacy-first meeting notepad; live notes only with everyone’s
consent, no bot joins the call. Urdu/English browser speech or pasted text,
local summary, decisions and actions. Browser speech may process audio.

Local auto-save is AES-GCM encrypted with a non-extractable browser-held
IndexedDB key. The key is selected atomically across cooperating tabs.
Unreadable records are preserved; save conflicts pause rather than silently
overwriting a different tab’s record. Web Locks serialize writes when
available; the fallback detects existing changes but is not atomic across
tabs. This is browser-local at-rest sealing, not hardware-bound 96 protection.
The app does not sign data into a verified account merely because local
session identifiers exist.

**Release gating:** The old identity-derived v1 key was not a device secret.
New identity-derived packs and all protected customer actions (Drive upload,
export, share, import, restore, deletion) are refused/unavailable until the
private v2 store, real device key wrapper and verified approval consumer are
connected. Existing files and queues are preserved, not uploaded/deleted.
Legacy codec and transport modules remain for interoperability tests only;
they are not loaded into the customer application. Old .mn96 files cannot
be assumed safe. No customer notes until genuine integration and independent
device/security checks pass. Shared login indicator and link are not proof
of authentication. Core remains private.

Run:
```
node --test tests/*.test.mjs
node --test api/msr-integration.test.mjs
node api/test_client.mjs
python3 tools/check_theme.py
```

The historical sibling-checkout `test_protect96_wiring.mjs` requires a compatible private MSR checkout; it is not covered by frontend-only CI and must not be used as evidence of verified runtime approval.
