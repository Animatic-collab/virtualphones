import { describe, expect, it } from "vitest";
import {
  DEVICE_REGISTRY,
  DeviceProfileSchema,
  DeviceRegistrySchema,
  getDeviceById,
  getDevicesByCategory,
} from "./index.js";

describe("15-device hardware profile registry", () => {
  it("contains exactly 15 devices passing DeviceProfileSchema", () => {
    expect(DEVICE_REGISTRY).toHaveLength(15);

    for (const profile of DEVICE_REGISTRY) {
      const result = DeviceProfileSchema.safeParse(profile);
      expect(result.success).toBe(true);
    }
  });

  it("matches exact category counts: 5 phones, 5 tablets, 5 monitors", () => {
    expect(getDevicesByCategory("phone")).toHaveLength(5);
    expect(getDevicesByCategory("tablet")).toHaveLength(5);
    expect(getDevicesByCategory("monitor")).toHaveLength(5);
  });

  it("enforces unique IDs and names across the registry", () => {
    const ids = DEVICE_REGISTRY.map((device) => device.id);
    const names = DEVICE_REGISTRY.map((device) => device.name);

    expect(new Set(ids).size).toBe(DEVICE_REGISTRY.length);
    expect(new Set(names).size).toBe(DEVICE_REGISTRY.length);

    // Verify DeviceRegistrySchema actively rejects duplicate IDs
    const duplicateIdList = [
      DEVICE_REGISTRY[0],
      { ...DEVICE_REGISTRY[1], id: DEVICE_REGISTRY[0].id },
    ];
    const dupIdResult = DeviceRegistrySchema.safeParse(duplicateIdList);
    expect(dupIdResult.success).toBe(false);

    // Verify DeviceRegistrySchema actively rejects duplicate names
    const duplicateNameList = [
      DEVICE_REGISTRY[0],
      { ...DEVICE_REGISTRY[1], name: DEVICE_REGISTRY[0].name },
    ];
    const dupNameResult = DeviceRegistrySchema.safeParse(duplicateNameList);
    expect(dupNameResult.success).toBe(false);
  });

  it("includes expected signature hardware emulation details", () => {
    const iphone16Pro = getDeviceById("iphone-16-pro");
    expect(iphone16Pro).toBeDefined();
    expect(iphone16Pro?.browser).toBe("webkit");
    expect(iphone16Pro?.safeArea.top).toBe(59);
    expect(iphone16Pro?.safeArea.bottom).toBe(34);

    const motoG = getDeviceById("budget-moto-g");
    expect(motoG).toBeDefined();
    expect(motoG?.browser).toBe("chromium");
    expect(motoG?.emulation.cpuThrottleMultiplier).toBe(4);
    expect(motoG?.emulation.networkPreset).toBe("3g");

    const budgetLaptop = getDeviceById("budget-windows-laptop-15");
    expect(budgetLaptop).toBeDefined();
    expect(budgetLaptop?.category).toBe("monitor");
    expect(budgetLaptop?.emulation.scrollbarWidthPx).toBe(17);
  });

  it("rejects malformed device profiles strictly", () => {
    const invalidProfile = {
      ...DEVICE_REGISTRY[0],
      unexpectedField: true,
    };
    expect(DeviceProfileSchema.safeParse(invalidProfile).success).toBe(false);
  });
});
