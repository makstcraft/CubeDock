import { createRoot } from "react-dom/client";
import "./styles.css";
import "./taste.css";
import "./a11y.css";
import "./craft.css";
import "./motion.css";
import "./psych.css";
import "./interact.css";
import "./anim.css";
import "./console.css";
import "./map.css";
import App from "./App";
import { AppProvider } from "./state";

document.documentElement.dataset.theme = "dark";
createRoot(document.getElementById("root")!).render(<AppProvider><App /></AppProvider>);
