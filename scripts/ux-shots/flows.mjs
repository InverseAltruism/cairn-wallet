// The flows the walk takes, in order: [name, walk => Promise]. Each builds its own world, so SHOTS_FLOWS can pick any.
import { approveFlows } from "./flows-approve.mjs";
import { popupFlows } from "./flows-popup.mjs";
import { upgradeFlows, withPhone } from "./flows-upgrade.mjs";
import { freshWorld } from "./world.mjs";

/** help-server.html, the page Settings links for running a server of one's own. */
async function helpServer(walk) {
  await freshWorld();
  const { page } = await walk.open("help-server");
  await page.waitForSelector("h1", { timeout: 10_000 });
  await withPhone(walk, page, "help-server", "01-page", "help-server.html, as Settings opens it in a tab");
}

export const FLOWS = [...popupFlows, ...upgradeFlows, ...approveFlows, ["help-server", helpServer]];
