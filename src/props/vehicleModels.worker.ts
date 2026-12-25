/// <reference lib="webworker" />
/**
 * Vehicle models lofted in their own thread (`prefetchVehicleModels` in vehicles.ts): one model per
 * message, back as plain arrays.
 */
import { packVehicleModel, type VehicleKind } from './vehicles';

self.onmessage = (e: MessageEvent) => {
  const { kind, variant } = e.data as { kind: VehicleKind; variant: number };
  try {
    (self as unknown as Worker).postMessage({ data: packVehicleModel(kind, variant) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: `${kind}:${variant} ${String(err)}` });
  }
};
