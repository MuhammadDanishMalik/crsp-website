import { mcpConfig } from "../config";

/** Plain self-contained pages: no scripts, nothing from the internet, the same in every project. */
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:#f4f4f5;--card:#fff;--fg:#18181b;--dim:#52525b;--line:#d4d4d8;--go:#18181b;--gofg:#fff;--bad:#b91c1c}
@media(prefers-color-scheme:dark){:root{--bg:#09090b;--card:#18181b;--fg:#fafafa;--dim:#a1a1aa;--line:#3f3f46;--go:#fafafa;--gofg:#18181b;--bad:#fca5a5}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px}h1{font-size:20px;line-height:1.3;margin:0 0 12px}p{margin:0 0 12px}
.dim{color:var(--dim);font-size:14px;overflow-wrap:anywhere}.bad{color:var(--bad)}label{display:block;font-size:14px;margin:12px 0 4px}input:not([type=checkbox]){width:100%;height:44px;padding:0 12px;font:inherit;color:inherit;background:transparent;border:1px solid var(--line);border-radius:8px}
.tick{display:flex;gap:10px;align-items:flex-start;margin-top:16px;font-size:15px}.tick input{width:20px;height:20px;margin:2px 0 0;flex:none}button{width:100%;height:44px;margin-top:16px;border-radius:8px;border:1px solid var(--go);background:var(--go);color:var(--gofg);font:inherit;font-weight:600;cursor:pointer}button.no{margin-top:8px;background:transparent;color:inherit;border-color:var(--line)}
:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}</style></head><body><main>${body}</main></body></html>`;

export const errorPage = (message: string) => page("Could not connect", `<h1>Could not connect</h1><p>${esc(message)}</p><p class="dim">Go back to Claude and press Connect again.</p>`);

export function connectPage(v: { action: string; clientName: string; clientHost: string; sendsTo: string; email?: string; error?: string }) {
  return page(`Connect ${v.clientName} to ${mcpConfig.appName}`, `<h1>Connect ${esc(v.clientName)} to ${esc(mcpConfig.appName)}</h1>
<p>${esc(mcpConfig.scopeText)}</p>
<p class="dim">App from: ${esc(v.clientHost)}<br>Goes back to: ${esc(v.sendsTo)}</p>
${v.error ? `<p class="bad" role="alert">${esc(v.error)}</p>` : ""}
<form method="post" action="${esc(v.action)}">
<label for="e">E-mail</label><input id="e" name="email" type="email" autocomplete="username" required maxlength="200" value="${esc(v.email)}">
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required maxlength="200">
<label class="tick"><input type="checkbox" name="changes" value="yes" checked><span>Also let it make changes (menu, stock, expenses, orders and more). It shows you each change first. Never for passwords, PINs or refunds.</span></label>
<button name="answer" value="yes">Sign in and allow</button>
<button class="no" name="answer" value="no" formnovalidate>Cancel</button></form>
<p class="dim" style="margin:16px 0 0">Use your admin e-mail and password, not a till PIN. You can end the connection at any time at ${esc(mcpConfig.connectionsPath)}.</p>`);
}
