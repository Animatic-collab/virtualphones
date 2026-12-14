import { z } from "zod";

export const DeviceCategorySchema = z.enum(["phone", "tablet", "monitor"]);
export type DeviceCategory = z.infer<typeof DeviceCategorySchema>;

export const BrowserEngineSchema = z.enum(["webkit", "chromium"]);
export type BrowserEngine = z.infer<typeof BrowserEngineSchema>;

export const NetworkPresetSchema = z.enum(["none", "3g", "4g"]);
export type NetworkPreset = z.infer<typeof NetworkPresetSchema>;

export const ViewportSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    deviceScaleFactor: z.number().positive(),
    isMobile: z.boolean(),
    hasTouch: z.boolean(),
  })
  .strict();

export type Viewport = z.infer<typeof ViewportSchema>;

export const SafeAreaSchema = z
  .object({
    top: z.number().int().nonnegative(),
    right: z.number().int().nonnegative(),
    bottom: z.number().int().nonnegative(),
    left: z.number().int().nonnegative(),
  })
  .strict();

export type SafeArea = z.infer<typeof SafeAreaSchema>;

export const EmulationSchema = z
  .object({
    cpuThrottleMultiplier: z.number().min(1),
    networkPreset: NetworkPresetSchema,
    scrollbarWidthPx: z.number().int().nonnegative(),
  })
  .strict();

export type Emulation = z.infer<typeof EmulationSchema>;

export const DeviceProfileSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    category: DeviceCategorySchema,
    browser: BrowserEngineSchema,
    viewport: ViewportSchema,
    safeArea: SafeAreaSchema,
    emulation: EmulationSchema,
  })
  .strict();

export type DeviceProfile = z.infer<typeof DeviceProfileSchema>;

export const DeviceRegistrySchema = z
  .array(DeviceProfileSchema)
  .superRefine((devices, ctx) => {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();

    devices.forEach((device, index) => {
      if (seenIds.has(device.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, "id"],
          message: `Duplicate device id "${device.id}"`,
        });
      } else {
        seenIds.add(device.id);
      }

      if (seenNames.has(device.name)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, "name"],
          message: `Duplicate device name "${device.name}"`,
        });
      } else {
        seenNames.add(device.name);
      }
    });
  });

const RAW_DEVICE_PROFILES: readonly DeviceProfile[] = [
  // 5 Phones
  {
    id: "iphone-se",
    name: "iPhone SE",
    category: "phone",
    browser: "webkit",
    viewport: {
      width: 375,
      height: 667,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 20,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "iphone-16-pro",
    name: "iPhone 16 Pro",
    category: "phone",
    browser: "webkit",
    viewport: {
      width: 402,
      height: 874,
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 59,
      right: 0,
      bottom: 34,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "galaxy-s24-ultra",
    name: "Galaxy S24 Ultra",
    category: "phone",
    browser: "chromium",
    viewport: {
      width: 412,
      height: 915,
      deviceScaleFactor: 3.5,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 32,
      right: 0,
      bottom: 16,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "budget-moto-g",
    name: "Budget Moto G",
    category: "phone",
    browser: "chromium",
    viewport: {
      width: 360,
      height: 800,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 16,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 4,
      networkPreset: "3g",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "galaxy-z-fold-unfolded",
    name: "Galaxy Z Fold Unfolded",
    category: "phone",
    browser: "chromium",
    viewport: {
      width: 717,
      height: 841,
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 16,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },

  // 5 Tablets
  {
    id: "ipad-mini",
    name: "iPad Mini",
    category: "tablet",
    browser: "webkit",
    viewport: {
      width: 744,
      height: 1133,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 20,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "ipad-air-11",
    name: "iPad Air 11",
    category: "tablet",
    browser: "webkit",
    viewport: {
      width: 820,
      height: 1180,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 20,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "ipad-pro-13-landscape",
    name: "iPad Pro 13 Landscape",
    category: "tablet",
    browser: "webkit",
    viewport: {
      width: 1366,
      height: 1024,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 20,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "galaxy-tab-s9",
    name: "Galaxy Tab S9",
    category: "tablet",
    browser: "chromium",
    viewport: {
      width: 800,
      height: 1280,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    safeArea: {
      top: 24,
      right: 0,
      bottom: 16,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "surface-pro",
    name: "Surface Pro",
    category: "tablet",
    browser: "chromium",
    viewport: {
      width: 912,
      height: 1368,
      deviceScaleFactor: 2,
      isMobile: false,
      hasTouch: true,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 17,
    },
  },

  // 5 Monitors
  {
    id: "macbook-air-13",
    name: '13" MacBook Air',
    category: "monitor",
    browser: "webkit",
    viewport: {
      width: 1280,
      height: 832,
      deviceScaleFactor: 2,
      isMobile: false,
      hasTouch: false,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 0,
    },
  },
  {
    id: "budget-windows-laptop-15",
    name: '15" Budget Windows Laptop',
    category: "monitor",
    browser: "chromium",
    viewport: {
      width: 1366,
      height: 768,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 17,
    },
  },
  {
    id: "monitor-24-1080p",
    name: '24" 1080p Monitor',
    category: "monitor",
    browser: "chromium",
    viewport: {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 17,
    },
  },
  {
    id: "display-27-4k",
    name: '27" 4K Display',
    category: "monitor",
    browser: "chromium",
    viewport: {
      width: 2560,
      height: 1440,
      deviceScaleFactor: 2,
      isMobile: false,
      hasTouch: false,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 17,
    },
  },
  {
    id: "ultrawide-34",
    name: '34" Ultrawide',
    category: "monitor",
    browser: "chromium",
    viewport: {
      width: 3440,
      height: 1440,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false,
    },
    safeArea: {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    emulation: {
      cpuThrottleMultiplier: 1,
      networkPreset: "none",
      scrollbarWidthPx: 17,
    },
  },
];

export const DEVICE_REGISTRY: readonly DeviceProfile[] = Object.freeze(
  DeviceRegistrySchema.parse(RAW_DEVICE_PROFILES),
);

export function getDeviceById(id: string): DeviceProfile | undefined {
  return DEVICE_REGISTRY.find((device) => device.id === id);
}

export function getDevicesByCategory(
  category: DeviceCategory,
): readonly DeviceProfile[] {
  return DEVICE_REGISTRY.filter((device) => device.category === category);
}
