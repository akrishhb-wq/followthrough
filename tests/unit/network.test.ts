import { describe, expect, it } from "vitest";
import { networkOf } from "@/lib/network";

describe("networkOf", () => {
  it("keeps whole IPv4 addresses, however they're written", () => {
    expect(networkOf(" 203.0.113.9 ")).toBe("203.0.113.9");
    expect(networkOf("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(networkOf("203.0.113.10")).not.toBe(networkOf("203.0.113.9"));
  });
  it("groups IPv6 addresses by their /64", () => {
    const same = ["2001:db8:1:2::1", "2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:0db8:0001:0002::", "2001:db8:1:2::5%en0"];
    expect(new Set(same.map(networkOf))).toEqual(new Set(["2001:db8:1:2::/64"]));
    expect(networkOf("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
  });
  it("leaves anything else alone", () => {
    expect(networkOf("unknown")).toBe("unknown");
  });
});
