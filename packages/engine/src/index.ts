import { z } from "zod";

export const DeviceProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  deviceScaleFactor: z.number().positive().default(1),
  isMobile: z.boolean().default(true),
  hasTouch: z.boolean().default(true),
});

export type DeviceProfile = z.infer<typeof DeviceProfileSchema>;

export const DEFAULT_DEVICES: DeviceProfile[] = [
  {
    id: "iphone-15-pro",
    name: "iPhone 15 Pro",
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
];
