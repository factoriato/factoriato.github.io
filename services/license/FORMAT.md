# Factoriato license format (FL1)

A Factoriato license is a short line of text the buyer pastes into a desktop app. The app checks it offline
with a public key built into the app: no account, no server call. This document is the contract between the
license service (`src/`) and the apps (Heft first, Blipwave later). Changing anything here breaks licenses
that are already out there; a new format needs a new prefix (`FL2`).

## Text form

```
FL1.<payload>.<sig>
```

Three parts joined by `.`:

1. `FL1`: format and version.
2. `payload`: base64url **without padding** of the UTF-8 bytes of a JSON object.
3. `sig`: base64url **without padding** of the 64-byte Ed25519 signature over the ASCII bytes of the string
   `FL1.<payload>`: the prefix, the dot and the payload exactly as they appear in the license.

base64url is RFC 4648 §5 (`A–Z a–z 0–9 - _`). A signature is always 86 characters.

## Payload

The service writes the keys in this order and with no whitespace:

```json
{"v":1,"kid":"2026-1","product":"heft","entitlement":"pro","email":"buyer@example.com","txn":"txn_01…","issued":"2026-12-20"}
```

| Key | Meaning |
|---|---|
| `v` | Always `1`. |
| `kid` | Which signing key made the signature. `2026-1` is the only key so far. |
| `product` | `"heft"` or `"blipwave"`. An app accepts only its own product. |
| `entitlement` | `"pro"`. |
| `email` | The buyer's email as Paddle has it (case kept). Shown in the app's About box; not checked. |
| `txn` | The Paddle transaction id (`txn_…`). |
| `issued` | The transaction's billed date in UTC (`YYYY-MM-DD`), or its created date if it was never billed. |

Apps verify the signature over the bytes as received, so they do not depend on key order or formatting. They
parse the JSON only after the signature checks out, and should ignore keys they don't know.

The same transaction always produces the same license text: the payload comes only from the transaction and
Ed25519 signatures are deterministic. (The one exception: if the buyer changes their email in Paddle, a new
request carries the new email.)

## Public keys

| kid | Raw 32-byte Ed25519 public key, base64url |
|---|---|
| `2026-1` | `fDmLPvfy6XCB-aD1D8aRzaffUT-biHd7ADv0t5QVhJM` |

The private key never leaves the owner's machine and the Worker secret `LICENSE_SIGNING_KEY`. To rotate, add a
new kid here and in the apps, then switch the Worker's `LICENSE_KID`, `LICENSE_PUBLIC_X` and secret. Apps keep
the old public keys so old licenses still work.

## Verifying, step by step

1. Trim surrounding whitespace. Split on `.`; there must be exactly 3 parts and the first must be `FL1`.
2. Decode `sig` from base64url (accept with or without padding); it must be 64 bytes.
3. Decode `payload`, parse the JSON, and read `kid`. Pick that public key; if the app doesn't know the kid,
   the license is invalid. (Reading `kid` before checking the signature is safe because it only selects a key.)
4. Verify the Ed25519 signature over the ASCII bytes of `parts[0] + "." + parts[1]`.
5. Check `v == 1`, `product` is this app, and `entitlement == "pro"`.

## Test vector

Made with a **throwaway test key** that is not used anywhere else (the Worker's tests make a new key on every
run; this one is pinned so apps can test against a fixed string). A license signed by this key fails against the
real `2026-1` public key, as it should.

- Test public key `x` (raw, base64url): `U43BU7T9aPNKa_CyDB4NvAsJI_zvOe9giNPHRU21hJg`
- Test private key `d` (base64url): `xzVfNx26HOCzHsQayMW1_rxZ0D2Cj5g7P7y9bhpN0qg`
- Payload JSON:

  ```json
  {"v":1,"kid":"2026-1","product":"heft","entitlement":"pro","email":"buyer@example.com","txn":"txn_01jexample0000000000000000","issued":"2026-12-20"}
  ```

- Signed string (`FL1.<payload>`):

  ```
  FL1.eyJ2IjoxLCJraWQiOiIyMDI2LTEiLCJwcm9kdWN0IjoiaGVmdCIsImVudGl0bGVtZW50IjoicHJvIiwiZW1haWwiOiJidXllckBleGFtcGxlLmNvbSIsInR4biI6InR4bl8wMWpleGFtcGxlMDAwMDAwMDAwMDAwMDAwMCIsImlzc3VlZCI6IjIwMjYtMTItMjAifQ
  ```

- License:

  ```
  FL1.eyJ2IjoxLCJraWQiOiIyMDI2LTEiLCJwcm9kdWN0IjoiaGVmdCIsImVudGl0bGVtZW50IjoicHJvIiwiZW1haWwiOiJidXllckBleGFtcGxlLmNvbSIsInR4biI6InR4bl8wMWpleGFtcGxlMDAwMDAwMDAwMDAwMDAwMCIsImlzc3VlZCI6IjIwMjYtMTItMjAifQ.KImN3GAbgA3M_TT-pFASfbFT8iwCkpwB1C8qYZirgFNG4UAVWpCmUK4aBS7g9RCZVQtDQqrfxh6I6f8k5bRjBg
  ```

`test/format.test.ts` checks that the service's signer produces exactly this license from that key.

## Verifying in Rust

With `ed25519-dalek = "2"`, `base64 = "0.22"` and `serde_json = "1"`:

```rust
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};

/// Public keys by kid (raw 32 bytes, base64url).
const KEYS: &[(&str, &str)] = &[("2026-1", "fDmLPvfy6XCB-aD1D8aRzaffUT-biHd7ADv0t5QVhJM")];

fn b64(s: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(s.trim_end_matches('=')).ok()
}

/// Returns the payload if `text` is a valid FL1 license for `product`.
pub fn verify_license(text: &str, product: &str) -> Option<serde_json::Value> {
    let text = text.trim();
    let parts: Vec<&str> = text.split('.').collect();
    if parts.len() != 3 || parts[0] != "FL1" {
        return None;
    }
    let sig = Signature::from_slice(&b64(parts[2])?).ok()?;
    let payload: serde_json::Value = serde_json::from_slice(&b64(parts[1])?).ok()?;
    let kid = payload.get("kid")?.as_str()?;
    let (_, x) = KEYS.iter().find(|(k, _)| *k == kid)?;
    let key = VerifyingKey::from_bytes(&b64(x)?.try_into().ok()?).ok()?;
    let signed = &text[..parts[0].len() + 1 + parts[1].len()];
    key.verify_strict(signed.as_bytes(), &sig).ok()?;
    let ok = payload["v"] == 1 && payload["product"] == product && payload["entitlement"] == "pro";
    ok.then_some(payload)
}
```

## Verifying in JavaScript (browsers, Node 22+, Workers)

```js
const KEYS = { "2026-1": "fDmLPvfy6XCB-aD1D8aRzaffUT-biHd7ADv0t5QVhJM" };

function b64(s) {
  s = s.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}

export async function verifyLicense(text, product) {
  const parts = text.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "FL1") return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64(parts[1])));
    const x = KEYS[payload.kid];
    if (!x) return null;
    const key = await crypto.subtle.importKey("raw", b64(x), { name: "Ed25519" }, false, ["verify"]);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, key, b64(parts[2]), signed))) return null;
    return payload.v === 1 && payload.product === product && payload.entitlement === "pro" ? payload : null;
  } catch {
    return null;
  }
}
```
