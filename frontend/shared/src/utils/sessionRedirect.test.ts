import { afterEach, describe, expect, it } from "vitest";
import { configureShared } from "../config";
import { getHardLoginUrl } from "./sessionRedirect";

const loc = (pathname: string, search = "", hash = "") => ({ pathname, search, hash });

describe("getHardLoginUrl", () => {
  afterEach(() => configureShared({ apiUrl: "", imageUrl: "", socketUrl: "" }));

  it("works at the root (storefront)", () => {
    configureShared({ apiUrl: "", imageUrl: "", socketUrl: "" });
    expect(getHardLoginUrl()).toBe("/login");
    expect(getHardLoginUrl(loc("/profile", "?tab=orders"))).toBe("/login?redirect=%2Fprofile%3Ftab%3Dorders");
  });

  it("prefixes the base path and strips it from the redirect target (admin)", () => {
    configureShared({ apiUrl: "", imageUrl: "", socketUrl: "", basePath: "/admin" });
    expect(getHardLoginUrl()).toBe("/admin/login");
    expect(getHardLoginUrl(loc("/admin/products"))).toBe("/admin/login?redirect=%2Fproducts");
    expect(getHardLoginUrl(loc("/admin"))).toBe("/admin/login");
  });
});
