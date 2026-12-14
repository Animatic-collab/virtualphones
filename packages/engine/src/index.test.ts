import { describe, expect, it } from "vitest";
import { DEFAULT_DEVICES, DeviceProfileSchema } from "./index.js";

describe("@virtualphones/engine smoke test", () => {
  it("validates default device profiles with zod", () => {
    expect(DEFAULT_DEVICES.length).toBeGreaterThan(0);
    for (const device of DEFAULT_DEVICES) {
      const parsed = DeviceProfileSchema.parse(device);
      expect(parsed.width).toBeGreaterThan(0);
      expect(parsed.height).toBeGreaterThan(0);
    }
  });
});
