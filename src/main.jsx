import React from "react";
import ReactDOM from "react-dom/client";
import RuntimeApp from "./RuntimeApp";
import "./App.css";
import "./components/layout/AppShell.css";
import "./styles/responsive.css";
import "./secure/secureDev.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <RuntimeApp />
  </React.StrictMode>
);
