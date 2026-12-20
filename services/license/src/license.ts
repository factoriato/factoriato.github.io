// The FL1 license format (see FORMAT.md). Shared contract with the desktop apps: do not change the
// payload keys, their order, or the encoding.

export const LICENSE_PREFIX = "FL1";

export interface LicensePayload {
  v: 1;
  kid: string;
  product: string;
  entitlement: "pro";
  email: string;
  txn: string;
  issued: string; // YYYY-MM-DD (UTC)
}

export function base64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Builds the JSON with the keys in the contract's order, whatever order the caller used.
export function payloadJson(p: LicensePayload): string {
  return JSON.stringify({
    v: p.v,
    kid: p.kid,
    product: p.product,
    entitlement: p.entitlement,
    email: p.email,
    txn: p.txn,
    issued: p.issued,
  });
}

export async function importSigningKey(d: string, x: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", d: d.trim(), x: x.trim() },
    { name: "Ed25519" },
    false,
    ["sign"],
  );
}

export async function importVerifyKey(x: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", base64urlDecode(x.trim()), { name: "Ed25519" }, false, ["verify"]);
}

export async function signLicense(payload: LicensePayload, key: CryptoKey): Promise<string> {
  const signed = `${LICENSE_PREFIX}.${base64urlEncode(new TextEncoder().encode(payloadJson(payload)))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(signed)));
  return `${signed}.${base64urlEncode(sig)}`;
}

// Reference verifier (the apps implement the same steps). Returns the payload, or null if invalid.
export async function verifyLicense(text: string, publicKey: CryptoKey): Promise<LicensePayload | null> {
  const parts = text.trim().split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return null;
  try {
    const sig = base64urlDecode(parts[2]);
    const ok = await crypto.subtle.verify(
      { name: "Ed25519" },
      publicKey,
      sig,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[1])));
    return payload?.v === 1 ? (payload as LicensePayload) : null;
  } catch {
    return null;
  }
}
