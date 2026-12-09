import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// ?harness=health-graph opens the health graph harness, a separate page of this app. Each page loads only its own code:
// the harness does not run the workspace, and the workspace loads React Flow only when a surface holds a HealthGraphCanvas.
async function page() {
  if (new URLSearchParams(window.location.search).get("harness") === "health-graph") {
    const { HealthGraphHarness } = await import("./a2ui/healthGraph/HealthGraphHarness");
    return <HealthGraphHarness />;
  }
  const [{ setHttpTraceListener }, { GenerativeWorkspace }, { useLab }] = await Promise.all([
    import("./api"),
    import("./GenerativeWorkspace"),
    import("./store"),
    import("./styles.css"),
  ]);
  setHttpTraceListener((entry) => {
    useLab.getState().record(entry);
  });
  return <GenerativeWorkspace />;
}

createRoot(document.getElementById("root")!).render(<StrictMode>{await page()}</StrictMode>);
