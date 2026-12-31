/** The signed-in person behind a request. Built from the verified token only, never from tool input. */
export type McpUser = {
  id: string;
  name: string;
  /** The tenant. Every query is limited to it. */
  tenantId: string;
  tenantName: string;
  /** The branches of the tenant this person may see. */
  branches: { id: string; name: string; code: string }[];
  permissions: ReadonlySet<string>;
  currency: string;
  timezone: string;
};

/** A message that is safe to show to the model. Anything else that is thrown becomes "Something went wrong". */
export class McpToolError extends Error {
  constructor(message: string, readonly code: "not_allowed" | "not_found" | "bad_input" | "rate_limited" | "timeout" = "bad_input") { super(message); }
}
