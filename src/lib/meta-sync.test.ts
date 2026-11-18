/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { metaSyncFailure } from "./meta-sync";

describe("Meta connection failures", () => {
  test("legacy expired-token response is recoverable", () => {
    expect(metaSyncFailure({ error: "Error validating access token: Session has expired on Friday, 13-Nov-26" }).needsReconnect).toBe(true);
  });
  test("structured auth failure requires reconnection", () => {
    expect(metaSyncFailure({ code: "META_AUTH_EXPIRED", error: "Authentication failed" }).needsReconnect).toBe(true);
  });
  test("other failures do not require replacing credentials", () => {
    expect(metaSyncFailure({ error: "Rate limit exceeded" }).needsReconnect).toBe(false);
  });
});