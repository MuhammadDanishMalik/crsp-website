import { describe, expect, it } from "vitest";
import { cleanSocialLink } from "./social";

describe("social links", () => {
  it("accepts a page link of the right network, with or without https", () => {
    expect(cleanSocialLink("instagram", "instagram.com/crsp")).toBe("https://instagram.com/crsp");
    expect(cleanSocialLink("facebook", "http://www.facebook.com/crsp")).toBe("https://www.facebook.com/crsp");
    expect(cleanSocialLink("tiktok", "")).toBe("");
  });
  it("rejects other sites and script links", () => {
    expect(cleanSocialLink("instagram", "https://evil.com/instagram.com")).toBeNull();
    expect(cleanSocialLink("facebook", "javascript:alert(1)")).toBeNull();
    expect(cleanSocialLink("youtube", "https://youtube.com")).toBeNull();
  });
});
