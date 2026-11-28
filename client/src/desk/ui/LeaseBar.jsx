import { useBus, sync } from "../core/store.js";
import { lease, takeLease, deviceLabel } from "../core/lease.js";
import { ago } from "../core/util.js";
import { Icon } from "./kit.jsx";

/* Which device runs the automatic scan (and so creates and publishes signals). */
export default function LeaseBar() {
  useBus("lease");
  if (!lease.checked) return null;
  if (sync.leader) {
    return <div className="dk-lease is-mine"><Icon name="scan" size={16} /><span>Auto-scan runs on this device ({deviceLabel()}). Keep this tab open to keep signals coming.</span></div>;
  }
  return (
    <div className="dk-lease">
      <Icon name="info" size={16} />
      <span>{lease.holder ? <>Auto-scan runs on <b>{lease.holder.label}</b> ({lease.holder.email}) since {ago(lease.holder.since)}. This device follows its signals.</> : "No device is running auto-scan."}</span>
      <button type="button" className="link-btn" onClick={takeLease}>Run it here</button>
    </div>
  );
}
