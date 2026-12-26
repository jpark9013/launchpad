import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { Safe, watchPage } from "./Self.tsx";
import "./style.css";

watchPage();
createRoot(document.getElementById("root")!).render(<Safe><App /></Safe>);
