import type { Tool } from "../tool";
import { customerTools } from "./customers";
import { generalTools } from "./general";
import { inventoryTools } from "./inventory";
import { operationTools } from "./operations";
import { orderTools } from "./orders";
import { productTools } from "./products";
import { purchasingTools } from "./purchasing";
import { reportTools } from "./reports";
import { staffTools } from "./staff";

/** CLIENT-SPECIFIC: one file per part of the business. mcpConfig.tools decides which are switched on. */
export const TOOLS: Tool[] = [...reportTools, ...generalTools, ...orderTools, ...customerTools, ...productTools, ...staffTools, ...inventoryTools, ...purchasingTools, ...operationTools];
