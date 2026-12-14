import { describe, expect, it } from "vitest";
import { DEVICE_REGISTRY, DeviceProfileSchema } from "./index.js";

describe("@virtualphones/engine smoke test", () => {
  it("exports validated device profiles", () => {
    expect(DEVICE_REGISTRY.length).toBe(15);
    const parsed = DeviceProfileSchema.parse(DEVICE_REGISTRY[0]);
    expect(parsed.viewport.width).toBeGreaterThan(0);
    expect(parsed.viewport.height).toBeGreaterThan(0);
  });
});
