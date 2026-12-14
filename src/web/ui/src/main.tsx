import "./mcpSchemaConfig";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { actions } from "./store/store";
import { App } from "./components/App";
import { AuthGate } from "./components/AuthGate";
import { applyTheme, detectInitialTheme } from "./model/theme";
import "@xyflow/react/dist/style.css";
import "./ui.css";

const container = document.getElementById("root");
const BuilderHost = lazy(() => import("./components/BuilderHost"));
const QuestionGraphApp = lazy(() => import("./questionGraph/QuestionGraphApp"));
if (!container) throw new Error("root container missing");

const theme = detectInitialTheme(window);
applyTheme(theme, document);
actions.initializeTheme(theme);

// MSAL restores the original address during AuthGate startup, before it mounts this page.
function SignedInPage() {
  if (window.location.pathname === "/builder") return (
    <Suspense fallback={<p role="status">Opening health model builder…</p>}>
      <BuilderHost />
    </Suspense>
  );
  if (window.location.pathname === "/question-graph") return (
    <Suspense fallback={<p role="status">Opening the Session question map…</p>}>
      <QuestionGraphApp />
    </Suspense>
  );
  return <App />;
}

const root = createRoot(container);
if (window.location.pathname === "/question-graph" && !new URLSearchParams(window.location.search).has("session")) root.render(
  <StrictMode>
    <Suspense fallback={<p role="status">Opening the question map…</p>}>
      <QuestionGraphApp />
    </Suspense>
  </StrictMode>,
);
else root.render(
  <StrictMode>
    <AuthGate><SignedInPage /></AuthGate>
  </StrictMode>,
);
