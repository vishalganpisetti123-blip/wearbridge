import React, { useState } from "react";

import { appleBridge } from "@/bridge/apple";
import { loadHistory } from "@/bridge/history";
import { Body, Group, Row } from "@/components/BridgeUI";
import { useWatch, type WatchDevice } from "@/context/WatchContext";

export function AppleHealthExport({ watch }: { watch: WatchDevice }) {
  const { setHealthSync } = useWatch();
  const automatic = watch.healthCursor !== undefined;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);

  if (!appleBridge || !watch.historySupported) return null;
  const health = appleBridge;

  async function exportReadings() {
    const { samples } = await loadHistory(watch.watchId);
    if (!samples.length) {
      setFeedback({ text: "Sync the watch first to collect available readings." });
      return;
    }
    const access = await health.requestHealthWriteAccess();
    const allowed = samples.filter((sample) => access[sample.kind]);
    if (!allowed.length) {
      setFeedback({ text: "Allow WearBridge to write heart rate or steps in Apple Health and try again." });
      return;
    }
    let submitted = 0;
    for (let index = 0; index < allowed.length; index += 50) {
      submitted += await health.writeHealthSamples(watch.watchId, allowed.slice(index, index + 50));
    }
    setFeedback({ text: submitted > 0 ? "Export finished. Check Steps and Heart Rate in Apple Health."
      : "No eligible readings were available to export." });
  }

  return <>
    <Group title="Apple Health" note="Share permitted steps and heart rate with Apple Health each time your watch syncs.">
    <Row label={automatic ? "Stop automatic sync" : "Turn on automatic sync"} icon="refresh-cw"
      disabled={busy} onPress={() => {
        setBusy(true);
        setFeedback(null);
        void setHealthSync(watch.id, !automatic)
          .catch((error: Error) => setFeedback({ text: error.message, error: true }))
          .finally(() => setBusy(false));
      }} />
    <Row label="Export to Apple Health" icon="heart" disabled={busy} onPress={() => {
      setBusy(true);
      setFeedback(null);
      void exportReadings().catch((failure: Error) => setFeedback({ text: failure.message, error: true }))
        .finally(() => setBusy(false));
    }} />
    </Group>
    {feedback && <Body error={feedback.error}>{feedback.text}</Body>}
  </>;
}
