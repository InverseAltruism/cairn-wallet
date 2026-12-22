// The Worker of the core page: the wallet starts once the page has handed on the app's port.
import { startPhone, type AppPort } from "./shell.js";

addEventListener("message", (e: MessageEvent) => { const port = e.ports[0]; if (port) startPhone(port as AppPort, location.origin); }, { once: true });
