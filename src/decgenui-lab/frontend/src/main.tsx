import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setHttpTraceListener } from "./api";
import { GenerativeWorkspace } from "./GenerativeWorkspace";
import { useLab } from "./store";
import "./styles.css";

setHttpTraceListener((entry) => {
  useLab.getState().record(entry);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode><GenerativeWorkspace /></StrictMode>,
);
