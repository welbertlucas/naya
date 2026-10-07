import type { GatewayDriver } from "@/lib/gateway/driver";
import { evolutionDriver } from "@/lib/gateway/evolution";

// Único lugar que liga o nome gravado em gateway_instances.driver à implementação. Só a Evolution existe.
export const GATEWAY_DRIVERS: Record<GatewayDriver["name"], GatewayDriver> = { evolution: evolutionDriver };
export const getGatewayDriver = (name: GatewayDriver["name"]): GatewayDriver => GATEWAY_DRIVERS[name];
