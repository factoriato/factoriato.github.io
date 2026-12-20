// Pins the FORMAT.md test vector: the signer must keep producing exactly this text.
import { describe, expect, it } from "vitest";
import { importSigningKey, importVerifyKey, signLicense, verifyLicense } from "../src/license";

const TEST_D = "xzVfNx26HOCzHsQayMW1_rxZ0D2Cj5g7P7y9bhpN0qg";
const TEST_X = "U43BU7T9aPNKa_CyDB4NvAsJI_zvOe9giNPHRU21hJg";
const REAL_X = "fDmLPvfy6XCB-aD1D8aRzaffUT-biHd7ADv0t5QVhJM";
const LICENSE =
  "FL1.eyJ2IjoxLCJraWQiOiIyMDI2LTEiLCJwcm9kdWN0IjoiaGVmdCIsImVudGl0bGVtZW50IjoicHJvIiwiZW1haWwiOiJidXllckBleGFtcGxlLmNvbSIsInR4biI6InR4bl8wMWpleGFtcGxlMDAwMDAwMDAwMDAwMDAwMCIsImlzc3VlZCI6IjIwMjYtMTItMjAifQ.KImN3GAbgA3M_TT-pFASfbFT8iwCkpwB1C8qYZirgFNG4UAVWpCmUK4aBS7g9RCZVQtDQqrfxh6I6f8k5bRjBg";

describe("FORMAT.md test vector", () => {
  it("signs to the documented license", async () => {
    const key = await importSigningKey(TEST_D, TEST_X);
    const license = await signLicense(
      // Keys deliberately out of order: the signer must still write the contract's order.
      { issued: "2026-12-20", txn: "txn_01jexample0000000000000000", email: "buyer@example.com", entitlement: "pro", product: "heft", kid: "2026-1", v: 1 },
      key,
    );
    expect(license).toBe(LICENSE);
  });

  it("verifies with the test key and not with the real key", async () => {
    expect(await verifyLicense(LICENSE, await importVerifyKey(TEST_X))).toMatchObject({ product: "heft", txn: "txn_01jexample0000000000000000" });
    expect(await verifyLicense(LICENSE, await importVerifyKey(REAL_X))).toBeNull();
  });
});
