/* Starts the Trade Desk once per page load, after the admin's saved desk state is loaded. */
import { hydrate, initCfg, setMe } from "./core/store.js";
import { connect } from "./core/deriv.js";
import { initEngine } from "./core/engine.js";
import { initFast } from "./core/fast.js";
import { initReview } from "./core/review.js";
import { initM5 } from "./core/mt5.js";
import { initPublish } from "./core/publish.js";
import { startLease } from "./core/lease.js";

let started = null;
export function bootDesk(user) {
  setMe(user);
  if (!started) {
    started = (async () => {
      await hydrate();
      initCfg(); initEngine(); initFast(); initReview(); initM5(); initPublish();
      await startLease();
      connect().catch(() => {});
    })();
    started.catch(() => { started = null; }); // let "Try again" start over
  }
  return started;
}
